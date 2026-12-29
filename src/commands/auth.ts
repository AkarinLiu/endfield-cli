/** 认证管理命令. */
import { Argument, Command } from "commander";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { client, HttpStatusError, RequestError } from "../client.js";
import { config, type AuthMode } from "../config.js";
import {
  asNumber,
  asRecord,
  asRecords,
  asString,
  type JsonRecord,
} from "../json.js";
import { promptConfirm, promptHidden } from "../prompt.js";
import { decodeQrPng, renderQr, toGrid } from "../qr.js";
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

// 网页授权（数据授权）参数
const AUTHORIZE_CLIENT_ID = "endfield-cli";
const AUTHORIZE_CLIENT_NAME = "endfield-cli";
const AUTHORIZE_SCOPES = ["game_data"];
// 授权确认页位于网页版控制台（非 API 域名）；可通过环境变量覆盖
const WEB_CONSOLE_URL = (
  process.env.ENDFIELD_WEB_URL ?? "https://end.shallow.ink"
).replace(/\/+$/, "");

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isAuthMode(value: string): value is AuthMode {
  return value === "anonymous" || value === "jwt" || value === "apikey";
}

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
              ? "已过期，建议重新登录"
              : "状态未知";
        ftDesc = `已设置 (${stateLabel})`;
      }

      const items: Array<[string, unknown]> = [
        ["认证模式", modeDisplay[mode] ?? mode],
        ["API 地址", config.baseUrl],
        ["Anonymous Token", config.anonymousToken ? "已设置" : "未设置"],
        ["Access Token (JWT)", config.accessToken ? "已设置" : "未设置"],
        ["API Key", config.apiKey ? "已设置" : "未设置"],
        ["Framework Token (游戏凭证)", ftDesc],
      ];
      printKeyValue(items, "认证状态");
    });

  authGroup
    .command("anonymous")
    .description("设置匿名访问凭证")
    .option("-t, --token <token>", "Anonymous Token")
    .action(async (options: { token?: string }) => {
      const token = options.token ?? (await promptHidden("Anonymous Token: "));
      config.anonymousToken = token;
      config.authMode = "anonymous";
      success("Anonymous Token 已设置，认证模式切换为匿名访问");
    });

  authGroup
    .command("login")
    .description("设置 JWT 登录凭证")
    .option("-t, --token <token>", "JWT Access Token")
    .action(async (options: { token?: string }) => {
      const token = options.token ?? (await promptHidden("Token: "));
      config.accessToken = token;
      config.authMode = "jwt";
      success("JWT Access Token 已设置，认证模式切换为 JWT 登录");
    });

  authGroup
    .command("apikey")
    .description("设置 API Key 开发者凭证")
    .option("-k, --key <key>", "API Key")
    .action(async (options: { key?: string }) => {
      const key = options.key ?? (await promptHidden("API Key: "));
      config.apiKey = key;
      config.authMode = "apikey";
      success("API Key 已设置，认证模式切换为 API Key");
    });

  authGroup
    .command("framework")
    .description("设置游戏数据凭证 (Framework Token)")
    .option("-t, --token <token>", "Framework Token (森空岛)")
    .option("--qr", "森空岛 App 扫码登录获取")
    .option("--authorize", "协议终端网页授权获取（推荐，与网页版共用凭证）")
    .option("-f, --force", "跳过有效性检查，强制重新登录/授权")
    .action(
      async (options: {
        token?: string;
        qr?: boolean;
        authorize?: boolean;
        force?: boolean;
      }) => {
        const qrMode = Boolean(options.qr);
        const authorizeMode = Boolean(options.authorize);
        const force = Boolean(options.force);
        let token = options.token ?? "";

        if (qrMode && authorizeMode) {
          errorExit("--qr 与 --authorize 不能同时使用");
        }
        if (authorizeMode || qrMode) {
          if (!force && (await confirmRedundantLogin())) {
            return;
          }
          if (authorizeMode) {
            // 网页授权优先，凭证不可用时自动改用森空岛扫码兜底
            token = await obtainValidToken();
          } else {
            token = await frameworkViaQr();
          }
        }
        if (!token) {
          token = await promptHidden("Framework Token (森空岛): ");
        }
        config.frameworkToken = token;
        success("Framework Token 已设置");
        if (authorizeMode) {
          console.print(
            "  [dim]已与 网页版控制台 共用同一账号凭证，互不影响[/]",
          );
        }
        const suffix = token.length > 18 ? token.slice(-6) : "";
        console.print(
          `  [dim]Token:[/] ${token.slice(0, 12)}...${suffix}`,
        );
      },
    );

  authGroup
    .command("switch")
    .description("切换认证模式")
    .addArgument(
      new Argument("<mode>", "认证模式").choices([
        "anonymous",
        "jwt",
        "apikey",
      ]),
    )
    .action((mode: string) => {
      if (!isAuthMode(mode)) {
        errorExit(`无效的认证模式: ${mode}`);
      }
      config.authMode = mode;
      const modeNames: Record<string, string> = {
        anonymous: "匿名访问",
        jwt: "JWT 登录",
        apikey: "API Key",
      };
      success(`已切换为 ${modeNames[mode] ?? mode} 模式`);
    });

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

async function confirmRedundantLogin(): Promise<boolean> {
  /** 已保存的 Framework Token 仍有效时，提示重复扫码登录的影响.
   *
   * 返回 true 表示用户选择取消（保留现有凭证）。
   */
  if (!config.frameworkToken) {
    return false;
  }
  const state = await frameworkTokenState();
  if (state === "valid") {
    console.print("[yellow]⚠[/] 当前已保存的 Framework Token 仍然有效");
    console.print(
      "    [dim]同一个森空岛账号在同一时间仅保留一份有效凭证，重新扫码登录[/]",
    );
    console.print(
      "    [dim]会使 网页版控制台 等其他设备上该账号的凭证失效[/]",
    );
    const confirmed = await promptConfirm("仍然继续重新扫码登录？", false);
    if (!confirmed) {
      info("已取消，继续使用现有 Framework Token");
      return true;
    }
  } else if (state === "invalid") {
    console.print(
      "[dim]已保存的 Framework Token 已过期或失效，将重新获取凭证[/]",
    );
  }
  return false;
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
  /** 获取可用的 Framework Token：协议终端网页授权优先，森空岛扫码兜底. */
  let token: string;
  try {
    token = await frameworkViaAuthorize();
  } catch (error) {
    if (error instanceof CliExit) {
      console.print(
        "[yellow]⚠[/] 网页授权未完成，可用森空岛扫码兜底: endfield auth framework --qr",
      );
    }
    throw error;
  }
  if ((await frameworkTokenState(token)) !== "valid") {
    console.print(
      "[yellow]⚠[/] 网页授权返回的凭证不可用（森空岛游戏会话可能已过期）",
    );
    console.print(
      "[yellow]⚠[/] 正在改用 森空岛扫码登录 兜底获取凭证...",
    );
    token = await frameworkViaQr();
  }
  return token;
}

export async function ensureFrameworkToken(): Promise<void> {
  /** 确保存在有效的 Framework Token，缺失/过期时自动获取. */
  if (!config.frameworkToken) {
    console.print("[yellow]⚠[/] Framework Token 未配置");
    await acquireFrameworkToken();
    return;
  }
  const state = await frameworkTokenState();
  if (state === "valid" || state === "unknown") {
    return;
  }
  console.print(
    "[yellow]⚠[/] Framework Token 已过期或失效，正在重新获取...",
  );
  await acquireFrameworkToken();
}

async function acquireFrameworkToken(): Promise<void> {
  /** 尝试获取可用的 Framework Token；不可用时给出森空岛扫码兜底指引. */
  if (config.apiKey || config.accessToken) {
    console.print(
      "    [dim]将通过协议终端网页授权获取（复用网页版凭证，无需森空岛扫码）[/]",
    );
    const token = await obtainValidToken();
    config.frameworkToken = token;
    success("已获取 Framework Token");
    return;
  }
  console.print("[yellow]⚠[/] 需要 API Key 或 JWT 登录后才能自动授权");
  console.print(
    "    [dim]方式一（推荐）: endfield auth apikey 后重试本命令，将自动使用网页授权[/]",
  );
  console.print(
    "    [dim]方式二（森空岛兜底）: endfield auth framework --qr 扫码登录[/]",
  );
  throw new CliExit(1);
}

async function frameworkViaAuthorize(): Promise<string> {
  /** 协议终端网页授权流程，直接通过 API 获取 framework_token. */
  if (!(config.apiKey || config.accessToken)) {
    errorExit(
      "网页授权需要先配置 API Key 或 JWT 登录: endfield auth apikey / endfield auth login",
    );
  }

  console.print("[bold cyan]协议终端网页授权[/]");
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
    "  2. 请在浏览器中完成授权确认（需登录网页版控制台）",
  );
  console.print(`     授权地址: [cyan]${fullUrl}[/]`);
  console.print(
    "     [dim]网页版确认后将直接复用其账号凭证，无需再次森空岛扫码[/]",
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
        "授权请求已被使用但凭证获取失败，请重新执行 endfield auth framework --authorize",
      );
    } else if (
      status === "rejected" ||
      status === "expired" ||
      status === "failed" ||
      status === "cancelled"
    ) {
      console.print(`[yellow]⚠[/] 授权未完成 (状态: ${status})`);
      errorExit("授权已拒绝或过期，请重试 endfield auth framework --authorize");
    }
  }

  console.print("[yellow]⚠[/] 等待授权超时");
  errorExit(
    "未在有效期内确认授权，请重试 endfield auth framework --authorize",
  );
}

async function frameworkViaQr(): Promise<string> {
  /** 森空岛扫码登录流程，返回最终的 framework_token. */
  console.print("[bold cyan]森空岛扫码登录[/]");
  console.print("  1. 正在获取二维码...");
  const resp = await client.get("/login/endfield/qr");
  if (resp["code"] !== 0) {
    errorExit(`获取二维码失败: ${asString(resp["message"], "未知错误")}`);
  }
  const data = asRecord(resp["data"]);
  const ft = asString(data["framework_token"], "");
  const scanId = data["scan_id"];
  const qrUri = asString(data["qrcode"], "");
  const expireMs = asNumber(data["expire"], 0);
  if (!ft || !qrUri) {
    errorExit("二维码响应缺少必要字段");
  }

  // 保存二维码图片（供 AI 助手在对话中展示、或本地查看）
  const imgPath = path.join(os.tmpdir(), "endfield_qr.png");
  try {
    const parts = qrUri.split(",");
    const b64 = parts[1];
    if (b64 === undefined) {
      throw new Error("缺少 base64 数据");
    }
    fs.writeFileSync(imgPath, Buffer.from(b64, "base64"));
  } catch (error) {
    errorExit(`二维码图片解析失败: ${errorMessage(error)}`);
  }

  console.print(
    "  2. 二维码如下，请打开 森空岛 App → 扫一扫 完成登录",
  );
  // 优先在终端中渲染二维码；失败时回退为打开图片查看
  try {
    const moduleGrid = toGrid(decodeQrPng(fs.readFileSync(imgPath)));
    try {
      for (const line of renderQr(moduleGrid)) {
        console.print(`     ${line}`);
      }
    } catch {
      // 终端不支持 Unicode 半块字符时的 ASCII 兜底
      for (const line of renderQr(moduleGrid, true)) {
        console.print(`     ${line}`);
      }
    }
  } catch (error) {
    console.print(
      `[yellow]⚠[/] 终端渲染二维码失败: ${errorMessage(error)}`,
    );
    console.print("     已自动打开二维码图片，请用 森空岛 App 扫码");
    openBrowser(pathToFileURL(imgPath).href);
  }
  console.print(`     [dim]二维码图片已保存: ${imgPath}[/]`);
  console.print("     [dim]如需在对话中展示，可把该图片发送给 AI 助手[/]");

  // 轮询扫码状态
  const remaining = Math.max((expireMs - Date.now()) / 1000, 30);
  const deadline = Date.now() / 1000 + remaining;
  let status = "";
  let sdata: JsonRecord = {};
  while (Date.now() / 1000 < deadline) {
    await sleep(2000);
    try {
      const sresp = await client.get("/login/endfield/qr/status", {
        params: { framework_token: ft },
      });
      sdata = asRecord(sresp["data"]);
    } catch {
      continue;
    }
    status = asString(sdata["status"], "");
    const msg = asString(sdata["msg"], "");
    if (status === "done") {
      break;
    } else if (status === "expired" || status === "failed") {
      break;
    } else if (status === "scanned") {
      console.print("  [green]✓[/] 已扫描，请在手机上确认登录");
    } else if (status === "authed") {
      if (msg) {
        console.print(`  [dim]${msg}[/]`);
      }
    } else if (status === "pending" || status === "") {
      if (msg) {
        console.print(`  [dim]状态: ${msg}[/]`);
      }
    }
  }

  if (status !== "done") {
    console.print(
      `[yellow]⚠[/] 登录未完成 (状态: ${status || "pending"})`,
    );
    errorExit("二维码已过期或未确认，请重试 endfield auth framework --qr");
  }

  // 确认登录，获取正式 token
  console.print("  3. 正在确认登录...");
  // 与网页版一致：优先使用 status 返回的 framework_token（服务端可能在 done 时轮换令牌）
  const confirmFt = asString(sdata["framework_token"], "") || ft;
  const cresp = await client.post("/login/endfield/qr/confirm", {
    json: { framework_token: confirmFt, scan_id: scanId },
  });
  if (cresp["code"] !== 0) {
    errorExit(`确认登录失败: ${asString(cresp["message"], "未知错误")}`);
  }
  const cdata = asRecord(cresp["data"]);
  const finalToken = asString(cdata["framework_token"], "") || confirmFt;
  console.print("  [green]✓[/] 登录成功");
  console.print(
    "  [yellow]⚠[/] 该森空岛账号在 网页版控制台 等其他设备上的旧凭证已失效",
  );
  console.print(
    "     [dim]网页版刷新页面（或重新登录）后即可同步最新凭证[/]",
  );

  // 自动绑定到当前 API Key（幂等操作：重复绑定返回“绑定更新成功”)
  // 绑定记录同步最新 framework_token 后，网页版控制台刷新页面即可复用同一凭证
  const roles = asRecords(cdata["available_roles"]);
  const firstRole = roles[0];
  if (config.apiKey && firstRole) {
    const sklandUid = asString(firstRole["skland_uid"], "");
    if (sklandUid) {
      let bresp: JsonRecord;
      try {
        bresp = await client.post("/api/v1/bindings", {
          json: {
            framework_token: finalToken,
            user_identifier: `skland_${sklandUid}`,
          },
        });
      } catch (error) {
        if (error instanceof HttpStatusError) {
          bresp = { code: error.response.status, message: "绑定请求失败" };
        } else {
          throw error;
        }
      }
      if (bresp["code"] === 0) {
        const bdata = asRecord(bresp["data"]);
        const nick =
          asString(bdata["nickname"], "") ||
          asString(firstRole["nickname"], "") ||
          sklandUid;
        console.print(
          `  [green]✓[/] 已绑定账号: ${nick} [dim](网页版刷新后同步最新凭证)[/]`,
        );
      } else {
        console.print(
          `[yellow]⚠[/] 自动绑定失败: ${asString(bresp["message"], "未知错误")}`,
        );
        console.print(
          "[dim]   不影响 Token 保存；可稍后重试本命令或手动绑定[/]",
        );
      }
    }
  } else if (firstRole) {
    console.print(
      "[dim]   未配置 API Key，跳过自动绑定（仅保存 Token）[/]",
    );
  }
  try {
    fs.unlinkSync(imgPath);
  } catch {
    // 文件可能已被删除
  }
  return finalToken;
}
