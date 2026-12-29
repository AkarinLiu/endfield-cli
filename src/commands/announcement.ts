/** 公告命令. */
import { Command } from "commander";
import { client } from "../client.js";
import {
  asArray,
  asNumber,
  asRecord,
  asRecords,
  asString,
  formatLocalDate,
  formatLocalDateTime,
  handleResponse,
  hasOwn,
  printTable,
  safeRequest,
  console,
  errorExit,
} from "../utils.js";

function listFromPayload(data: unknown): unknown[] {
  if (Array.isArray(data)) {
    return data;
  }
  const record = asRecord(data);
  if (hasOwn(record, "list")) {
    return asArray(record["list"]);
  }
  return asArray(record["items"]);
}

async function resolveItemId(announcementId: string): Promise<string | null> {
  /** 将列表中的 ID 解析为接口所需的 item_id. */
  if (/^\d+$/.test(announcementId)) {
    return announcementId;
  }
  try {
    const result = await client.get("/api/announcements", {
      params: { game_id: 3, limit: 100 },
    });
    const data = handleResponse(result);
    if (data) {
      for (const ann of asRecords(listFromPayload(data))) {
        const id = asString(ann["id"], "");
        const itemId = asString(ann["item_id"], "");
        if (id === announcementId || itemId === announcementId) {
          return itemId || null;
        }
      }
    }
  } catch {
    // 忽略解析失败
  }
  return null;
}

export function createAnnouncementCommand(): Command {
  const announcementGroup = new Command("announcement").description(
    "获取游戏公告信息",
  );

  announcementGroup
    .command("list")
    .description("获取公告列表")
    .option("-n, --limit <limit>", "返回数量", "10")
    .option("-o, --offset <offset>", "偏移量", "0")
    .option("--game-id <gameId>", "游戏 ID (3=终末地)", "3")
    .option("--cate-id <cateId>", "公告分类 ID (12=官方)")
    .option("--view-kind <viewKind>", "类型 (1=视频, 3=图文)")
    .action(
      async (options: {
        limit: string;
        offset: string;
        gameId: string;
        cateId?: string;
        viewKind?: string;
      }) => {
        const limit = asNumber(options.limit, 10);
        const offset = asNumber(options.offset, 0);
        const gameId = asNumber(options.gameId, 3);
        const params: Record<string, string | number> = {
          game_id: gameId,
          limit,
          offset,
        };
        if (options.cateId !== undefined) {
          const cateId = asNumber(options.cateId, Number.NaN);
          if (!Number.isFinite(cateId)) {
            errorExit("--cate-id 必须为整数");
          }
          params["cate_id"] = cateId;
        }
        if (options.viewKind !== undefined) {
          const viewKind = asNumber(options.viewKind, Number.NaN);
          if (!Number.isFinite(viewKind)) {
            errorExit("--view-kind 必须为整数");
          }
          params["view_kind"] = viewKind;
        }

        const result = await client.get("/api/announcements", { params });
        const data = handleResponse(result, "获取公告列表成功");
        if (!data) {
          return;
        }
        const announcements = asRecords(listFromPayload(data));
        if (announcements.length === 0) {
          console.print("[dim]暂无公告[/]");
          return;
        }

        const rows: unknown[][] = [];
        for (const ann of announcements) {
          const cateValue = ann["cate"];
          const cate = asRecord(cateValue);
          const cateName =
            cateValue && typeof cateValue === "object" && !Array.isArray(cateValue)
              ? asString(cate["name"], "-")
              : "-";
          const ts = ann["published_at_ts"] || ann["published_at"];
          let pub = "";
          if (typeof ts === "number" && ts > 0) {
            const date = new Date(ts * 1000);
            pub = Number.isNaN(date.getTime()) ? "" : formatLocalDate(date);
          } else if (ts) {
            pub = String(ts).slice(0, 10);
          }
          const annId = ann["id"] || ann["item_id"] || "-";
          rows.push([
            annId,
            ann["title"] ?? "-",
            cateName,
            pub || "-",
          ]);
        }

        printTable(
          "公告列表",
          [
            { header: "ID", style: "dim" },
            { header: "标题" },
            { header: "分类" },
            { header: "发布日期" },
          ],
          rows,
        );
      },
    );

  announcementGroup
    .command("get")
    .description("获取公告详情（接受列表中的 ID 或 item_id）")
    .argument("<announcement_id>", "公告 ID")
    .action(async (announcementId: string) => {
      const itemId = await resolveItemId(announcementId);
      if (itemId === null) {
        errorExit(
          `未找到公告 ${announcementId}，请使用列表中的 ID 或 item_id`,
        );
      }
      const result = await safeRequest("GET", `/api/announcements/${itemId}`);
      const data = handleResponse(result);
      if (!data) {
        return;
      }
      const record = asRecord(data);
      const cateValue = record["cate"];
      const cate = asRecord(cateValue);
      const cateName =
        cateValue && typeof cateValue === "object" && !Array.isArray(cateValue)
          ? asString(cate["name"], "-")
          : "-";
      const ts = record["published_at_ts"] || record["published_at"];
      let pub = "";
      if (typeof ts === "number" && ts > 0) {
        const date = new Date(ts * 1000);
        pub = Number.isNaN(date.getTime())
          ? ""
          : formatLocalDateTime(date, false);
      } else if (ts) {
        pub = String(ts);
      }
      console.print(
        `[bold cyan]${asString(record["title"], "公告详情")}[/]`,
      );
      console.print(
        `[dim]分类: ${cateName} | 发布时间: ${pub || "-"}[/]`,
      );
      console.print();
      let content: unknown = record["content"] || record["body"];
      if (!content && record["texts"]) {
        content = asRecords(record["texts"])
          .map((text) => asString(text["content"], ""))
          .filter(Boolean)
          .join("\n");
      }
      const contentText = asString(content, "");
      console.print(contentText || "暂无内容");
    });

  return announcementGroup;
}
