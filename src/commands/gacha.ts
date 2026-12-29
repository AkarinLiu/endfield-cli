/** 抽卡统计命令.
 *
 * - sync:     同步/监控个人抽卡记录
 * - stats:    个人抽卡统计总览（含水位）
 * - records:  详细抽卡记录（分页/过滤/导出）
 * - analysis: 深度分析（出货间隔、卡池水位、欧非评级）
 * - global:   全服抽卡统计
 * - pool:     可模拟卡池列表
 * - simulate: 模拟抽卡
 */
import { Command, Option } from "commander";
import fs from "node:fs";
import { client } from "../client.js";
import { CliExit } from "../errors.js";
import {
  asNumber,
  asRecord,
  asRecords,
  asString,
  asStrings,
  console,
  errorExit,
  formatLocalDateTime,
  handleResponse,
  hasOwn,
  intRangeArg,
  isRecord,
  printKeyValue,
  printTable,
  safeRequest,
  sleep,
  toInt,
  type JsonRecord,
} from "../utils.js";
import { ensureFrameworkToken } from "./auth.js";

// ============ 常量 ============

const POOL_NAMES: Record<string, string> = {
  limited_char: "限定角色",
  standard_char: "常驻角色",
  weapon: "武器",
  beginner_char: "新手",
  joint_char: "联合角色",
};

// 短名 → 卡池类型 key
const POOL_ALIASES: Record<string, string> = {
  limited: "limited_char",
  standard: "standard_char",
  weapon: "weapon",
  beginner: "beginner_char",
  joint: "joint_char",
};

const POOL_FILTERS = Object.keys(POOL_NAMES);

const STAR_STYLE: Record<number, string> = {
  6: "yellow",
  5: "magenta",
  4: "cyan",
  3: "blue",
  2: "dim",
  1: "dim",
};
const STAR_LABEL: Record<number, string> = {
  6: "6★",
  5: "5★",
  4: "4★",
  3: "3★",
  2: "2★",
  1: "1★",
};

const RECORDS_PAGE_SIZE = 500;

// ============ 公共辅助函数 ============

async function requireFramework(): Promise<void> {
  /** 确保存在有效的 Framework Token；缺失/过期时自动通过协议终端授权获取. */
  await ensureFrameworkToken();
}

function fmtTs(ts: unknown, withSeconds = false): string {
  /** 时间戳 → 本地时间字符串，兼容毫秒时间戳与 ISO 时间. */
  if (ts === null || ts === undefined) {
    return "-";
  }
  const s = String(ts);
  // ISO 时间
  if (s.includes("T")) {
    const date = new Date(s);
    if (!Number.isNaN(date.getTime())) {
      return formatLocalDateTime(date, withSeconds);
    }
  }
  // 毫秒时间戳
  const trimmed = s.trim();
  if (/^[+-]?\d+$/.test(trimmed)) {
    const parsed = Number.parseInt(trimmed, 10);
    if (Number.isFinite(parsed)) {
      let ms = parsed;
      if (ms > 1_000_000_000_000) {
        ms = Math.floor(ms / 1000);
      }
      const date = new Date(ms * 1000);
      if (!Number.isNaN(date.getTime())) {
        return formatLocalDateTime(date, withSeconds);
      }
    }
  }
  return s;
}

function poolLabel(key: string): string {
  /** 卡池类型 key → 中文名. */
  return hasOwn(POOL_NAMES, key) ? (POOL_NAMES[key] ?? key) : key;
}

function poolCategory(poolId: string): string {
  /** 根据 pool_id 推断卡池类型 key（记录接口不返回 pool_type）. */
  const pid = poolId || "";
  if (pid.startsWith("special_")) {
    return "limited_char";
  }
  if (pid.startsWith("weponbox_") || pid.startsWith("weaponbox_")) {
    return "weapon";
  }
  if (pid === "standard") {
    return "standard_char";
  }
  if (pid === "beginner") {
    return "beginner_char";
  }
  return pid;
}

function matchPool(record: JsonRecord, poolFilter: string | null): boolean {
  /** 记录是否匹配卡池过滤条件（类型短名/类型 key 或卡池名称关键字）. */
  const filter = (poolFilter ?? "").trim().toLowerCase();
  if (!filter) {
    return true;
  }
  const canonical = hasOwn(POOL_ALIASES, filter)
    ? (POOL_ALIASES[filter] ?? filter)
    : filter;
  if (POOL_FILTERS.includes(canonical)) {
    return poolCategory(asString(record["pool_id"], "")) === canonical;
  }
  return asString(record["pool_name"], "")
    .toLowerCase()
    .includes(filter);
}

function recSortKey(record: JsonRecord): [number, number] {
  /** 记录排序键：时间升序 → 序号升序. */
  const time = toInt(record["gacha_ts"], 0);
  const seq = toInt(record["seq_id"], 0);
  return [time, seq];
}

function recordsAsc(records: JsonRecord[]): JsonRecord[] {
  /** 按时间升序（旧 → 新）排序. */
  return [...records].sort((a, b) => {
    const [timeA, seqA] = recSortKey(a);
    const [timeB, seqB] = recSortKey(b);
    if (timeA !== timeB) {
      return timeA - timeB;
    }
    return seqA - seqB;
  });
}

async function fetchRecordsPage(
  page = 1,
  limit = RECORDS_PAGE_SIZE,
): Promise<JsonRecord> {
  /** 拉取一页抽卡记录. */
  const data = handleResponse(
    await safeRequest("GET", "/api/endfield/gacha/records", {
      params: { page, limit },
    }),
  );
  return asRecord(data);
}

async function fetchAllRecords(
  poolFilter: string | null = null,
): Promise<JsonRecord[]> {
  /** 分页拉取全部抽卡记录，返回时间升序列表.
   *
   * 注意：API 的 pool_type 参数当前不生效，卡池过滤在本地完成。
   */
  const first = await fetchRecordsPage(1, RECORDS_PAGE_SIZE);
  const rawPages = toInt(first["pages"], 1);
  const pages = rawPages || 1;
  let records = asRecords(first["records"]);
  for (let page = 2; page <= pages; page++) {
    const data = await fetchRecordsPage(page, RECORDS_PAGE_SIZE);
    records = records.concat(asRecords(data["records"]));
  }
  if (poolFilter) {
    const filter = poolFilter;
    records = records.filter((record) => matchPool(record, filter));
  }
  return recordsAsc(records);
}

function starDistribution(records: JsonRecord[]): Map<number, number> {
  /** 稀有度分布 {star: count}. */
  const dist = new Map<number, number>();
  for (const record of records) {
    const star = toInt(record["rarity"], 0);
    dist.set(star, (dist.get(star) ?? 0) + 1);
  }
  return dist;
}

function starText(star: number): string {
  /** 带颜色的星级文本. */
  const style = STAR_STYLE[star] ?? "white";
  const text = STAR_LABEL[star] ?? `${star}★`;
  return `[${style}]${text}[/]`;
}

interface PityEntry {
  pull_no: number;
  rec: JsonRecord;
  gap: number;
}

interface PityResult {
  history: PityEntry[];
  current: number;
}

function pityAnalysis(records: JsonRecord[], rarity = 6): PityResult {
  /** 分析出货间隔.
   *
   * 传入时间升序记录，返回 (出货历史, 当前水位)。
   */
  const history: PityEntry[] = [];
  let since = 0;
  let pullNo = 0;
  for (const record of records) {
    pullNo += 1;
    since += 1;
    if (toInt(record["rarity"], 0) >= rarity) {
      history.push({ pull_no: pullNo, rec: record, gap: since });
      since = 0;
    }
  }
  return { history, current: since };
}

async function syncStatus(): Promise<JsonRecord> {
  /** 查询抽卡同步状态. */
  const data = handleResponse(
    await safeRequest("GET", "/api/endfield/gacha/sync/status"),
  );
  return asRecord(data);
}

function printSyncStatus(status: JsonRecord): void {
  /** 打印同步状态详情. */
  const stageMap: Record<string, string> = {
    pending: "排队中",
    running: "同步中",
    completed: "已完成",
    failed: "失败",
    error: "失败",
    cancelled: "已取消",
  };
  const rawStatus = status["status"];
  const label =
    typeof rawStatus === "string" && hasOwn(stageMap, rawStatus)
      ? (stageMap[rawStatus] ?? rawStatus)
      : rawStatus !== null && rawStatus !== undefined
        ? String(rawStatus)
        : "-";
  const items: Array<[string, unknown]> = [
    ["状态", label],
    ["进度", `${String(status["progress"] ?? "-")}%`],
    ["已发现记录", status["records_found"] ?? "-"],
    ["新增记录", status["new_records"] ?? "-"],
    [
      "卡池进度",
      `${String(status["completed_pools"] ?? "-")}/${String(status["total_pools"] ?? "-")}`,
    ],
    ["角色 ID", status["role_id"] ?? "-"],
    ["服务器", status["server_id"] ?? "-"],
    ["开始时间", fmtTs(status["started_at"], true)],
    ["更新时间", fmtTs(status["updated_at"], true)],
    ["耗时", `${asNumber(status["elapsed_seconds"], 0).toFixed(1)}s`],
  ];
  if (status["message"]) {
    items.push(["消息", status["message"]]);
  }
  if (status["error"]) {
    items.push(["错误", `[red]${String(status["error"])}[/]`]);
  }
  printKeyValue(items, "抽卡同步状态");
}

async function sleepChecking(
  ms: number,
  interrupted: () => boolean,
): Promise<void> {
  const end = Date.now() + ms;
  while (Date.now() < end && !interrupted()) {
    await sleep(Math.min(100, end - Date.now()));
  }
}

async function watchSync(timeout: number): Promise<void> {
  /** 轮询同步状态直至完成. */
  const deadline = Date.now() / 1000 + timeout;
  const doneStates = new Set(["completed", "failed", "error", "cancelled"]);
  let lastProgress = -1;
  console.print("[dim]等待同步完成 (Ctrl+C 退出)...[/]");
  let interrupted = false;
  const onSigint = (): void => {
    interrupted = true;
  };
  process.once("SIGINT", onSigint);
  try {
    while (Date.now() / 1000 < deadline && !interrupted) {
      const status = await syncStatus();
      if (interrupted) {
        break;
      }
      const progress = toInt(status["progress"], 0) || 0;
      if (progress !== lastProgress) {
        console.print(
          `[dim]  进度 ${progress}%[/] ${asString(status["message"], "")}`,
        );
        lastProgress = progress;
      }
      if (doneStates.has(asString(status["status"], ""))) {
        console.print();
        printSyncStatus(status);
        return;
      }
      await sleepChecking(3000, () => interrupted);
    }
    if (interrupted) {
      console.print(
        "\n[dim]已停止等待，同步仍在后台进行: endfield gacha sync --status[/]",
      );
      return;
    }
    console.print(
      "[yellow]⚠[/] 等待超时，可用 [cyan]endfield gacha sync --status[/] 查看最新状态",
    );
  } finally {
    process.off("SIGINT", onSigint);
  }
}

function printPoolPityTable(records: JsonRecord[]): void {
  /** 各卡池水位明细表. */
  const rows: unknown[][] = [];
  for (const key of POOL_FILTERS) {
    const poolRecords = records.filter(
      (record) => poolCategory(asString(record["pool_id"], "")) === key,
    );
    if (poolRecords.length === 0) {
      continue;
    }
    const pt = poolRecords.length;
    const p6 = poolRecords.filter(
      (record) => toInt(record["rarity"], 0) === 6,
    ).length;
    const p5 = poolRecords.filter(
      (record) => toInt(record["rarity"], 0) === 5,
    ).length;
    const { history, current } = pityAnalysis(poolRecords, 6);
    const gaps = history.map((entry) => entry.gap);
    const worst = gaps.length > 0 ? Math.max(...gaps) : "-";
    const rate = pt > 0 ? `${((p6 / pt) * 100).toFixed(2)}%` : "-";
    rows.push([poolLabel(key), pt, p6, p5, rate, current, worst]);
  }
  if (rows.length > 0) {
    printTable(
      "各卡池水位",
      [
        { header: "卡池" },
        { header: "抽数" },
        { header: "6星" },
        { header: "5星" },
        { header: "6星率" },
        { header: "当前水位" },
        { header: "最长间隔" },
      ],
      rows,
    );
  }
}

function luckLabel(ratio: number): string {
  /** 根据 平均6星抽数 / 全服平均 比值给出欧非评价. */
  if (ratio <= 0.6) {
    return "欧皇";
  }
  if (ratio <= 0.85) {
    return "偏欧";
  }
  if (ratio <= 1.15) {
    return "普通";
  }
  if (ratio <= 1.4) {
    return "偏非";
  }
  return "非酋";
}

function csvCell(value: unknown): string {
  if (value === null || value === undefined) {
    return "";
  }
  let text: string;
  if (typeof value === "boolean") {
    text = value ? "True" : "False";
  } else {
    text = String(value);
  }
  if (/[",\r\n]/.test(text)) {
    return `"${text.replaceAll('"', '""')}"`;
  }
  return text;
}

function exportRecords(
  records: JsonRecord[],
  fmt: string,
  output: string | undefined,
): void {
  /** 导出抽卡记录 (json/csv). */
  let text: string;
  if (fmt === "json") {
    text = JSON.stringify({ count: records.length, records }, null, 2);
  } else {
    const lines: string[] = [];
    lines.push(
      [
        "seq_id",
        "gacha_time",
        "char_id",
        "char_name",
        "rarity",
        "pool_id",
        "pool_name",
        "is_new",
        "is_free",
      ].join(","),
    );
    for (const record of records) {
      lines.push(
        [
          csvCell(record["seq_id"] ?? ""),
          csvCell(fmtTs(record["gacha_ts"], true)),
          csvCell(record["char_id"] ?? ""),
          csvCell(record["char_name"] ?? ""),
          csvCell(record["rarity"] ?? ""),
          csvCell(record["pool_id"] ?? ""),
          csvCell(record["pool_name"] ?? ""),
          csvCell(record["is_new"] ?? ""),
          csvCell(record["is_free"] ?? ""),
        ].join(","),
      );
    }
    text = `${lines.join("\r\n")}\r\n`;
  }
  if (output) {
    fs.writeFileSync(output, text, "utf8");
    console.print(
      `[green]✓[/] 已导出 ${records.length} 条记录到 [cyan]${output}[/]`,
    );
  } else {
    const trimmed = text.endsWith("\r\n")
      ? text.slice(0, -2)
      : text.endsWith("\n")
        ? text.slice(0, -1)
        : text;
    process.stdout.write(`${trimmed}\n`);
  }
}

function printRecordsTable(records: JsonRecord[], summary: boolean): void {
  /** 打印详细抽卡记录表. */
  const rows = records.map((record) => {
    const status: string[] = [];
    if (record["is_new"]) {
      status.push("新");
    }
    if (record["is_free"]) {
      status.push("免费");
    }
    return [
      fmtTs(record["gacha_ts"], true),
      record["char_name"] ?? "-",
      starText(toInt(record["rarity"], 0)),
      `${poolLabel(poolCategory(asString(record["pool_id"], "")))}·${asString(record["pool_name"], "-")}`,
      status.join("·") || "-",
      record["seq_id"] ?? "-",
    ];
  });
  printTable(
    "抽卡记录",
    [
      { header: "时间" },
      { header: "角色" },
      { header: "稀有度" },
      { header: "卡池" },
      { header: "状态" },
      { header: "序号" },
    ],
    rows,
  );
  if (summary) {
    const dist = starDistribution(records);
    const parts = Array.from(dist.keys())
      .sort((a, b) => b - a)
      .map((star) => `${starText(star)}: ${dist.get(star) ?? 0}`);
    console.print(
      `[dim]共 ${records.length} 条 — ${parts.join(" | ")}[/]`,
    );
  }
}

async function printAnalysis(
  records: JsonRecord[],
  target: number,
  show5star: boolean,
): Promise<void> {
  /** 深度分析打印. */
  const total = records.length;
  const dist = starDistribution(records);
  const s6 = dist.get(6) ?? 0;
  const s5 = dist.get(5) ?? 0;
  const s4 = dist.get(4) ?? 0;
  const s3 = dist.get(3) ?? 0;
  const { history, current } = pityAnalysis(records, target);
  const hCount = history.length;
  const avgTarget =
    hCount > 0 ? Math.round((total / hCount) * 10) / 10 : 0;
  const targetLabel = target === 6 ? "6星" : "5星及以上";

  // 全服平均 6 星出货率对比
  let globalAvg: number | null = null;
  try {
    const gd = handleResponse(
      await safeRequest("GET", "/api/endfield/gacha/global-stats"),
    );
    if (gd) {
      const gdRecord = asRecord(gd);
      const statsValue = gdRecord["stats"];
      const gs = isRecord(statsValue) ? statsValue : gdRecord;
      const gp = toInt(gs["total_pulls"], 0);
      const g6 = toInt(
        gs["star6_total"] ?? gs["total_six_stars"],
        0,
      );
      if (gp && g6) {
        globalAvg = Math.round((gp / g6) * 10) / 10;
      }
    }
  } catch (error) {
    if (!(error instanceof CliExit)) {
      throw error;
    }
  }

  // 总览
  const items: Array<[string, unknown]> = [
    ["总计抽数", total],
    [`${targetLabel}出货`, hCount],
    ["6星数量", s6],
    ["5星数量", s5],
    ["4星数量", s4],
    ["3星及以下", s3],
    ["6星概率", total > 0 ? `${((s6 / total) * 100).toFixed(2)}%` : "-"],
    [
      "5星及以上概率",
      total > 0 ? `${(((s5 + s6) / total) * 100).toFixed(2)}%` : "-",
    ],
    [
      `平均${targetLabel}抽数`,
      avgTarget ? `[bold]${avgTarget.toFixed(1)}[/]` : "-",
    ],
    ["当前水位", `[bold]${current}[/] 抽未出${targetLabel}`],
  ];
  if (target === 6 && history.length > 0) {
    const gaps = history.map((entry) => entry.gap).sort((a, b) => a - b);
    const smallest = gaps[0] ?? 0;
    const largest = gaps[gaps.length - 1] ?? 0;
    const median = gaps[Math.floor(gaps.length / 2)] ?? 0;
    items.push(["6星间隔 最欧/最非", `${smallest} / ${largest}`]);
    items.push(["6星间隔 中位数", median]);
  }
  if (globalAvg) {
    const globalAvgText = globalAvg.toFixed(1);
    if (target === 6 && avgTarget) {
      const ratio = avgTarget / globalAvg;
      items.push(["全服平均6星", `${globalAvgText} 抽/个`]);
      items.push([
        "欧非评级",
        `[bold]${luckLabel(ratio)}[/] (你的均值/全服均值 = ${ratio.toFixed(2)})`,
      ]);
    } else {
      items.push(["全服平均6星", `${globalAvgText} 抽/个`]);
    }
  }
  printKeyValue(items, "抽卡分析");

  // 出货历史
  if (history.length > 0) {
    const rows = history.map((entry) => {
      const record = entry.rec;
      const gap = entry.gap;
      let mark = "";
      if (gap > 60) {
        mark = " [red]非![/]";
      } else if (gap <= 20) {
        mark = " [green]欧![/]";
      }
      return [
        entry.pull_no,
        fmtTs(record["gacha_ts"], true),
        record["char_name"] ?? "-",
        starText(toInt(record["rarity"], 0)),
        `${gap}${mark}`,
        record["pool_name"] ?? "-",
      ];
    });
    printTable(
      `${targetLabel}出货历史（${hCount} 次）`,
      [
        { header: "#" },
        { header: "时间" },
        { header: "角色" },
        { header: "稀有度" },
        { header: "间隔(抽)" },
        { header: "卡池" },
      ],
      rows,
    );
  }

  // 5 星及以上出货历史
  if (show5star) {
    const { history: history5 } = pityAnalysis(records, 5);
    const rows = history5.map((entry) => {
      const record = entry.rec;
      return [
        entry.pull_no,
        fmtTs(record["gacha_ts"], true),
        record["char_name"] ?? "-",
        starText(toInt(record["rarity"], 0)),
        entry.gap,
        record["pool_name"] ?? "-",
      ];
    });
    printTable(
      `5星及以上出货历史（${history5.length} 次）`,
      [
        { header: "#" },
        { header: "时间" },
        { header: "角色" },
        { header: "稀有度" },
        { header: "间隔(抽)" },
        { header: "卡池" },
      ],
      rows,
    );
  }

  printPoolPityTable(records);
}

export function createGachaCommand(): Command {
  const gachaGroup = new Command("gacha").description("抽卡统计与分析");

  gachaGroup
    .command("sync")
    .description("同步个人抽卡记录 (自动获取游戏凭证)")
    .option("-u, --uid <uid>", "游戏 UID（可省略，使用已绑定的账号）")
    .option("--status", "仅查看当前同步状态")
    .option("--watch", "触发同步并轮询等待完成")
    .addOption(
      new Option(
        "--timeout <timeout>",
        "--watch 最长等待秒数（默认 600）",
      )
        .argParser(intRangeArg(1))
        .default(600),
    )
    .action(
      async (options: {
        uid?: string;
        status?: boolean;
        watch?: boolean;
        timeout: number;
      }) => {
        await requireFramework();
        if (options.status) {
          printSyncStatus(await syncStatus());
          return;
        }

        const payload: JsonRecord = {};
        if (options.uid) {
          payload["account_uid"] = options.uid;
        }
        const result = await safeRequest(
          "POST",
          "/api/endfield/gacha/fetch",
          { json: payload },
        );
        const data = handleResponse(
          result,
          "抽卡记录同步已触发（后台异步执行）",
        );
        if (data) {
          const record = asRecord(data);
          // 响应中的账号位于 data.target（game_uid/nickname/server_name）
          const target = asRecord(record["target"]);
          const rawAccount =
            options.uid || target["game_uid"] || target["role_id"] || "-";
          const account =
            typeof rawAccount === "string" ? rawAccount : String(rawAccount);
          const nickname = asString(target["nickname"], "");
          const server =
            asString(target["server_name"], "") ||
            asString(target["channel_name"], "");
          const accountLabel =
            nickname && account !== "-"
              ? `${nickname} (UID ${account})`
              : account;
          printKeyValue(
            [
              ["任务状态", record["status"] ?? "-"],
              ["账号", accountLabel],
              ["服务器", server || "-"],
            ],
            "同步任务",
          );
          if (account === "-") {
            console.print(
              "[yellow]⚠[/] 未解析到同步账号，同步可能无法取数",
            );
            console.print(
              "    [dim]可指定游戏 UID: endfield gacha sync --uid <游戏UID>[/]",
            );
          } else {
            console.print(
              "[dim]   同步在后台异步执行，可查看进度: endfield gacha sync --status[/]",
            );
            console.print(
              "[dim]   或等待完成: endfield gacha sync --watch[/]",
            );
          }
        }

        if (options.watch) {
          await watchSync(options.timeout);
        }
      },
    );

  gachaGroup
    .command("stats")
    .description("查看个人抽卡统计与水位 (自动获取游戏凭证)")
    .option("-u, --uid <uid>", "游戏 UID")
    .option(
      "-p, --pool <pool>",
      "卡池过滤（类型: limited/standard/weapon/beginner/joint）",
    )
    .action(async (options: { uid?: string; pool?: string }) => {
      await requireFramework();
      const params: Record<string, string | number> = {};
      if (options.uid) {
        params["account_uid"] = options.uid;
      }
      if (options.pool) {
        params["pool_type"] = options.pool;
      }
      const result = await safeRequest("GET", "/api/endfield/gacha/stats", {
        params,
      });
      const data = handleResponse(result);
      if (!data) {
        return;
      }
      const record = asRecord(data);
      const statsValue = record["stats"];
      const stats = isRecord(statsValue) ? statsValue : record;
      const user = asRecord(record["user_info"]);
      const total = asNumber(stats["total_count"], 0);
      const s6 = asNumber(stats["star6_count"], 0);
      const s5 = asNumber(stats["star5_count"], 0);
      const rate = total ? s6 / total : 0;
      const avg = s6 ? (total / s6).toFixed(1) : "-";
      const nick = asString(user["nickname"], "");
      printKeyValue(
        [
          ["总计抽数", total],
          ["6星数量", s6],
          ["5星数量", s5],
          ["4星数量", asNumber(stats["star4_count"], 0)],
          ["6星概率", total ? `${(rate * 100).toFixed(2)}%` : "-"],
          ["平均6星抽数", avg],
          ["最后同步", fmtTs(record["last_fetch"], true)],
        ],
        `抽卡统计${nick ? ` (${nick})` : ""}`,
      );

      const apiPools = asRecord(record["pool_stats"]);
      const poolEntries = Object.entries(apiPools).filter((entry) =>
        isRecord(entry[1]),
      );
      if (poolEntries.length > 0) {
        const rows: unknown[][] = [];
        for (const [key, value] of poolEntries) {
          const pool = asRecord(value);
          const pt = asNumber(pool["total"], 0);
          const p6 = asNumber(pool["star6"], 0);
          const pr = pt ? p6 / pt : 0;
          rows.push([
            poolLabel(key),
            pt,
            p6,
            asNumber(pool["star5"], 0),
            pt ? `${(pr * 100).toFixed(2)}%` : "-",
          ]);
        }
        if (rows.length > 0) {
          printTable(
            "卡池明细",
            [
              { header: "卡池" },
              { header: "抽数" },
              { header: "6星" },
              { header: "5星" },
              { header: "6星率" },
            ],
            rows,
          );
        }
      }

      // 本地水位分析（基于全部记录）
      let records: JsonRecord[];
      try {
        records = await fetchAllRecords(options.pool ?? null);
      } catch (error) {
        if (error instanceof CliExit) {
          return;
        }
        throw error;
      }
      if (records.length === 0) {
        return;
      }
      console.print();
      const { history, current } = pityAnalysis(records, 6);
      const p6 = records.filter(
        (item) => toInt(item["rarity"], 0) === 6,
      ).length;
      const avg6 = p6 ? (records.length / p6).toFixed(1) : "-";
      printKeyValue(
        [
          ["当前水位", `[bold]${current}[/] 抽未出6星`],
          ["平均6星抽数", `[bold]${avg6}[/]`],
        ],
        "水位信息",
      );
      if (history.length > 0) {
        const recent = history.slice(-5);
        const rows = recent.map((entry) => {
          const rec = entry.rec;
          return [
            fmtTs(rec["gacha_ts"], true),
            rec["char_name"] ?? "-",
            starText(toInt(rec["rarity"], 0)),
            entry.gap,
            rec["pool_name"] ?? "-",
          ];
        });
        printTable(
          "最近 5 次 6 星出货",
          [
            { header: "时间" },
            { header: "角色" },
            { header: "稀有度" },
            { header: "间隔(抽)" },
            { header: "卡池" },
          ],
          rows,
        );
      }
      printPoolPityTable(records);
    });

  gachaGroup
    .command("records")
    .description(
      "查看详细抽卡记录：时间、角色、稀有度、卡池、新获得/免费 (自动获取游戏凭证)",
    )
    .option(
      "-p, --pool <poolFilter>",
      "卡池过滤（类型: limited/standard/weapon/beginner/joint，或卡池名称关键字）",
    )
    .addOption(
      new Option("-r, --rarity <rarity>", "仅显示指定稀有度 (1-6)").argParser(
        intRangeArg(1, 6),
      ),
    )
    .addOption(
      new Option("-P, --page <page>", "页码（默认 1）")
        .argParser(intRangeArg(1))
        .default(1),
    )
    .addOption(
      new Option(
        "-n, --limit <limit>",
        "每页条数（默认 20，最大 500）",
      )
        .argParser(intRangeArg(1, RECORDS_PAGE_SIZE))
        .default(20),
    )
    .option("--all", "拉取全部记录并展示（含稀有度分布统计）")
    .addOption(
      new Option("--sort <sortOrder>", "排序（desc=最新在前，默认）")
        .choices(["desc", "asc"])
        .default("desc"),
    )
    .addOption(
      new Option("--format <fmt>", "输出格式")
        .choices(["table", "json", "csv"])
        .default("table"),
    )
    .option("-o, --output <output>", "导出到文件（需与 --format json/csv 配合）")
    .action(
      async (options: {
        pool?: string;
        rarity?: number;
        page: number;
        limit: number;
        all?: boolean;
        sort: string;
        format: string;
        output?: string;
      }) => {
        await requireFramework();
        const fmt = options.format;
        if (options.output && fmt === "table") {
          errorExit("--output 需与 --format json/csv 配合使用");
        }

        if (
          options.all ||
          fmt !== "table" ||
          options.pool ||
          options.rarity !== undefined
        ) {
          // 带过滤条件时需要全量拉取（API 不支持服务端过滤）
          let records = await fetchAllRecords(options.pool ?? null);
          if (options.rarity !== undefined) {
            const rarity = options.rarity;
            records = records.filter(
              (record) => toInt(record["rarity"], 0) === rarity,
            );
          }
          records = recordsAsc(records);
          if (fmt !== "table") {
            exportRecords(records, fmt, options.output);
            return;
          }
          if (options.sort === "desc") {
            records = [...records].reverse();
          }
          if (options.pool || options.rarity !== undefined) {
            console.print(
              `[dim]过滤条件需全量拉取，命中 ${records.length} 条[/]`,
            );
          }
          printRecordsTable(records, true);
        } else {
          const data = await fetchRecordsPage(options.page, options.limit);
          let records = asRecords(data["records"]);
          if (options.pool) {
            const poolFilter = options.pool;
            records = records.filter((record) =>
              matchPool(record, poolFilter),
            );
          }
          if (options.rarity !== undefined) {
            const rarity = options.rarity;
            records = records.filter(
              (record) => toInt(record["rarity"], 0) === rarity,
            );
          }
          records = recordsAsc(records);
          if (options.sort === "desc") {
            records = [...records].reverse();
          }
          const totalPages = toInt(data["pages"], 1) || 1;
          console.print(
            `[bold cyan]抽卡记录[/] [dim](第 ${options.page}/${totalPages} 页 · 每页 ${options.limit} 条 · 过滤后 ${records.length} 条)[/]`,
          );
          printRecordsTable(records, false);
          if (options.page < totalPages) {
            console.print(
              `[dim]  还有更多: endfield gacha records --page ${options.page + 1}[/]`,
            );
          }
        }
      },
    );

  gachaGroup
    .command("analysis")
    .description(
      "深度分析抽卡记录：出货间隔、卡池水位、欧非评级 (自动获取游戏凭证)",
    )
    .option(
      "-p, --pool <poolFilter>",
      "卡池过滤（类型: limited/standard/weapon/beginner/joint，或卡池名称关键字）",
    )
    .addOption(
      new Option(
        "-r, --rarity <rarity>",
        "出货分析目标稀有度（默认 6）",
      )
        .choices(["6", "5"])
        .default("6"),
    )
    .option("--show-5star", "同时展示 5 星及以上出货历史")
    .action(
      async (options: {
        pool?: string;
        rarity: string;
        show5star?: boolean;
      }) => {
        await requireFramework();
        console.print("[dim]正在拉取全部抽卡记录...[/]");
        const records = await fetchAllRecords(options.pool ?? null);
        if (records.length === 0) {
          console.print(
            "[yellow]⚠[/] 暂无抽卡记录，请先执行: endfield gacha sync",
          );
          return;
        }
        await printAnalysis(
          records,
          Number.parseInt(options.rarity, 10),
          Boolean(options.show5star),
        );
      },
    );

  gachaGroup
    .command("global")
    .description("查看全服抽卡统计 (公开接口)")
    .option("--refresh", "强制刷新缓存")
    .option("--pool-period <poolPeriod>", "按限定池分期过滤")
    .action(
      async (options: { refresh?: boolean; poolPeriod?: string }) => {
        const params: Record<string, string | number> = {};
        if (options.refresh) {
          params["refresh"] = "true";
        }
        if (options.poolPeriod) {
          params["pool_period"] = options.poolPeriod;
        }
        const result = await safeRequest(
          "GET",
          "/api/endfield/gacha/global-stats",
          { params },
        );
        const data = handleResponse(result);
        if (data) {
          const record = asRecord(data);
          const statsValue = record["stats"];
          const stats = isRecord(statsValue) ? statsValue : record;
          printKeyValue(
            [
              ["统计玩家数", stats["total_users"] ?? 0],
              ["总计抽数", stats["total_pulls"] ?? 0],
              [
                "6星总数",
                stats["star6_total"] ?? stats["total_six_stars"] ?? "-",
              ],
              ["数据更新时间", fmtTs(record["last_update"], true)],
            ],
            "全服抽卡统计",
          );
        }
      },
    );

  gachaGroup
    .command("pool")
    .description("查看可模拟卡池列表")
    .option("--active", "仅显示当前可抽卡池")
    .action(async (options: { active?: boolean }) => {
      const result = await safeRequest(
        "GET",
        "/api/endfield/gacha/simulate/pools",
      );
      const data = handleResponse(result);
      if (data) {
        let pools = Array.isArray(data)
          ? asRecords(data)
          : asRecords(asRecord(data)["pools"]);
        if (options.active) {
          pools = pools.filter((pool) => Boolean(pool["is_active"]));
        }
        const rows = pools.map((pool) => [
          pool["pool_name"] ?? "-",
          pool["pool_type"] ?? "-",
          asStrings(pool["up_char_names"]).join(", ") || "-",
          pool["is_active"] ? "进行中" : "已结束",
        ]);
        printTable(
          "卡池列表",
          [
            { header: "名称" },
            { header: "类型" },
            { header: "UP 角色" },
            { header: "状态" },
          ],
          rows,
        );
      }
    });

  gachaGroup
    .command("simulate")
    .description("模拟抽卡")
    .option(
      "-p, --pool <poolType>",
      "卡池类型 (limited/standard/weapon)",
      "limited",
    )
    .addOption(
      new Option("-n, --count <count>", "模拟抽数 (1-10)")
        .argParser(intRangeArg(1, 10))
        .default(10),
    )
    .option("--list-pools", "先列出可用卡池")
    .action(
      async (options: {
        pool: string;
        count: number;
        listPools?: boolean;
      }) => {
        if (options.listPools) {
          const result = await safeRequest(
            "GET",
            "/api/endfield/gacha/simulate/pools",
          );
          const data = handleResponse(result);
          if (data) {
            const record = asRecord(data);
            const pools = asRecords(record["pools"]);
            for (const pool of pools) {
              console.print(
                `  [cyan]${String(pool["pool_type"] ?? "-")}[/] ${String(pool["pool_name"] ?? "-")} ` +
                  `[dim]UP: ${asStrings(pool["up_char_names"]).join(", ") || "-"}[/]`,
              );
            }
          }
          return;
        }

        const poolType = options.pool;
        // 先获取卡池信息以显示 UP 角色名
        let poolName = poolType;
        let upChars: string[] = [];
        try {
          const poolsResp = await client.get(
            "/api/endfield/gacha/simulate/pools",
          );
          if (poolsResp["code"] === 0) {
            const data = asRecord(poolsResp["data"]);
            for (const pool of asRecords(data["pools"])) {
              if (pool["pool_type"] === poolType) {
                const rawName = pool["pool_name"];
                poolName =
                  rawName !== undefined && rawName !== null
                    ? String(rawName)
                    : poolType;
                upChars = asStrings(pool["up_char_names"]);
                break;
              }
            }
          }
        } catch {
          // 忽略卡池信息获取失败
        }

        const endpoint =
          options.count >= 10
            ? "/api/endfield/gacha/simulate/ten"
            : "/api/endfield/gacha/simulate/single";
        const result = await safeRequest("POST", endpoint, {
          json: { pool_type: poolType },
        });
        const data = handleResponse(result);
        if (data) {
          const record = asRecord(data);
          let results = asRecords(record["results"]);
          if (isRecord(record["result"])) {
            results = [record["result"]];
          }
          console.print(
            `[bold cyan]模拟抽卡结果 (${poolName}, ${options.count}连)[/]`,
          );
          if (upChars.length > 0) {
            console.print(`[dim]UP 角色: ${upChars.join(", ")}[/]`);
          }
          const stars = new Map<number, number>();
          for (const item of results) {
            const star = toInt(item["rarity"], 0);
            stars.set(star, (stars.get(star) ?? 0) + 1);
            let mark = "";
            if (item["is_up"]) {
              mark = " [bold]UP![/]";
            } else if (item["is_limited"]) {
              mark = " [bold]限定[/]";
            }
            console.print(`  ${starText(star)}${mark}`);
          }
          console.print();
          console.print(
            `6星: ${stars.get(6) ?? 0} | 5星: ${stars.get(5) ?? 0} | ` +
              `4星: ${stars.get(4) ?? 0} | 3星: ${stars.get(3) ?? 0}`,
          );
        }
      },
    );

  return gachaGroup;
}
