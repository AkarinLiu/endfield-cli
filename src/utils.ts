/** 公用工具函数. */
import { InvalidArgumentError } from "commander";
import { spawn } from "node:child_process";
import { client, HttpStatusError } from "./client.js";
import { CliExit } from "./errors.js";
import {
  asArray,
  asNumber,
  asRecord,
  asRecords,
  asString,
  asStrings,
  firstDefined,
  hasOwn,
  isRecord,
  toInt,
  type JsonRecord,
} from "./json.js";

export {
  asArray,
  asNumber,
  asRecord,
  asRecords,
  asString,
  asStrings,
  firstDefined,
  hasOwn,
  isRecord,
  toInt,
  type JsonRecord,
};

// ------------------------------------------------------------------ 基础工具

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

export function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

export function formatLocalDate(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

export function formatLocalDateTime(date: Date, withSeconds = false): string {
  const base = `${formatLocalDate(date)} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
  return withSeconds ? `${base}:${pad2(date.getSeconds())}` : base;
}

export function intArg(value: string): number {
  const trimmed = value.trim();
  if (!/^[+-]?\d+$/.test(trimmed)) {
    throw new InvalidArgumentError("必须为整数");
  }
  const parsed = Number.parseInt(trimmed, 10);
  if (!Number.isSafeInteger(parsed)) {
    throw new InvalidArgumentError("整数超出范围");
  }
  return parsed;
}

export function intRangeArg(min: number, max?: number): (value: string) => number {
  return (value: string): number => {
    const parsed = intArg(value);
    if (parsed < min) {
      throw new InvalidArgumentError(`不能小于 ${min}`);
    }
    if (max !== undefined && parsed > max) {
      throw new InvalidArgumentError(`不能大于 ${max}`);
    }
    return parsed;
  };
}

export function openBrowser(url: string): void {
  try {
    let command: string;
    let args: string[];
    if (process.platform === "win32") {
      command = "cmd";
      args = ["/c", "start", "", url];
    } else if (process.platform === "darwin") {
      command = "open";
      args = [url];
    } else {
      command = "xdg-open";
      args = [url];
    }
    const child = spawn(command, args, { stdio: "ignore", detached: true });
    child.on("error", () => {
      // 忽略浏览器打开失败
    });
    child.unref();
  } catch {
    // 忽略浏览器打开失败
  }
}

// ------------------------------------------------------------------ 样式与展示

const STYLE_CODES: Record<string, string> = {
  bold: "1",
  dim: "2",
  italic: "3",
  underline: "4",
  blink: "5",
  reverse: "7",
  hidden: "8",
  strike: "9",
  black: "30",
  red: "31",
  green: "32",
  yellow: "33",
  blue: "34",
  magenta: "35",
  cyan: "36",
  white: "37",
  bright_black: "90",
  bright_red: "91",
  bright_green: "92",
  bright_yellow: "93",
  bright_blue: "94",
  bright_magenta: "95",
  bright_cyan: "96",
  bright_white: "97",
};

export function colorsEnabled(): boolean {
  if (process.env.NO_COLOR !== undefined && process.env.NO_COLOR !== "") {
    return false;
  }
  if (process.env.FORCE_COLOR !== undefined && process.env.FORCE_COLOR !== "") {
    return process.env.FORCE_COLOR !== "0";
  }
  return Boolean(process.stdout.isTTY) && process.env.TERM !== "dumb";
}

interface StyleFrame {
  tokens: string[];
  codes: string;
}

/** 将 Rich 风格的 [style]...[/] 标记转换为 ANSI 文本. */
export function renderMarkup(text: string): string {
  const enabled = colorsEnabled();
  const tagRe = /\[(\/?)([^\]]*)\]/g;
  let result = "";
  let lastIndex = 0;
  const stack: StyleFrame[] = [];
  let match: RegExpExecArray | null = tagRe.exec(text);
  while (match !== null) {
    const slash = match[1] ?? "";
    const body = (match[2] ?? "").trim();
    let valid = false;

    if (slash === "/") {
      if (body === "") {
        if (stack.length > 0) {
          valid = true;
          stack.pop();
        }
      } else {
        const closeTokens = body.split(/\s+/).filter(Boolean);
        if (closeTokens.length > 0) {
          let matchIndex = -1;
          for (let i = stack.length - 1; i >= 0; i--) {
            const frame = stack[i];
            if (
              frame &&
              closeTokens.every((token) => frame.tokens.includes(token))
            ) {
              matchIndex = i;
              break;
            }
          }
          if (matchIndex !== -1) {
            valid = true;
            stack.splice(matchIndex);
          }
        }
      }
    } else {
      const openTokens = body.split(/\s+/).filter(Boolean);
      if (
        openTokens.length > 0 &&
        openTokens.every((token) => hasOwn(STYLE_CODES, token))
      ) {
        valid = true;
        result += text.slice(lastIndex, match.index);
        const codes = openTokens
          .map((token) => STYLE_CODES[token] ?? "")
          .filter(Boolean)
          .join(";");
        stack.push({ tokens: openTokens, codes });
        if (enabled) {
          result += `\x1b[${codes}m`;
        }
        lastIndex = tagRe.lastIndex;
        match = tagRe.exec(text);
        continue;
      }
    }

    if (valid) {
      result += text.slice(lastIndex, match.index);
      if (enabled) {
        result += "\x1b[0m";
        for (const frame of stack) {
          result += `\x1b[${frame.codes}m`;
        }
      }
      lastIndex = tagRe.lastIndex;
    }
    match = tagRe.exec(text);
  }
  result += text.slice(lastIndex);
  return result;
}

const ANSI_RE = /\x1b\[[0-9;]*m/g;

export function stripAnsi(text: string): string {
  return text.replace(ANSI_RE, "");
}

function isWideCodepoint(codePoint: number): boolean {
  return (
    (codePoint >= 0x1100 && codePoint <= 0x115f) ||
    codePoint === 0x2329 ||
    codePoint === 0x232a ||
    (codePoint >= 0x2e80 && codePoint <= 0x303e) ||
    (codePoint >= 0x3041 && codePoint <= 0x33ff) ||
    (codePoint >= 0x3400 && codePoint <= 0x4dbf) ||
    (codePoint >= 0x4e00 && codePoint <= 0x9fff) ||
    (codePoint >= 0xa000 && codePoint <= 0xa4cf) ||
    (codePoint >= 0xa960 && codePoint <= 0xa97f) ||
    (codePoint >= 0xac00 && codePoint <= 0xd7a3) ||
    (codePoint >= 0xf900 && codePoint <= 0xfaff) ||
    (codePoint >= 0xfe10 && codePoint <= 0xfe19) ||
    (codePoint >= 0xfe30 && codePoint <= 0xfe6f) ||
    (codePoint >= 0xff00 && codePoint <= 0xff60) ||
    (codePoint >= 0xffe0 && codePoint <= 0xffe6) ||
    (codePoint >= 0x1b000 && codePoint <= 0x1b2ff) ||
    (codePoint >= 0x1f300 && codePoint <= 0x1faff) ||
    (codePoint >= 0x20000 && codePoint <= 0x3fffd)
  );
}

export function displayWidth(text: string): number {
  let width = 0;
  for (const ch of stripAnsi(text)) {
    const cp = ch.codePointAt(0) ?? 0;
    width += isWideCodepoint(cp) ? 2 : 1;
  }
  return width;
}

function wrapRendered(text: string, width: number): string[] {
  if (width <= 0) {
    return [text];
  }
  const result: string[] = [];
  const paragraphs = text.split("\n");
  for (const paragraph of paragraphs) {
    if (paragraph === "") {
      result.push("");
      continue;
    }
    let line = "";
    let lineWidth = 0;
    const active: string[] = [];
    let i = 0;
    while (i < paragraph.length) {
      if (paragraph[i] === "\x1b" && paragraph[i + 1] === "[") {
        const end = paragraph.indexOf("m", i + 2);
        if (end !== -1) {
          const seq = paragraph.slice(i, end + 1);
          if (seq === "\x1b[0m") {
            active.length = 0;
          } else {
            active.push(seq);
          }
          line += seq;
          i = end + 1;
          continue;
        }
      }
      const cp = paragraph.codePointAt(i) ?? 0;
      const ch = String.fromCodePoint(cp);
      const w = isWideCodepoint(cp) ? 2 : 1;
      if (lineWidth > 0 && lineWidth + w > width) {
        const needReset =
          line.includes("\x1b[") && !line.endsWith("\x1b[0m");
        result.push(needReset ? `${line}\x1b[0m` : line);
        line = active.join("") + ch;
        lineWidth = w;
      } else {
        line += ch;
        lineWidth += w;
      }
      i += ch.length;
    }
    result.push(line);
  }
  return result;
}

function applyAnsiCode(text: string, style: string | undefined): string {
  if (!style || !colorsEnabled()) {
    return text;
  }
  const tokens = style.split(/\s+/).filter(Boolean);
  const codes = tokens
    .map((token) => STYLE_CODES[token] ?? "")
    .filter(Boolean)
    .join(";");
  if (!codes) {
    return text;
  }
  return `\x1b[${codes}m${text}\x1b[0m`;
}

class RichConsole {
  get width(): number {
    if (process.stdout.isTTY && typeof process.stdout.columns === "number") {
      return process.stdout.columns;
    }
    return 80;
  }

  print(text = ""): void {
    if (text === "") {
      process.stdout.write("\n");
      return;
    }
    process.stdout.write(`${renderMarkup(text)}\n`);
  }

  raw(text: string): void {
    process.stdout.write(text);
  }
}

export const console = new RichConsole();

export interface TableColumn {
  header: string;
  style?: string;
  no_wrap?: boolean;
}

function renderCell(raw: unknown, style?: string): string {
  const text = raw === null || raw === undefined ? "-" : String(raw);
  const rendered = renderMarkup(text);
  return applyAnsiCode(rendered, style);
}

export function printTable(
  title: string,
  columns: TableColumn[],
  rows: unknown[][],
): void {
  const colCount = columns.length;
  if (colCount === 0) {
    return;
  }

  const renderedHeaders = columns.map((col) =>
    applyAnsiCode(renderMarkup(col.header), "bold"),
  );
  const renderedRows = rows.map((row) =>
    columns.map((col, index) => renderCell(row[index], col.style)),
  );

  const widths: number[] = [];
  for (let c = 0; c < colCount; c++) {
    let natural = 1;
    const header = renderedHeaders[c] ?? "";
    for (const line of header.split("\n")) {
      natural = Math.max(natural, displayWidth(line));
    }
    for (const row of renderedRows) {
      const cell = row[c] ?? "";
      for (const line of cell.split("\n")) {
        natural = Math.max(natural, displayWidth(line));
      }
    }
    widths.push(natural);
  }

  const minWidths = widths.map((width) => Math.min(width, 4));
  let total = widths.reduce((sum, width) => sum + width, 0) + 3 * colCount + 1;
  const maxWidth = Math.max(20, console.width);
  while (total > maxWidth) {
    let widestIndex = -1;
    let widestValue = 0;
    for (let c = 0; c < colCount; c++) {
      const current = widths[c] ?? 0;
      const minimum = minWidths[c] ?? 1;
      if (current > minimum && current > widestValue) {
        widestIndex = c;
        widestValue = current;
      }
    }
    if (widestIndex === -1) {
      break;
    }
    widths[widestIndex] = widestValue - 1;
    total -= 1;
  }

  const wrappedHeaders = renderedHeaders.map((header, index) =>
    wrapRendered(header, widths[index] ?? 1),
  );
  const wrappedRows = renderedRows.map((row) =>
    row.map((cell, index) => wrapRendered(cell, widths[index] ?? 1)),
  );

  const lines: string[] = [];
  const borderInnerWidths = widths.map((width) => width + 2);
  const top = `┏${borderInnerWidths.map((w) => "━".repeat(w)).join("┳")}┓`;
  const headerSeparator = `┡${borderInnerWidths
    .map((w) => "━".repeat(w))
    .join("╇")}┩`;
  const bottom = `└${borderInnerWidths.map((w) => "─".repeat(w)).join("┴")}┘`;

  const tableWidth = total;
  const titleRendered = renderMarkup(`[bold cyan]${title}[/]`);
  const titlePad = Math.max(
    0,
    Math.floor((tableWidth - displayWidth(titleRendered)) / 2),
  );
  if (title) {
    lines.push(`${" ".repeat(titlePad)}${titleRendered}`);
  }

  const renderRowLines = (
    cells: string[][],
    vertical: string,
  ): string[] => {
    const rowHeight = Math.max(1, ...cells.map((lines) => lines.length));
    const output: string[] = [];
    for (let lineIndex = 0; lineIndex < rowHeight; lineIndex++) {
      const parts: string[] = [];
      for (let c = 0; c < colCount; c++) {
        const line = cells[c]?.[lineIndex] ?? "";
        const width = widths[c] ?? 1;
        const padding = Math.max(0, width - displayWidth(line));
        parts.push(` ${line}${" ".repeat(padding)} `);
      }
      output.push(`${vertical}${parts.join(vertical)}${vertical}`);
    }
    return output;
  };

  lines.push(top);
  lines.push(...renderRowLines(wrappedHeaders, "┃"));
  lines.push(headerSeparator);
  for (const row of wrappedRows) {
    lines.push(...renderRowLines(row, "│"));
  }
  lines.push(bottom);

  process.stdout.write(`${lines.join("\n")}\n`);
}

export function printKeyValue(
  items: Array<[string, unknown]>,
  title = "",
): void {
  if (title) {
    console.print(`[bold cyan]${title}[/]`);
  }
  for (const [key, value] of items) {
    const rendered =
      value === null || value === undefined ? "-" : String(value);
    console.print(`  [dim]${key}:[/] ${rendered}`);
  }
}

// ------------------------------------------------------------------ API / 错误处理

export async function safeRequest(
  method: string,
  path: string,
  options?: Parameters<typeof client.request>[2],
): Promise<JsonRecord> {
  try {
    return await client.request(method, path, options);
  } catch (error) {
    if (!(error instanceof HttpStatusError)) {
      throw error;
    }
    const status = error.response.status;
    let apiMessage = "";
    try {
      const body = error.response.json();
      if (isRecord(body)) {
        const message = body["message"];
        if (message !== undefined && message !== null) {
          apiMessage = String(message);
        }
      }
    } catch {
      // 响应不是 JSON 时忽略
    }
    const detail = apiMessage ? ` — ${apiMessage}` : "";

    if (status === 401) {
      console.print(
        `[yellow]⚠[/] 当前认证凭证无法访问该接口 (HTTP 401)${detail}`,
      );
      console.print(
        "[dim]   请确认凭证有效: endfield auth status 查看状态[/]",
      );
      if (apiMessage.toLowerCase().includes("framework")) {
        console.print(
          "[dim]   Framework Token 过期时可自动重新获取: endfield auth framework --authorize[/]",
        );
        console.print(
          "[dim]   或森空岛扫码兜底: endfield auth framework --qr[/]",
        );
      }
    } else if (status === 403) {
      console.print(`[yellow]⚠[/] 该接口需要更高级别权限 (HTTP 403)${detail}`);
      console.print(
        "[dim]   游戏数据接口需 Framework Token: endfield auth framework[/]",
      );
      console.print(
        "[dim]   社区写操作需有效 API Key / JWT[/]",
      );
    } else if (status === 400) {
      console.print(`[yellow]⚠[/] 请求参数不完整或无效 (HTTP 400)${detail}`);
      const lower = apiMessage.toLowerCase();
      if (lower.includes("framework_token") || lower.includes("framework-token")) {
        console.print(
          "[dim]   此接口需要 Framework Token (游戏凭证) 才能访问[/]",
        );
        console.print(
          "[dim]   请通过 森空岛 获取后配置: endfield auth framework[/]",
        );
      } else {
        console.print(
          "[dim]   请检查命令参数，或运行 endfield <command> --help 查看用法[/]",
        );
      }
    } else {
      console.print(`[red]✗[/] HTTP ${status}: ${error.message}`);
    }
    throw new CliExit(1);
  }
}

export function handleResponse(result: JsonRecord, successMsg = ""): unknown {
  const code = result["code"] ?? -1;
  const message = result["message"] ?? "未知错误";
  const data = result["data"];

  if (code === 0) {
    if (successMsg) {
      console.print(`[green]✓[/] ${successMsg}`);
    }
    if (data !== undefined && data !== null) {
      return data;
    }
    return undefined;
  }
  console.print(`[red]✗[/] 错误 (${String(code)}): ${String(message)}`);
  return undefined;
}

export function errorExit(msg: string, code = 1): never {
  console.print(`[red]错误:[/] ${msg}`);
  throw new CliExit(code);
}

export function success(msg: string): void {
  console.print(`[green]✓[/] ${msg}`);
}

export function info(msg: string): void {
  console.print(`[blue]ℹ[/] ${msg}`);
}

export function warn(msg: string): void {
  console.print(`[yellow]⚠[/] ${msg}`);
}

// ------------------------------------------------------------------ 模糊匹配

function editDistance(a: string[], b: string[]): number {
  const previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i++) {
    let diagonal = previous[0] ?? 0;
    previous[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const old = previous[j] ?? 0;
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      const insertion = (previous[j] ?? 0) + 1;
      const deletion = (previous[j - 1] ?? 0) + 1;
      const substitution = diagonal + cost;
      previous[j] = Math.min(insertion, deletion, substitution);
      diagonal = old;
    }
  }
  return previous[b.length] ?? 0;
}

function similarity(a: string, b: string): number {
  const left = Array.from(a);
  const right = Array.from(b);
  const maxLength = Math.max(left.length, right.length);
  if (maxLength === 0) {
    return 1;
  }
  return 1 - editDistance(left, right) / maxLength;
}

export function getCloseMatches(
  word: string,
  possibilities: string[],
  n = 3,
  cutoff = 0.6,
): string[] {
  const scored: Array<{ score: number; index: number; value: string }> = [];
  possibilities.forEach((value, index) => {
    const score = similarity(word, value);
    if (score >= cutoff) {
      scored.push({ score, index, value });
    }
  });
  scored.sort((a, b) => {
    if (b.score !== a.score) {
      return b.score - a.score;
    }
    return b.index - a.index;
  });
  return scored.slice(0, n).map((item) => item.value);
}
