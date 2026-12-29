/** 终端交互提示工具（普通输入、隐藏输入、确认）. */
import { createInterface } from "node:readline";
import { CliExit } from "./errors.js";

const stdin = process.stdin;
const stdout = process.stdout;

// ---- 非 TTY 输入（管道/重定向）的逐行读取器 ----

let nonTtyAttached = false;
let nonTtyEnded = false;
let nonTtyBuffer = "";
const nonTtyLines: string[] = [];
const nonTtyWaiters: Array<(line: string | null) => void> = [];

function pushNonTtyLine(line: string): void {
  const waiter = nonTtyWaiters.shift();
  if (waiter) {
    waiter(line);
    if (nonTtyWaiters.length === 0) {
      stdin.pause();
    }
  } else {
    nonTtyLines.push(line);
  }
}

function attachNonTtyReader(): void {
  if (nonTtyAttached) {
    return;
  }
  nonTtyAttached = true;
  stdin.setEncoding("utf8");
  stdin.on("data", (chunk: string) => {
    nonTtyBuffer += chunk;
    const parts = nonTtyBuffer.split(/\r?\n/);
    nonTtyBuffer = parts.pop() ?? "";
    for (const line of parts) {
      pushNonTtyLine(line);
    }
  });
  stdin.on("end", () => {
    if (nonTtyBuffer.length > 0) {
      pushNonTtyLine(nonTtyBuffer);
      nonTtyBuffer = "";
    }
    nonTtyEnded = true;
    while (nonTtyWaiters.length > 0) {
      const waiter = nonTtyWaiters.shift();
      if (waiter) {
        waiter(null);
      }
    }
  });
}

function nextNonTtyLine(): Promise<string | null> {
  const queued = nonTtyLines.shift();
  if (queued !== undefined) {
    return Promise.resolve(queued);
  }
  if (nonTtyEnded) {
    return Promise.resolve(null);
  }
  attachNonTtyReader();
  return new Promise((resolve) => {
    nonTtyWaiters.push(resolve);
    stdin.resume();
  });
}

// ---- TTY 普通输入 / 隐藏输入 / 确认 ----

function promptTtyLine(message: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const rl = createInterface({ input: stdin, output: stdout, terminal: true });
    let settled = false;
    rl.once("SIGINT", () => {
      if (!settled) {
        settled = true;
        rl.close();
        stdin.pause();
        reject(new CliExit(1));
      }
    });
    rl.question(message, (answer) => {
      if (!settled) {
        settled = true;
        rl.close();
        stdin.pause();
        resolve(answer);
      }
    });
  });
}

function promptTtyHidden(message: string): Promise<string> {
  stdout.write(message);
  return new Promise((resolve, reject) => {
    const wasRaw = stdin.isRaw;
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding("utf8");
    let value = "";
    let skipEscape = false;

    const cleanup = (): void => {
      stdin.removeListener("data", onData);
      stdin.setRawMode(Boolean(wasRaw));
      stdin.pause();
    };

    const onData = (chunk: string): void => {
      for (const ch of chunk) {
        if (skipEscape) {
          if (/[A-Za-z~]/.test(ch)) {
            skipEscape = false;
          }
          continue;
        }
        if (ch === "\u0003") {
          cleanup();
          stdout.write("\n");
          reject(new CliExit(1));
          return;
        }
        if (ch === "\u001b") {
          skipEscape = true;
          continue;
        }
        if (ch === "\r" || ch === "\n") {
          cleanup();
          stdout.write("\n");
          resolve(value);
          return;
        }
        if (ch === "\u007f" || ch === "\b") {
          const chars = Array.from(value);
          chars.pop();
          value = chars.join("");
          continue;
        }
        if (ch >= " ") {
          value += ch;
        }
      }
    };

    stdin.on("data", onData);
  });
}

function promptNonTtyLine(message: string): Promise<string> {
  stdout.write(message);
  return nextNonTtyLine().then((line) => {
    if (line === null) {
      throw new CliExit(1);
    }
    return line;
  });
}

export async function promptText(message: string): Promise<string> {
  if (stdin.isTTY) {
    return promptTtyLine(message);
  }
  return promptNonTtyLine(message);
}

export async function promptHidden(message: string): Promise<string> {
  if (stdin.isTTY) {
    return promptTtyHidden(message);
  }
  return promptNonTtyLine(message);
}

export async function promptConfirm(
  message: string,
  defaultValue = false,
  abortOnNo = false,
): Promise<boolean> {
  const suffix = defaultValue ? "[Y/n]" : "[y/N]";
  for (;;) {
    const answer = (await promptText(`${message} ${suffix}: `)).trim().toLowerCase();
    let result: boolean;
    if (answer === "") {
      result = defaultValue;
    } else if (answer === "y" || answer === "yes") {
      result = true;
    } else if (answer === "n" || answer === "no") {
      result = false;
    } else {
      stdout.write("Error: invalid input\n");
      continue;
    }
    if (abortOnNo && !result) {
      process.stderr.write("Aborted!\n");
      throw new CliExit(1);
    }
    return result;
  }
}
