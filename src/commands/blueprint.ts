/** 蓝图库社区命令. */
import { Command, Option } from "commander";
import { promptText } from "../prompt.js";
import {
  asRecord,
  asRecords,
  asString,
  console,
  handleResponse,
  intArg,
  printKeyValue,
  printTable,
  safeRequest,
  type JsonRecord,
} from "../utils.js";

export function createBlueprintCommand(): Command {
  const blueprintGroup = new Command("blueprint").description("蓝图库社区功能");

  blueprintGroup
    .command("search")
    .description("搜索蓝图")
    .argument("[keyword]", "搜索关键词")
    .addOption(
      new Option("-t, --tag <tag>", "按标签筛选（可多次指定）")
        .argParser((value: string, previous: string[] = []) => [
          ...previous,
          value,
        ])
        .default([]),
    )
    .option("-a, --author <author>", "按作者筛选")
    .addOption(
      new Option("-s, --sort <sort>", "排序方式")
        .choices(["latest", "popular", "rating"])
        .default("latest"),
    )
    .addOption(
      new Option("-l, --limit <limit>", "返回数量")
        .argParser(intArg)
        .default(20),
    )
    .action(
      async (
        keyword: string | undefined,
        options: {
          tag: string[];
          author?: string;
          sort: string;
          limit: number;
        },
      ) => {
        const params: Record<string, string | number> = {
          sort: options.sort,
          limit: options.limit,
        };
        if (keyword) {
          params["keyword"] = keyword;
        }
        if (options.tag.length > 0) {
          params["tags"] = options.tag.join(",");
        }
        if (options.author) {
          params["author"] = options.author;
        }

        const result = await safeRequest("GET", "/api/blueprints", { params });
        const data = handleResponse(result);
        if (data) {
          const blueprints = Array.isArray(data)
            ? asRecords(data)
            : asRecords(asRecord(data)["blueprints"]);
          if (blueprints.length === 0) {
            console.print("[dim]未找到蓝图[/]");
            return;
          }
          const rows = blueprints.map((bp) => [
            bp["id"] ?? "-",
            bp["title"] ?? "-",
            bp["creator_nickname"] ?? bp["author"] ?? "-",
            bp["like_count"] ?? bp["likes"] ?? 0,
            bp["comment_count"] ?? bp["comments"] ?? 0,
            String(bp["code"] ?? "-").slice(0, 20),
          ]);
          printTable(
            "蓝图搜索结果",
            [
              { header: "ID" },
              { header: "标题" },
              { header: "作者" },
              { header: "赞" },
              { header: "评论" },
              { header: "蓝图码" },
            ],
            rows,
          );
        }
      },
    );

  blueprintGroup
    .command("get")
    .description("获取蓝图详情")
    .argument("<blueprint_id>", "蓝图 ID")
    .action(async (blueprintId: string) => {
      const result = await safeRequest(
        "GET",
        `/api/blueprints/${encodeURIComponent(blueprintId)}`,
      );
      const data = handleResponse(result);
      if (data) {
        const record = asRecord(data);
        printKeyValue(
          [
            ["标题", record["title"] ?? "-"],
            ["作者", record["creator_nickname"] ?? "-"],
            ["点赞数", record["like_count"] ?? record["likes"] ?? 0],
            ["评论数", record["comment_count"] ?? record["comments"] ?? 0],
            ["蓝图码", record["code"] ?? "-"],
            ["基地区域", record["base_region"] ?? "-"],
            ["服务器区域", record["server_region"] ?? "-"],
            ["创建时间", record["created_at"] ?? "-"],
          ],
          `蓝图: ${asString(record["title"], "") || blueprintId}`,
        );
        const desc = record["description"];
        if (desc) {
          console.print(`\n[dim]${String(desc)}[/]`);
        }
      }
    });

  blueprintGroup
    .command("like")
    .description("点赞蓝图 (再次调用可取消点赞)")
    .argument("<blueprint_id>", "蓝图 ID")
    .action(async (blueprintId: string) => {
      const result = await safeRequest(
        "POST",
        `/api/blueprints/${encodeURIComponent(blueprintId)}/like`,
      );
      handleResponse(result, "点赞成功");
    });

  blueprintGroup
    .command("unlike")
    .description("取消点赞蓝图 (接口为切换操作)")
    .argument("<blueprint_id>", "蓝图 ID")
    .action(async (blueprintId: string) => {
      const result = await safeRequest(
        "POST",
        `/api/blueprints/${encodeURIComponent(blueprintId)}/like`,
      );
      handleResponse(result, "取消点赞成功");
    });

  blueprintGroup
    .command("favorite")
    .description("收藏蓝图 (收藏到默认收藏夹)")
    .argument("<blueprint_id>", "蓝图 ID")
    .action(async (blueprintId: string) => {
      const result = await safeRequest(
        "POST",
        `/api/blueprints/${encodeURIComponent(blueprintId)}/favorite`,
      );
      handleResponse(result, "收藏成功");
    });

  blueprintGroup
    .command("unfavorite")
    .description("取消收藏蓝图 (需指定收藏夹 ID)")
    .argument("<blueprint_id>", "蓝图 ID")
    .requiredOption("-c, --collection-id <collectionId>", "收藏夹 ID (必填)")
    .action(
      async (blueprintId: string, options: { collectionId: string }) => {
        const result = await safeRequest(
          "DELETE",
          `/api/blueprints/${encodeURIComponent(blueprintId)}/favorite`,
          { params: { collection_id: options.collectionId } },
        );
        handleResponse(result, "取消收藏成功");
      },
    );

  blueprintGroup
    .command("comment")
    .description("评论蓝图 (需要人机验证 Token)")
    .argument("<blueprint_id>", "蓝图 ID")
    .option("-c, --content <content>", "评论内容")
    .option("--cap-token <capToken>", "人机验证 Token (通过 API 平台验证码流程获取)")
    .action(
      async (
        blueprintId: string,
        options: { content?: string; capToken?: string },
      ) => {
        const content = options.content ?? (await promptText("评论内容: "));
        const payload: JsonRecord = { content };
        if (options.capToken) {
          payload["cap_token"] = options.capToken;
        }
        const result = await safeRequest(
          "POST",
          `/api/blueprints/${encodeURIComponent(blueprintId)}/comments`,
          { json: payload },
        );
        handleResponse(result, "评论成功");
      },
    );

  blueprintGroup
    .command("publish")
    .description("发布蓝图")
    .option("-t, --title <title>", "蓝图标题")
    .option("-d, --description <description>", "蓝图描述")
    .option("-c, --code <blueprintCode>", "蓝图码")
    .option("--base-region <baseRegion>", "基地区域")
    .option("--server-region <serverRegion>", "服务器区域")
    .action(
      async (options: {
        title?: string;
        description?: string;
        code?: string;
        baseRegion?: string;
        serverRegion?: string;
      }) => {
        const title = options.title ?? (await promptText("蓝图标题: "));
        const description =
          options.description ?? (await promptText("蓝图描述: "));
        const blueprintCode =
          options.code ?? (await promptText("蓝图码: "));
        const payload: JsonRecord = {
          title,
          description,
          blueprint_code: blueprintCode,
        };
        if (options.baseRegion) {
          payload["base_region"] = options.baseRegion;
        }
        if (options.serverRegion) {
          payload["server_region"] = options.serverRegion;
        }

        const result = await safeRequest("POST", "/api/blueprints", {
          json: payload,
        });
        handleResponse(result, "蓝图发布成功");
      },
    );

  return blueprintGroup;
}
