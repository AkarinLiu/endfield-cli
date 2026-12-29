/** 订阅计划命令. */
import { Command } from "commander";
import { client, HttpStatusError, type RequestOptions } from "../client.js";
import { CliExit } from "../errors.js";
import {
  asRecord,
  asRecords,
  console,
  handleResponse,
  hasOwn,
  isRecord,
  printKeyValue,
  printTable,
  type JsonRecord,
} from "../utils.js";

async function safeRequestSubscription(
  method: string,
  path: string,
  options?: RequestOptions,
): Promise<JsonRecord> {
  /** 请求真实 API；对 401/403 给出友好提示. */
  try {
    return await client.request(method, path, options);
  } catch (error) {
    if (!(error instanceof HttpStatusError)) {
      throw error;
    }
    const status = error.response.status;
    if (status === 401) {
      console.print(
        "[yellow]⚠[/] 当前认证凭证无法访问该接口 (HTTP 401)",
      );
      console.print(
        "[dim]   请确认 API Key 有效: endfield auth apikey 重新配置[/]",
      );
      console.print("[dim]   或使用 JWT 登录: endfield auth login[/]");
    } else if (status === 403) {
      console.print(
        "[yellow]⚠[/] 该接口需要更高级别的订阅计划 (HTTP 403)",
      );
    } else {
      console.print(`[red]✗[/] HTTP ${status}: ${error.message}`);
    }
    throw new CliExit(1);
  }
}

export function createSubscriptionCommand(): Command {
  const subscriptionGroup = new Command("subscription").description(
    "查询订阅计划和配额信息",
  );

  subscriptionGroup
    .command("plans")
    .description("查看订阅计划")
    .action(async () => {
      const result = await client.get("/api/v1/subscription/plans");
      const data = handleResponse(result);
      if (data) {
        const record = asRecord(data);
        const plans = asRecords(record["plans"]);
        const rows = plans.map((plan) => {
          const monthlyPrice = plan["monthly_price"];
          const price = monthlyPrice ? `¥${String(monthlyPrice)}/月` : "免费";
          return [
            plan["name"] ?? "-",
            plan["description"] ?? "-",
            price,
            String(plan["rate_limit"] ?? "-"),
            String(plan["daily_quota"] ?? "-"),
            String(plan["monthly_quota"] ?? "-"),
          ];
        });
        printTable(
          "订阅计划",
          [
            { header: "计划" },
            { header: "说明" },
            { header: "价格" },
            { header: "速率限制" },
            { header: "日配额" },
            { header: "月配额" },
          ],
          rows,
        );
        for (const pack of asRecords(record["quota_packs"])) {
          console.print(
            `[dim]量包: ${String(pack["name"] ?? "-")} ¥${String(pack["price"] ?? "-")}[/]`,
          );
        }
      } else {
        // Fallback: show known plans from docs
        console.print("[bold cyan]订阅计划 (来自文档)[/]");
        const rows = [
          ["Free", "免费", "300 次/分钟", "10,000", "30,000"],
          ["Pro", "¥9/月 | ¥90/年", "600 次/分钟", "50,000", "1,000,000"],
          ["Plus", "¥15/月 | ¥150/年", "无限制", "无限制", "无限制"],
        ];
        printTable(
          "订阅计划",
          [
            { header: "计划" },
            { header: "价格" },
            { header: "速率限制" },
            { header: "日配额" },
            { header: "月配额" },
          ],
          rows,
        );
      }

      console.print();
      console.print(
        "[dim]签到可免费获得额外配额，签到配额可访问 Pro 级接口。[/]",
      );
    });

  subscriptionGroup
    .command("status")
    .description("查看当前订阅与配额状态 (需有效 API Key / JWT)")
    .action(async () => {
      const result = await safeRequestSubscription(
        "GET",
        "/api/v1/subscription/status",
      );
      const data = handleResponse(result);
      if (data) {
        const record = asRecord(data);
        const planValue = record["plan"];
        const plan = isRecord(planValue) ? planValue : {};
        const planDisplay = isRecord(planValue)
          ? (plan["name"] ?? record["plan_name"] ?? "-")
          : (planValue ?? "-");
        printKeyValue(
          [
            ["当前计划", planDisplay],
            [
              "计划级别",
              isRecord(planValue) ? (plan["access_level"] ?? "-") : "-",
            ],
            [
              "速率限制",
              isRecord(planValue)
                ? `${String(plan["rate_limit"] ?? "-")} 次/分钟`
                : "-",
            ],
            [
              "今日已用配额",
              record["daily_used"] ?? record["today_used"] ?? "-",
            ],
            [
              "今日配额",
              record["daily_quota"] ?? record["today_quota"] ?? "-",
            ],
            ["本月已用配额", record["monthly_used"] ?? "-"],
            ["本月配额", record["monthly_quota"] ?? "-"],
          ],
          "订阅状态",
        );
      }
    });

  subscriptionGroup
    .command("signin")
    .description("查看 API 平台签到状态 (签到需在 Web 控制台完成人机验证)")
    .action(async () => {
      const result = await safeRequestSubscription(
        "GET",
        "/api/v1/subscription/checkin/status",
      );
      const data = handleResponse(result);
      if (data) {
        const record = asRecord(data);
        const checked = hasOwn(record, "checked_in_today")
          ? record["checked_in_today"]
          : record["checked_in"];
        printKeyValue(
          [
            ["今日是否已签到", checked ? "是" : "否"],
            [
              "本月签到天数",
              record["monthly_checked_days"] ?? record["month_days"] ?? "-",
            ],
            [
              "本月签到配额",
              record["monthly_signin_quota"] ??
                record["signin_quota"] ??
                "-",
            ],
          ],
          "签到状态",
        );
        if (!checked) {
          console.print();
          console.print(
            "[yellow]⚠[/] 平台签到需要人机验证 (PoW + CAPTCHA)，请到 Web 控制台完成:",
          );
          console.print("[dim]  https://end.shallow.ink/dashboard[/]");
        }
      }
    });

  return subscriptionGroup;
}
