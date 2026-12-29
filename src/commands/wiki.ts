/** Wiki 百科命令. */
import { Command, Option } from "commander";
import { client, HttpStatusError } from "../client.js";
import { CliExit } from "../errors.js";
import {
  asRecord,
  asRecords,
  asString,
  asStrings,
  console,
  getCloseMatches,
  handleResponse,
  intArg,
  isRecord,
  printKeyValue,
  printTable,
  toInt,
  type JsonRecord,
} from "../utils.js";

async function fetchAll(path: string, key: string): Promise<JsonRecord[]> {
  /** 分页拉取全部列表数据，用于名称提示. */
  const items: JsonRecord[] = [];
  let page = 1;
  for (;;) {
    let result: JsonRecord;
    try {
      result = await client.get(path, {
        params: { page, page_size: 100 },
      });
    } catch (error) {
      if (error instanceof HttpStatusError) {
        break;
      }
      throw error;
    }
    const data = handleResponse(result);
    if (!data) {
      break;
    }
    const batch = Array.isArray(data)
      ? asRecords(data)
      : asRecords(asRecord(data)[key]);
    if (batch.length === 0) {
      break;
    }
    items.push(...batch);
    const total = isRecord(data) ? toInt(data["total"], 0) : 0;
    if (total && items.length >= total) {
      break;
    }
    if (!isRecord(data) || !("total" in data)) {
      break;
    }
    page++;
  }
  return items;
}

async function suggestNames(
  path: string,
  key: string,
  name: string,
  label: string,
): Promise<void> {
  /** 404 时拉取列表，提示相近或可选名称. */
  const items = await fetchAll(path, key);
  if (items.length === 0) {
    return;
  }
  const candidates = items
    .map((item) => asString(item["name"], ""))
    .filter((value) => Boolean(value));
  if (candidates.length === 0) {
    return;
  }
  const matches = getCloseMatches(name, candidates, 5, 0.35);
  if (matches.length > 0) {
    console.print(
      `[yellow]未找到${label}「${name}」，你是否想查:[/] [bold cyan]${matches.join("、")}[/]`,
    );
  } else {
    const shown = candidates.slice(0, 30);
    const suffix =
      candidates.length > shown.length
        ? ` 等共 ${candidates.length} 个`
        : "";
    console.print(
      `[yellow]未找到${label}「${name}」，可用名称:[/] ${shown.join("、")}${suffix}`,
    );
    console.print(
      "[dim]   提示: 中文名称请核对准确汉字（同音字容易混淆）[/]",
    );
  }
}

function stars(rarity: unknown): string {
  /** 将稀有度字符串/数字转换为星标显示. */
  if (rarity === null || rarity === undefined) {
    return "-";
  }
  if (typeof rarity === "string") {
    // "6星" / "金色" / "6"
    if (rarity.includes("星")) {
      const trimmed = rarity.replaceAll("星", "").trim();
      if (/^[+-]?\d+$/.test(trimmed)) {
        const count = Number.parseInt(trimmed, 10);
        return "★".repeat(Math.max(0, count));
      }
      return rarity;
    }
    return rarity;
  }
  return "★".repeat(Math.max(0, toInt(rarity, 0)));
}

export function createWikiCommand(): Command {
  const wikiGroup = new Command("wiki").description("查询终末地 Wiki 百科数据");

  wikiGroup
    .command("operator")
    .description("查询干员信息 (B站 Wiki)")
    .argument("[name]", "干员名称")
    .addOption(
      new Option("-r, --rarity <rarity>", "按稀有度筛选").argParser(intArg),
    )
    .option("-c, --class <class>", "按职业筛选")
    .addOption(
      new Option("-l, --limit <limit>", "返回数量")
        .argParser(intArg)
        .default(20),
    )
    .action(
      async (
        name: string | undefined,
        options: { rarity?: number; class?: string; limit: number },
      ) => {
        if (name) {
          let result: JsonRecord;
          try {
            result = await client.get(
              `/api/bili-wiki/operators/${encodeURIComponent(name)}`,
            );
          } catch (error) {
            if (error instanceof HttpStatusError && error.response.status === 404) {
              await suggestNames(
                "/api/bili-wiki/operators",
                "operators",
                name,
                "干员",
              );
              throw new CliExit(1);
            }
            throw error;
          }
          const data = handleResponse(result);
          if (data) {
            const record = asRecord(data);
            printKeyValue(
              [
                ["名称", record["name"] ?? "-"],
                ["稀有度", stars(record["rarity"])],
                ["职业", record["profession"] ?? "-"],
                ["元素", record["element"] ?? "-"],
                ["阵营", record["faction"] ?? "-"],
                ["种族", record["race"] ?? "-"],
                ["武器类型", record["weapon_type"] ?? "-"],
                ["主属性", record["main_ability"] ?? "-"],
                ["标签", asStrings(record["tags"]).join(", ")],
              ],
              `干员: ${asString(record["name"], "") || name}`,
            );
            const desc = record["description"];
            if (desc) {
              console.print(`\n[dim]${String(desc)}[/]`);
            }
          }
        } else {
          const result = await client.get("/api/bili-wiki/operators");
          const data = handleResponse(result);
          if (data) {
            let ops = Array.isArray(data)
              ? asRecords(data)
              : asRecords(asRecord(data)["operators"]);
            if (options.rarity !== undefined) {
              const rarity = String(options.rarity);
              ops = ops.filter((op) =>
                asString(op["rarity"], "").includes(rarity),
              );
            }
            if (options.class) {
              const profession = options.class;
              ops = ops.filter((op) =>
                asString(op["profession"], "").includes(profession),
              );
            }
            ops = ops.slice(0, options.limit);
            const rows = ops.map((op) => [
              op["name"],
              stars(op["rarity"]),
              op["profession"] ?? "-",
              op["element"] ?? "-",
              op["faction"] ?? "-",
            ]);
            printTable(
              "干员列表",
              [
                { header: "名称" },
                { header: "稀有度" },
                { header: "职业" },
                { header: "元素" },
                { header: "阵营" },
              ],
              rows,
            );
          }
        }
      },
    );

  wikiGroup
    .command("weapon")
    .description("查询武器百科 (B站 Wiki)")
    .argument("[name]", "武器名称")
    .addOption(
      new Option("-r, --rarity <rarity>", "按稀有度筛选").argParser(intArg),
    )
    .option("-t, --type <weaponType>", "按武器类型筛选")
    .addOption(
      new Option("-l, --limit <limit>", "返回数量")
        .argParser(intArg)
        .default(20),
    )
    .action(
      async (
        name: string | undefined,
        options: { rarity?: number; type?: string; limit: number },
      ) => {
        if (name) {
          let result: JsonRecord;
          try {
            result = await client.get(
              `/api/bili-wiki/weapons/${encodeURIComponent(name)}`,
            );
          } catch (error) {
            if (error instanceof HttpStatusError && error.response.status === 404) {
              await suggestNames(
                "/api/bili-wiki/weapons",
                "weapons",
                name,
                "武器",
              );
              throw new CliExit(1);
            }
            throw error;
          }
          const data = handleResponse(result);
          if (data) {
            const record = asRecord(data);
            printKeyValue(
              [
                ["名称", record["name"] ?? "-"],
                ["稀有度", stars(record["rarity"])],
                ["类型", record["weapon_type"] ?? "-"],
                ["主效果", record["main_effect"] ?? "-"],
                ["副效果", record["second_effect"] ?? "-"],
                ["特殊技能", record["special_skill"] ?? "-"],
              ],
              `武器: ${asString(record["name"], "") || name}`,
            );
            const desc = record["description"];
            if (desc) {
              console.print(`\n[dim]${String(desc)}[/]`);
            }
          }
        } else {
          const result = await client.get("/api/bili-wiki/weapons");
          const data = handleResponse(result);
          if (data) {
            let weapons = Array.isArray(data)
              ? asRecords(data)
              : asRecords(asRecord(data)["weapons"]);
            if (options.rarity !== undefined) {
              const rarity = String(options.rarity);
              weapons = weapons.filter((weapon) =>
                asString(weapon["rarity"], "").includes(rarity),
              );
            }
            if (options.type) {
              const weaponType = options.type;
              weapons = weapons.filter((weapon) =>
                asString(weapon["weapon_type"], "").includes(weaponType),
              );
            }
            weapons = weapons.slice(0, options.limit);
            const rows = weapons.map((weapon) => [
              weapon["name"],
              stars(weapon["rarity"]),
              weapon["weapon_type"] ?? "-",
            ]);
            printTable(
              "武器列表",
              [{ header: "名称" }, { header: "稀有度" }, { header: "类型" }],
              rows,
            );
          }
        }
      },
    );

  wikiGroup
    .command("item")
    .description("查询物品百科 (B站 Wiki)")
    .argument("[name]", "物品名称")
    .option("-c, --category <category>", "物品分类")
    .addOption(
      new Option("-l, --limit <limit>", "返回数量")
        .argParser(intArg)
        .default(20),
    )
    .action(
      async (
        name: string | undefined,
        options: { category?: string; limit: number },
      ) => {
        if (name) {
          // 无按名称的详情端点，使用全文搜索
          const result = await client.get("/api/bili-wiki/search", {
            params: { q: name },
          });
          const data = handleResponse(result);
          let item: JsonRecord | null = null;
          if (data) {
            const items = asRecords(asRecord(data)["items"]);
            item =
              items.find((entry) => entry["name"] === name) ??
              items[0] ??
              null;
          }
          if (item) {
            printKeyValue(
              [
                ["名称", item["name"] ?? "-"],
                ["分类", item["type"] ?? "-"],
                ["稀有度", item["rarity"] ?? "-"],
                ["来源", item["source"] ?? "-"],
                ["描述", item["description"] ?? "-"],
              ],
              `物品: ${asString(item["name"], "") || name}`,
            );
          } else {
            console.print("[dim]未找到物品[/]");
          }
        } else {
          const result = await client.get("/api/bili-wiki/items");
          const data = handleResponse(result);
          if (data) {
            let items = Array.isArray(data)
              ? asRecords(data)
              : asRecords(asRecord(data)["items"]);
            if (options.category) {
              const category = options.category;
              items = items.filter((item) =>
                asString(item["type"], "").includes(category),
              );
            }
            items = items.slice(0, options.limit);
            const rows = items.map((item) => [
              item["name"],
              item["type"] ?? "-",
              item["rarity"] ?? "-",
            ]);
            printTable(
              "物品列表",
              [
                { header: "名称" },
                { header: "分类" },
                { header: "稀有度" },
              ],
              rows,
            );
          }
        }
      },
    );

  wikiGroup
    .command("event")
    .description("查询活动百科 (B站 Wiki)")
    .option("--ongoing", "仅显示进行中的活动")
    .addOption(
      new Option("-l, --limit <limit>", "返回数量")
        .argParser(intArg)
        .default(10),
    )
    .action(async (options: { ongoing?: boolean; limit: number }) => {
      const result = await client.get("/api/bili-wiki/activities");
      const data = handleResponse(result);
      if (data) {
        let events = Array.isArray(data)
          ? asRecords(data)
          : asRecords(asRecord(data)["activities"]);
        if (options.ongoing) {
          events = events.filter((event) => Boolean(event["is_active"]));
        }
        events = events.slice(0, options.limit);
        const rows = events.map((event) => [
          event["name"] ?? "-",
          String(event["start_time"] ?? "-").slice(0, 10),
          String(event["end_time"] ?? "-").slice(0, 10),
          event["is_active"] ? "进行中" : "已结束",
        ]);
        printTable(
          "活动列表",
          [
            { header: "名称" },
            { header: "开始" },
            { header: "结束" },
            { header: "状态" },
          ],
          rows,
        );
      }
    });

  return wikiGroup;
}
