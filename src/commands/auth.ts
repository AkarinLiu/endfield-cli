/** 认证管理命令. */
import { Command } from "commander";
import { client, HttpStatusError, RequestError } from "../client.js";
import { config } from "../config.js";
import { asRecord, asString, type JsonRecord } from "../json.js";
import { promptConfirm, promptHidden } from "../prompt.js";
import { CliExit } from "../errors.js";
import {
  console,
  errorExit,
  info,
  openBrowser,
  printKeyValue,
  sleep,
  success,
} from "../utils.js";

// 浏览器授权登录（数据授权）参数
const AUTHORIZE_CLIENT_ID = "endfield-cli";
const AUTHORIZE_CLIENT_NAME = "endfield-cli";
const AUTHORIZE_SCOPES = ["game_data"];
// 授权确认页位于网页版控制台（非 API 域名）；可通过环境变量覆盖
const WEB_CONSOLE_URL = (
  process.env.ENDFIELD_WEB_URL ?? "https://end.shallow.ink"
).replace(/\/+$/, "");

export function createAuthCommand(): Command {
  const authGroup = new Command("auth").description("管理 API 认证凭证");

  authGroup
    .command("status")
    .description("查看当前认证状态")
    .action(async () => {
      const mode = config.authMode;
      const modeDisplay: Record<string, string> = {
        anonymous: "匿名访问 (Anonymous Token)",
        jwt: "JWT 登录 (Access Token)",
        apikey: "API Key 开发者",
      };

      let ftDesc = "未设置";
      if (config.frameworkToken) {
        const state = await frameworkTokenState();
        const stateLabel =
          state === "valid"
            ? "有效"
            : state === "invalid"
              ? "已过期，建议重新浏览器授权登录"
              : "状态未知";
        ftDesc = `已设置 (${stateLabel})`;
      }

      const items: Array<[string, unknown]> = [
        ["登录方式", modeDisplay[mode] ?? mode],
        ["API 地址", config.baseUrl],
        [
          "Anonymous Token",
          mode === "anonymous" && config.anonymousToken ? "已设置" : "未设置",
        ],
        [
          "Access Token (JWT)",
          mode === "jwt" && config.accessToken ? "已设置" : "未设置",
        ],
        [
          "API Key",
          mode === "apikey" && config.apiKey ? "已设置" : "未设置",
        ],
        ["Framework Token (游戏凭证)", ftDesc],
      ];
      printKeyValue(items, "认证状态");
    });

  authGroup
    .command("login")
    .description(
      "登录协议终端账号 (默认设置 JWT；--browser 使用浏览器授权登录获取游戏数据凭证)",
    )
    .option("-t, --token <token>", "JWT Access Token")
    .option(
      "-b, --browser",
      "浏览器授权登录（推荐，通过协议终端授权获取游戏数据凭证）",
    )
    .option("--authorize", "同 --browser（浏览器授权登录）")
    .option("-f, --force", "跳过有效性检查，强制重新进行浏览器授权登录")
    .action(
      async (options: {
        token?: string;
        browser?: boolean;
        authorize?: boolean;
        force?: boolean;
      }) => {
        const browserMode = Boolean(options.browser || options.authorize);
        if (options.token && browserMode) {
          errorExit("--token 与 --browser/--authorize 不能同时使用");
        }
        if (browserMode) {
          await browserLogin(Boolean(options.force));
          return;
        }
        const token = options.token ?? (await promptHidden("Token: "));
        config.accessToken = token;
        success("JWT Access Token 已设置，认证模式切换为 JWT 登录");
        console.print(
          "  [dim]同一协议终端账号仅使用一种登录方式，已清除其他登录凭证[/]",
        );
      },
    );

  authGroup
    .command("browser")
    .alias("authorize")
    .description(
      "浏览器授权登录（推荐，通过协议终端授权获取游戏数据凭证）",
    )
    .option("-f, --force", "跳过有效性检查，强制重新授权")
    .action(async (options: { force?: boolean }) => {
      await browserLogin(Boolean(options.force));
    });

  authGroup
    .command("anonymous")
    .description("设置匿名访问凭证")
    .option("-t, --token <token>", "Anonymous Token")
    .action(async (options: { token?: string }) => {
      const token = options.token ?? (await promptHidden("Anonymous Token: "));
      config.anonymousToken = token;
      success("Anonymous Token 已设置，认证模式切换为匿名访问");
    });

  authGroup
    .command("apikey")
    .description("设置 API Key 开发者凭证")
    .option("-k, --key <key>", "API Key")
    .action(async (options: { key?: string }) => {
      const key = options.key ?? (await promptHidden("API Key: "));
      config.apiKey = key;
      success("API Key 已设置，认证模式切换为 API Key");
    });

  authGroup
    .command("framework")
    .description(
      "设置游戏数据凭证 (Framework Token；推荐使用 auth browser / auth login --browser)",
    )
    .option("-t, --token <token>", "Framework Token (森空岛)")
    .option("--authorize", "浏览器授权登录获取（推荐，与网页版共用凭证）")
    .option("-f, --force", "跳过有效性检查，强制重新授权")
    .action(
      async (options: {
        token?: string;
        authorize?: boolean;
        force?: boolean;
      }) => {
        const authorizeMode = Boolean(options.authorize);
        const force = Boolean(options.force);
        let token = options.token ?? "";

        if (authorizeMode && token) {
          errorExit("--token 与 --authorize 不能同时使用");
        }
        if (authorizeMode) {
          await browserLogin(force);
          return;
        }
        if (!token) {
          token = await promptHidden("Framework Token (森空岛): ");
        }
        config.frameworkToken = token;
        success("Framework Token 已设置");
        const suffix = token.length > 18 ? token.slice(-6) : "";
        console.print(
          `  [dim]Token:[/] ${token.slice(0, 12)}...${suffix}`,
        );
      },
    );

  authGroup
    .command("clear")
    .description("清除所有凭证")
    .option("-f, --force", "跳过确认")
    .action(async (options: { force?: boolean }) => {
      if (!options.force) {
        await promptConfirm("确定要清除所有认证凭证吗？", false, true);
      }
      config.clearAll();
      success("所有凭证已清除");
    });

  return authGroup;
}

async function browserLogin(force: boolean): Promise<void> {
  /** 浏览器授权登录：统一获取当前协议终端账号的游戏数据凭证. */
  if (!(config.apiKey || config.accessToken)) {
    errorExit(
      "浏览器授权登录需要先设置协议终端账号凭证（API Key 或 JWT）: endfield-cli auth apikey / endfield-cli auth login",
    );
  }
  if (!force && config.frameworkToken) {
    const state = await frameworkTokenState();
    if (state === "valid") {
      info("当前协议终端账号已完成浏览器授权登录，Framework Token 仍然有效");
      console.print("    [dim]如需重新授权请加 --force[/]");
      return;
    }
    if (state === "invalid") {
      console.print(
        "[dim]已保存的 Framework Token 已过期或失效，将重新进行浏览器授权登录[/]",
      );
    }
  }
  const token = await frameworkViaAuthorize();
  config.frameworkToken = token;
  success("浏览器授权登录成功，Framework Token 已设置");
  console.print("  [dim]已与网页版控制台共用同一账号凭证，互不影响[/]");
  const suffix = token.length > 18 ? token.slice(-6) : "";
  console.print(`  [dim]Token:[/] ${token.slice(0, 12)}...${suffix}`);
}

async function frameworkTokenState(token?: string): Promise<string> {
  /** 校验 Framework Token 状态. */
  const ft = token !== undefined ? token : config.frameworkToken;
  if (!ft) {
    return "invalid";
  }
  try {
    const resp = await client.request("GET", "/api/endfield/user", {
      timeout: 5.0,
      extraHeaders: { "X-Framework-Token": ft },
    });
    if (resp["code"] === 0) {
      return "valid";
    }
  } catch (error) {
    if (error instanceof HttpStatusError) {
      let body: JsonRecord = {};
      try {
        const parsed = error.response.json();
        body = asRecord(parsed);
      } catch {
        body = {};
      }
      // 40301 = 无效的 Framework Token 或会话已过期，需要重新登录
      if (error.response.status === 403 && body["code"] === 40301) {
        return "invalid";
      }
    } else if (error instanceof RequestError) {
      // 网络异常时无法判断
    } else {
      throw error;
    }
  }
  return "unknown";
}

function authorizeDeadline(expiresAt: string | null): number {
  /** 授权请求有效时长（秒），取 expires_at 与上限的较小值. */
  if (expiresAt) {
    const timestamp = Date.parse(expiresAt.replace("Z", "+00:00"));
    if (!Number.isNaN(timestamp)) {
      const remaining = timestamp / 1000 - Date.now() / 1000;
      if (remaining > 0) {
        return Math.min(remaining, 600);
      }
    }
  }
  return 300;
}

async function obtainValidToken(): Promise<string> {
  /** 通过浏览器授权登录获取可用的 Framework Token（同一协议终端账号统一登录方式）. */
  let token: string;
  try {
    token = await frameworkViaAuthorize();
  } catch (error) {
    if (error instanceof CliExit) {
      console.print(
        "[yellow]⚠[/] 浏览器授权登录未完成，可手动重试: endfield-cli auth login --browser",
      );
    }
    throw error;
  }
  if ((await frameworkTokenState(token)) !== "valid") {
    console.print(
      "[yellow]⚠[/] 浏览器授权返回的凭证不可用（森空岛游戏会话可能已过期或未绑定角色）",
    );
    errorExit(
      "请确认网页版控制台已绑定有效的森空岛角色后重试 endfield-cli auth login --browser",
    );
  }
  return token;
}

export async function ensureFrameworkToken(): Promise<void> {
  /** 确保存在有效的 Framework Token，缺失/过期时自动通过浏览器授权登录获取. */
  if (!config.frameworkToken) {
    console.print("[yellow]⚠[/] Framework Token 未配置，需要浏览器授权登录");
    await acquireFrameworkToken();
    return;
  }
  const state = await frameworkTokenState();
  if (state === "valid" || state === "unknown") {
    return;
  }
  console.print(
    "[yellow]⚠[/] Framework Token 已过期或失效，正在重新进行浏览器授权登录...",
  );
  await acquireFrameworkToken();
}

async function acquireFrameworkToken(): Promise<void> {
  /** 通过当前协议终端账号进行浏览器授权登录；缺失接口凭证时给出明确指引. */
  if (config.apiKey || config.accessToken) {
    console.print(
      "    [dim]将通过浏览器授权登录获取（复用当前协议终端账号凭证，无需森空岛扫码）[/]",
    );
    const token = await obtainValidToken();
    config.frameworkToken = token;
    success("浏览器授权登录成功，已获取 Framework Token");
    return;
  }
  console.print(
    "[yellow]⚠[/] 浏览器授权登录需要协议终端账号凭证（API Key 或 JWT）",
  );
  console.print("    [dim]方式一: endfield-cli auth apikey（配置 API Key）[/]");
  console.print("    [dim]方式二: endfield-cli auth login（登录 JWT）[/]");
  console.print(
    "    [dim]完成后重试本命令会自动进行浏览器授权登录；也可手动执行 endfield-cli auth login --browser[/]",
  );
  throw new CliExit(1);
}

async function frameworkViaAuthorize(): Promise<string> {
  /** 浏览器授权登录流程，直接通过 API 获取 framework_token. */
  if (!(config.apiKey || config.accessToken)) {
    errorExit(
      "浏览器授权登录需要先设置协议终端账号凭证（API Key 或 JWT）: endfield-cli auth apikey / endfield-cli auth login",
    );
  }

  console.print("[bold cyan]浏览器授权登录[/]");
  console.print("  1. 正在创建授权请求...");
  const resp = await client.post("/api/v1/authorization/requests", {
    json: {
      client_id: AUTHORIZE_CLIENT_ID,
      client_name: AUTHORIZE_CLIENT_NAME,
      client_type: "cli",
      scopes: AUTHORIZE_SCOPES,
    },
  });
  if (resp["code"] !== 0) {
    errorExit(`创建授权请求失败: ${asString(resp["message"], "未知错误")}`);
  }
  const data = asRecord(resp["data"]);
  const requestId = asString(data["request_id"], "");
  const authUrl = asString(data["auth_url"], "");
  if (!requestId) {
    errorExit("授权请求响应缺少 request_id");
  }

  const fullUrl = authUrl.startsWith("http")
    ? authUrl
    : `${WEB_CONSOLE_URL}${authUrl}`;
  console.print(
    "  2. 请在浏览器中登录协议终端账号并确认授权",
  );
  console.print(`     授权地址: [cyan]${fullUrl}[/]`);
  console.print(
    "     [dim]授权确认后将复用该协议终端账号的现有凭证，无需再次森空岛扫码[/]",
  );
  openBrowser(fullUrl);

  // 轮询授权状态
  const expiresAt = data["expires_at"];
  const deadline =
    Date.now() / 1000 +
    authorizeDeadline(typeof expiresAt === "string" ? expiresAt : null);
  let lastStatus = "";
  while (Date.now() / 1000 < deadline) {
    await sleep(2000);
    let sdata: JsonRecord;
    try {
      const sresp = await client.get(
        `/api/v1/authorization/requests/${requestId}/status`,
      );
      sdata = asRecord(sresp["data"]);
    } catch {
      continue;
    }
    const status = asString(sdata["status"], "");
    if (status && status !== lastStatus) {
      console.print(`  [dim]状态: ${status}[/]`);
      lastStatus = status;
    }
    // approved/used 均为授权成功状态：used 表示请求已被消费，token 随响应返回
    if (status === "approved" || status === "used") {
      let token =
        asString(sdata["framework_token"], "") ||
        asString(sdata["token"], "") ||
        asString(sdata["access_token"], "");
      if (!token) {
        // 回退：部分状态下 status 接口可能不再携带 token，改从请求详情获取
        try {
          const detail = await client.get(
            `/api/v1/authorization/requests/${requestId}`,
          );
          const ddata = asRecord(detail["data"]);
          token =
            asString(ddata["framework_token"], "") ||
            asString(ddata["token"], "") ||
            asString(ddata["access_token"], "");
        } catch {
          // 忽略详情获取失败
        }
      }
      if (token) {
        console.print("  [green]✓[/] 授权成功");
        return token;
      }
      console.print(
        `[yellow]⚠[/] 授权已通过 (状态: ${status})，但未能获取到 framework_token`,
      );
      errorExit(
        "授权请求已被使用但凭证获取失败，请重新执行 endfield-cli auth login --browser",
      );
    } else if (
      status === "rejected" ||
      status === "expired" ||
      status === "failed" ||
      status === "cancelled"
    ) {
      console.print(`[yellow]⚠[/] 授权未完成 (状态: ${status})`);
      errorExit(
        "授权已拒绝或过期，请重试 endfield-cli auth login --browser",
      );
    }
  }

  console.print("[yellow]⚠[/] 等待授权超时");
  errorExit(
    "未在有效期内确认授权，请重试 endfield-cli auth login --browser",
  );
}
