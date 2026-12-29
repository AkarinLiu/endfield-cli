/** 游戏数据查询命令. */
import { Command, Option } from "commander";
import { client, HttpStatusError, type RequestOptions } from "../client.js";
import { CliExit } from "../errors.js";
import {
  asRecord,
  asRecords,
  console,
  errorExit,
  handleResponse,
  hasOwn,
  intArg,
  isRecord,
  printTable,
  toInt,
  type JsonRecord,
} from "../utils.js";
import { ensureFrameworkToken } from "./auth.js";

export async function safeRequestGame(
  method: string,
  path: string,
  options?: RequestOptions,
): Promise<JsonRecord> {
  /** 请求真实 API；凭证缺失/过期时自动通过网页授权获取，对权限/参数错误给出友好提示. */
  await ensureFrameworkToken();
  try {
    return await client.request(method, path, options);
  } catch (error) {
    if (!(error instanceof HttpStatusError)) {
      throw error;
    }
    const status = error.response.status;
    if (status === 403) {
      console.print(
        "[yellow]⚠[/] 该接口需要 [bold]Framework Token[/] 游戏数据凭证 (Free 计划不可用)",
      );
      console.print(
        "[dim]   凭证缺失/过期时本命令会自动通过网页授权获取；若仍失败：[/]",
      );
      console.print(
        "[dim]     1. 网页授权: endfield-cli auth framework --authorize[/]",
      );
      console.print(
        "[dim]     2. 森空岛扫码兜底: endfield-cli auth framework --qr[/]",
      );
    } else if (status === 400) {
      console.print("[yellow]⚠[/] 请求参数不完整或无效 (HTTP 400)");
    } else if (status === 429) {
      console.print("[yellow]⚠[/] 请求过于频繁 (HTTP 429)，请稍后再试");
    } else {
      console.print(`[red]✗[/] HTTP ${status}: ${error.message}`);
    }
    throw new CliExit(1);
  }
}

export function fieldValue(value: unknown): unknown {
  /** 森空岛枚举字段形如 {'key': 'rarity_6', 'value': '6'}，提取 value 字段. */
  if (isRecord(value)) {
    return hasOwn(value, "value") ? value["value"] : "-";
  }
  return value !== null && value !== undefined ? value : "-";
}

export function rarityInt(record: JsonRecord): number {
  /** 从记录中提取稀有度数字. */
  return toInt(fieldValue(record["rarity"]), 0);
}

function extractList(data: unknown, keys: string[]): JsonRecord[] {
  if (Array.isArray(data)) {
    return asRecords(data);
  }
  const record = asRecord(data);
  for (const key of keys) {
    if (hasOwn(record, key)) {
      return asRecords(record[key]);
    }
  }
  return [];
}

export function createGameCommand(): Command {
  const gameGroup = new Command("game").description(
    "查询终末地游戏数据 (自动获取游戏凭证)",
  );

  gameGroup
    .command("character")
    .description("搜索干员列表 (森空岛 API)")
    .argument("[name]", "干员名称关键字")
    .addOption(
      new Option("-r, --rarity <rarity>", "按稀有度筛选").argParser(intArg),
    )
    .addOption(
      new Option("-l, --limit <limit>", "返回数量")
        .argParser(intArg)
        .default(20),
    )
    .action(
      async (
        name: string | undefined,
        options: { rarity?: number; limit: number },
      ) => {
        const params: Record<string, string | number> = {
          limit: options.limit,
        };
        if (name) {
          params["keyword"] = name;
        }
        const result = await safeRequestGame(
          "GET",
          "/api/endfield/search/chars",
          { params },
        );
        const data = handleResponse(result);
        if (data) {
          let chars = extractList(data, ["chars", "list"]);
          if (options.rarity) {
            chars = chars.filter(
              (item) => rarityInt(item) === options.rarity,
            );
          }
          const rows = chars.map((item) => [
            item["char_id"] || item["id"],
            item["name"],
            "★".repeat(Math.max(0, rarityInt(item))),
            fieldValue(item["profession"]),
          ]);
          printTable(
            "角色列表",
            [
              { header: "ID" },
              { header: "名称" },
              { header: "稀有度" },
              { header: "职业" },
            ],
            rows,
          );
        }
      },
    );

  gameGroup
    .command("weapon")
    .description("搜索武器列表 (森空岛 API)")
    .argument("[name]", "武器名称关键字")
    .addOption(
      new Option("-r, --rarity <rarity>", "按稀有度筛选").argParser(intArg),
    )
    .addOption(
      new Option("-l, --limit <limit>", "返回数量")
        .argParser(intArg)
        .default(20),
    )
    .action(
      async (
        name: string | undefined,
        options: { rarity?: number; limit: number },
      ) => {
        const params: Record<string, string | number> = {
          limit: options.limit,
        };
        if (name) {
          params["keyword"] = name;
        }
        const result = await safeRequestGame(
          "GET",
          "/api/endfield/search/weapons",
          { params },
        );
        const data = handleResponse(result);
        if (data) {
          let weapons = extractList(data, ["weapons", "list"]);
          if (options.rarity) {
            weapons = weapons.filter(
              (item) => rarityInt(item) === options.rarity,
            );
          }
          const rows = weapons.map((item) => [
            item["weapon_id"] || item["id"],
            item["name"],
            "★".repeat(Math.max(0, rarityInt(item))),
            fieldValue(item["type"]),
          ]);
          printTable(
            "武器列表",
            [
              { header: "ID" },
              { header: "名称" },
              { header: "稀有度" },
              { header: "类型" },
            ],
            rows,
          );
        }
      },
    );

  gameGroup
    .command("search")
    .description("搜索游戏内容 (森空岛 API，自动获取游戏凭证)")
    .argument("<keyword>", "搜索关键词")
    .addOption(
      new Option("-t, --type <searchType>", "搜索类型")
        .choices(["chars", "weapons", "tactical-items", "equipments", "all"])
        .default("chars"),
    )
    .addOption(
      new Option("-l, --limit <limit>", "返回数量")
        .argParser(intArg)
        .default(10),
    )
    .action(
      async (
        keyword: string,
        options: { type: string; limit: number },
      ) => {
        const mapping: Record<string, string> = {
          chars: "/api/endfield/search/chars",
          weapons: "/api/endfield/search/weapons",
          "tactical-items": "/api/endfield/search/tactical-items",
          equipments: "/api/endfield/search/equipments",
        };
        if (options.type === "all") {
          for (const [label, path] of Object.entries(mapping)) {
            const result = await safeRequestGame("GET", path, {
              params: { keyword, limit: options.limit },
            });
            const data = handleResponse(result);
            if (!data) {
              continue;
            }
            const items = extractList(data, [label, "list"]);
            if (items.length > 0) {
              const rows = items.map((item) => [
                item["id"],
                item["name"],
                fieldValue(item["rarity"]),
              ]);
              printTable(
                `${label}: ${keyword}`,
                [
                  { header: "ID" },
                  { header: "名称" },
                  { header: "稀有度" },
                ],
                rows,
              );
            }
          }
          return;
        }
        const path = mapping[options.type];
        if (!path) {
          errorExit(`无效的搜索类型: ${options.type}`);
        }
        const result = await safeRequestGame("GET", path, {
          params: { keyword, limit: options.limit },
        });
        const data = handleResponse(result);
        if (data) {
          const items = extractList(data, ["list", options.type]);
          if (items.length === 0) {
            console.print("[dim]未找到结果[/]");
            return;
          }
          const rows = items.map((item) => [
            item["id"],
            item["name"],
            fieldValue(item["rarity"]),
          ]);
          printTable(
            `搜索结果: ${keyword}`,
            [
              { header: "ID" },
              { header: "名称" },
              { header: "稀有度" },
            ],
            rows,
          );
        }
      },
    );

  return gameGroup;
}
