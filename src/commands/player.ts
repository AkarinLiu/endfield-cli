/** 玩家数据命令 — 查看当前账号的干员与武器详情. */
import { Command, Option } from "commander";
import { CliExit } from "../errors.js";
import {
  asArray,
  asRecord,
  asRecords,
  asString,
  asStrings,
  console,
  displayWidth,
  formatLocalDate,
  getCloseMatches,
  handleResponse,
  hasOwn,
  intArg,
  isRecord,
  printKeyValue,
  printTable,
  toInt,
  type JsonRecord,
} from "../utils.js";
import { safeRequestGame } from "./game.js";

const EQUIP_SLOTS: Array<[string, string]> = [
  ["armEquip", "护手"],
  ["bodyEquip", "护甲"],
  ["firstAccessory", "配件一"],
  ["secondAccessory", "配件二"],
];

// 装备属性 key → 显示名（未知 key 自动去掉前缀并转成可读形式）
const ATTR_NAMES: Record<string, string> = {
  equip_attr_str: "力量",
  equip_attr_will: "意志",
  equip_attr_agi: "敏捷",
  equip_attr_wisd: "智识",
  equip_attr_atk: "攻击",
  equip_attr_max_hp: "生命值",
  equip_attr_physical_damage_increase: "物理伤害提升",
  equip_attr_cryst_and_pulse_damage_increase: "寒冷与脉冲伤害提升",
  equip_fire_and_natural_damage_increase: "灼热与自然伤害提升",
  equip_all_skill_damage_increase: "全技能伤害提升",
  equip_attr_normal_attack_damage_increase: "普通攻击伤害提升",
  equip_attr_normal_skill_damage_increase: "战技伤害提升",
  equip_attr_combo_skill_damage_increase: "连携技伤害提升",
  equip_attr_ultimate_skill_damage_increase: "终结技伤害提升",
  equip_attr_heal_output_increase: "治疗效率提升",
  equip_attr_ultimate_sp_gain_scalar: "终结技技力获取提升",
  equip_attr_physical_and_spellInfliction_enhance: "物理与法术附着增强",
  equip_main: "主属性",
  equip_sub: "副属性",
};

const TAG_RE = /<[^>]*>/g;
const PARAM_RE = /\{([^{}:]+?)(?::([^{}]*))?\}/g;
const NAME_RE = /[A-Za-z_][A-Za-z0-9_]*/g;

// ---------------------------------------------------------------- 数据解析

interface WeaponRecord {
  name: string;
  type: string;
  rarity: string;
  level: unknown;
  breakthrough: unknown;
  refine: unknown;
  gem: string;
  gem_rarity: number | null;
  gem_terms: JsonRecord[];
  skills: JsonRecord[];
  description: unknown;
  owner: string;
  owner_level: unknown;
}

interface EquipmentRow {
  slot: string;
  name: unknown;
  level: string;
  rarity: string;
  value: unknown;
  props: string[];
  suit: unknown;
  suit_desc: unknown;
  suit_params: unknown;
}

interface SkillRow {
  type: string;
  name: string;
  level: unknown;
  max: unknown;
}

function nullable(value: unknown): unknown {
  return value === undefined ? null : value;
}

function enumValue(value: unknown): string {
  /** 森空岛枚举字段形如 {'key': ..., 'value': '6'}，取 value. */
  let current = value;
  if (isRecord(current)) {
    current = current["value"];
  }
  if (current === null || current === undefined || current === "") {
    return "-";
  }
  return String(current);
}

function stars(value: unknown): string {
  /** 稀有度显示为 6★ 形式. */
  const text = enumValue(value);
  const trimmed = text.trim();
  if (/^[+-]?\d+$/.test(trimmed)) {
    return `${Number.parseInt(trimmed, 10)}★`;
  }
  return text;
}

function rarityNum(value: unknown): number {
  const text = enumValue(value).trim();
  if (/^[+-]?\d+$/.test(text)) {
    return Number.parseInt(text, 10);
  }
  return 0;
}

function fmtSecondsDate(value: unknown): string {
  /** Unix 秒级时间戳格式化为 YYYY-MM-DD. */
  if (value === null || value === undefined) {
    return "-";
  }
  let seconds: number | null = null;
  if (typeof value === "number" && Number.isFinite(value)) {
    seconds = Math.trunc(value);
  } else if (typeof value === "string") {
    const trimmed = value.trim();
    if (/^[+-]?\d+$/.test(trimmed)) {
      seconds = Number.parseInt(trimmed, 10);
    } else if (trimmed !== "") {
      const parsed = Number(trimmed);
      if (Number.isFinite(parsed)) {
        seconds = Math.trunc(parsed);
      }
    }
  }
  if (seconds === null) {
    return "-";
  }
  const date = new Date(seconds * 1000);
  if (Number.isNaN(date.getTime())) {
    return "-";
  }
  return formatLocalDate(date);
}

// ---- 安全表达式求值（手写词法/语法分析器） ----

type ExprToken =
  | { kind: "number"; value: number }
  | { kind: "op"; value: string }
  | { kind: "ident"; value: string }
  | { kind: "lparen" }
  | { kind: "rparen" };

function tokenizeExpr(expr: string): ExprToken[] | null {
  const tokens: ExprToken[] = [];
  let i = 0;
  while (i < expr.length) {
    const ch = expr[i];
    if (ch === undefined) {
      break;
    }
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (/[0-9.]/.test(ch)) {
      const start = i;
      let seenDot = false;
      while (i < expr.length) {
        const current = expr[i];
        if (current === undefined) {
          break;
        }
        if (current === ".") {
          if (seenDot) {
            break;
          }
          seenDot = true;
          i++;
          continue;
        }
        if (/[0-9]/.test(current)) {
          i++;
          continue;
        }
        if ((current === "e" || current === "E") && i > start) {
          i++;
          const sign = expr[i];
          if (sign === "+" || sign === "-") {
            i++;
          }
          continue;
        }
        break;
      }
      const text = expr.slice(start, i);
      if (text === "" || text === "." || /[eE][+-]?$/.test(text)) {
        return null;
      }
      const value = Number(text);
      if (!Number.isFinite(value)) {
        return null;
      }
      tokens.push({ kind: "number", value });
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      const start = i;
      i++;
      while (i < expr.length) {
        const current = expr[i];
        if (current !== undefined && /[A-Za-z0-9_]/.test(current)) {
          i++;
        } else {
          break;
        }
      }
      tokens.push({ kind: "ident", value: expr.slice(start, i) });
      continue;
    }
    if (
      ch === "+" ||
      ch === "-" ||
      ch === "*" ||
      ch === "/" ||
      ch === "%"
    ) {
      tokens.push({ kind: "op", value: ch });
      i++;
      continue;
    }
    if (ch === "(") {
      tokens.push({ kind: "lparen" });
      i++;
      continue;
    }
    if (ch === ")") {
      tokens.push({ kind: "rparen" });
      i++;
      continue;
    }
    return null;
  }
  return tokens;
}

function evalExpr(expr: string, params: JsonRecord): number | null {
  /** 安全计算文案里的参数表达式（如 1-dmg_taken_down）. */
  const source = expr.replace(NAME_RE, (name: string) => {
    if (!hasOwn(params, name)) {
      return name;
    }
    const raw = params[name];
    const value =
      typeof raw === "number"
        ? raw
        : typeof raw === "string" && raw.trim() !== ""
          ? Number(raw)
          : Number.NaN;
    if (!Number.isFinite(value)) {
      return name;
    }
    return String(value);
  });

  const tokens = tokenizeExpr(source);
  if (!tokens) {
    return null;
  }
  let pos = 0;

  const peek = (): ExprToken | undefined => tokens[pos];
  const consume = (): ExprToken | undefined => {
    const token = tokens[pos];
    if (token !== undefined) {
      pos++;
    }
    return token;
  };

  function parseExpression(): number | null {
    let left = parseTerm();
    if (left === null) {
      return null;
    }
    for (;;) {
      const token = peek();
      if (token?.kind === "op" && (token.value === "+" || token.value === "-")) {
        consume();
        const right = parseTerm();
        if (right === null) {
          return null;
        }
        left = token.value === "+" ? left + right : left - right;
      } else {
        break;
      }
    }
    return left;
  }

  function parseTerm(): number | null {
    let left = parseUnary();
    if (left === null) {
      return null;
    }
    for (;;) {
      const token = peek();
      if (
        token?.kind === "op" &&
        (token.value === "*" || token.value === "/" || token.value === "%")
      ) {
        consume();
        const right = parseUnary();
        if (right === null) {
          return null;
        }
        if (token.value === "*") {
          left *= right;
        } else if (token.value === "/") {
          if (right === 0) {
            return null;
          }
          left /= right;
        } else {
          if (right === 0) {
            return null;
          }
          left %= right;
        }
      } else {
        break;
      }
    }
    return left;
  }

  function parseUnary(): number | null {
    const token = peek();
    if (token?.kind === "op" && (token.value === "+" || token.value === "-")) {
      consume();
      const value = parseUnary();
      if (value === null) {
        return null;
      }
      return token.value === "-" ? -value : value;
    }
    return parsePrimary();
  }

  function parsePrimary(): number | null {
    const token = consume();
    if (!token) {
      return null;
    }
    if (token.kind === "number") {
      return token.value;
    }
    if (token.kind === "lparen") {
      const value = parseExpression();
      const closing = consume();
      if (value === null || closing?.kind !== "rparen") {
        return null;
      }
      return value;
    }
    return null;
  }

  const result = parseExpression();
  if (result === null || pos !== tokens.length || !Number.isFinite(result)) {
    return null;
  }
  return result;
}

function formatGeneral(value: number): string {
  if (!Number.isFinite(value)) {
    return String(value);
  }
  if (value === 0) {
    return "0";
  }
  return String(Number.parseFloat(value.toPrecision(6)));
}

function formatValue(number: number, spec: string): string {
  /** 按 {key:0%} / {key:0.0} 这类格式说明格式化数值. */
  if (spec.includes("%")) {
    const decimals = spec.includes(".")
      ? (spec.split(".")[1]?.split("%")[0] ?? "").length
      : 0;
    return `${(number * 100).toFixed(decimals)}%`;
  }
  if (spec.startsWith("0")) {
    const decimals = spec.includes(".")
      ? (spec.split(".", 2)[1] ?? "").length
      : 0;
    return number.toFixed(decimals);
  }
  return formatGeneral(number);
}

function clean(text: unknown, params?: unknown): string {
  /** 去除游戏文本中的富文本标记，并尽量填入参数数值. */
  if (!text) {
    return "-";
  }
  const stripped = String(text).replace(TAG_RE, "");
  const paramRecord = asRecord(params);
  const replaced = stripped.replace(
    PARAM_RE,
    (_match: string, expr: string, spec: string | undefined) => {
      const expression = String(expr).trim();
      const value = evalExpr(expression, paramRecord);
      if (value === null) {
        return expression;
      }
      return formatValue(value, spec ? String(spec) : "");
    },
  );
  return replaced.trim() || "-";
}

async function playerDetail(): Promise<JsonRecord> {
  /** 拉取当前账号的角色详情（干员、武器、基建等全量数据）. */
  const result = await safeRequestGame("GET", "/api/endfield/card/detail");
  const data = handleResponse(result);
  const detail = isRecord(data) ? data["detail"] : undefined;
  if (!isRecord(detail) || Object.keys(detail).length === 0) {
    console.print(
      "[yellow]⚠[/] 未获取到玩家数据，请确认账号已绑定角色且 Framework Token 有效",
    );
    throw new CliExit(1);
  }
  return detail;
}

function charName(char: JsonRecord): string {
  const charData = asRecord(char["charData"]);
  return asString(charData["name"], "") || "未知干员";
}

function charsFromDetail(detail: JsonRecord): JsonRecord[] {
  return asRecords(detail["chars"]);
}

function activeTalents(char: JsonRecord): JsonRecord[] {
  /** 取已解锁的战斗天赋（按 talent.latestPassiveSkillNodes 过滤，去除同名的低级节点）. */
  const data = asRecord(char["charData"]);
  let talents = asRecords(data["combatTalents"]);
  const active = new Set<unknown>(
    asArray(asRecord(char["talent"])["latestPassiveSkillNodes"]),
  );
  if (active.size > 0) {
    const unlocked = talents.filter((talent) => active.has(talent["id"]));
    if (unlocked.length > 0) {
      talents = unlocked;
    }
  }
  // 兜底：同名节点仅保留 id 序号最大的（即最高等级）
  const deduped = new Map<string, JsonRecord>();
  for (const talent of talents) {
    const name = asString(talent["name"], "");
    const current = deduped.get(name);
    if (
      current === undefined ||
      String(talent["id"] ?? "") > String(current["id"] ?? "")
    ) {
      deduped.set(name, talent);
    }
  }
  return Array.from(deduped.values());
}

function attrName(key: string): string {
  /** 装备属性 key 转为可读名称. */
  if (!key) {
    return "";
  }
  if (hasOwn(ATTR_NAMES, key)) {
    return ATTR_NAMES[key] ?? key;
  }
  return key
    .replaceAll("equip_attr_", "")
    .replaceAll("equip_", "")
    .replaceAll("_", " ");
}

function levelText(level: unknown, top?: unknown): string {
  if (level === null || level === undefined) {
    return "-";
  }
  return top ? `Lv.${String(level)}/${String(top)}` : `Lv.${String(level)}`;
}

function weaponRecord(char: JsonRecord): WeaponRecord | null {
  /** 把一个干员的武器实例整理为便于展示的记录. */
  const weapon = asRecord(char["weapon"]);
  const data = asRecord(weapon["weaponData"]);
  if (Object.keys(data).length === 0) {
    return null;
  }
  const gem = asRecord(weapon["gem"]);
  const gemData = asRecord(gem["gemData"]);
  const template = asString(gemData["templateId"], "");
  const rarityMatch = /rarity_(\d+)/.exec(template);
  return {
    name: asString(data["name"], "") || "未知武器",
    type: enumValue(data["type"]),
    rarity: enumValue(data["rarity"]),
    level: nullable(weapon["level"]),
    breakthrough: nullable(weapon["breakthroughLevel"]),
    refine: nullable(weapon["refineLevel"]),
    gem: asString(gemData["name"], "") || "-",
    gem_rarity: rarityMatch?.[1] ? Number.parseInt(rarityMatch[1], 10) : null,
    gem_terms: asRecords(gem["terms"]),
    skills: asRecords(weapon["skills"]),
    description: nullable(data["description"]),
    owner: charName(char),
    owner_level: nullable(char["level"]),
  };
}

function weaponRecords(chars: JsonRecord[]): WeaponRecord[] {
  const records: WeaponRecord[] = [];
  for (const char of chars) {
    const record = weaponRecord(char);
    if (record) {
      records.push(record);
    }
  }
  return records;
}

function equipments(char: JsonRecord): EquipmentRow[] {
  const rows: EquipmentRow[] = [];
  for (const [key, label] of EQUIP_SLOTS) {
    const equip = asRecord(char[key]);
    const data = asRecord(equip["equipData"]);
    const suit = asRecord(data["suit"]);
    const props: string[] = [];
    for (const item of asArray(data["properties"])) {
      if (item && item !== "equip_main" && item !== "equip_sub") {
        props.push(attrName(String(item)));
      }
    }
    rows.push({
      slot: label,
      name: nullable(data["name"]),
      level: enumValue(data["level"]),
      rarity: enumValue(data["rarity"]),
      value: nullable(data["baseAttrValue"]),
      props,
      suit: nullable(suit["name"]),
      suit_desc: nullable(suit["skillDesc"]),
      suit_params: nullable(suit["skillDescParams"]),
    });
  }
  return rows;
}

function getSkills(char: JsonRecord): SkillRow[] {
  const data = asRecord(char["charData"]);
  const levels = asRecord(char["userSkills"]);
  const rows: SkillRow[] = [];
  for (const skill of asRecords(data["skills"])) {
    const idValue = skill["id"];
    const levelKey =
      idValue === null || idValue === undefined ? "" : String(idValue);
    const level = asRecord(levels[levelKey]);
    rows.push({
      type: enumValue(skill["type"]),
      name: asString(skill["name"], "") || "-",
      level: nullable(level["level"]),
      max: nullable(level["maxLevel"]),
    });
  }
  return rows;
}

function pick<T>(
  items: T[],
  query: string,
  label: string,
  key: (item: T) => string,
): T {
  /** 按名称精确/包含/模糊匹配，失败时给出候选并退出. */
  if (items.length === 0) {
    console.print(`[yellow]未找到${label}「${query}」[/]`);
    throw new CliExit(1);
  }
  const named = items.map((item) => ({ name: key(item), item }));
  for (const entry of named) {
    if (entry.name === query) {
      return entry.item;
    }
  }
  const hits = named.filter(
    (entry) => Boolean(query) && entry.name.includes(query),
  );
  if (hits.length === 1 && hits[0]) {
    return hits[0].item;
  }
  const pool =
    hits.length > 0
      ? hits.map((entry) => entry.name)
      : named.map((entry) => entry.name);
  const matches = getCloseMatches(
    query,
    pool.filter((name) => name),
    5,
    0.4,
  );
  if (matches.length > 0) {
    console.print(
      `[yellow]未找到${label}「${query}」，你是否想查:[/] [bold cyan]${matches.join("、")}[/]`,
    );
  } else {
    console.print(`[yellow]未找到${label}「${query}」[/]`);
    const available = Array.from(
      new Set(items.map((item) => key(item)).filter((name) => name)),
    ).sort(compareStrings);
    console.print(`[dim]可用: ${available.join("、")}[/]`);
  }
  throw new CliExit(1);
}

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function compareNumbers(a: number, b: number): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function emitJson(obj: unknown): void {
  const text = JSON.stringify(obj, null, 2) ?? "null";
  process.stdout.write(`${text}\n`);
}

function pad(text: string, width: number): string {
  const used = displayWidth(text);
  return text + " ".repeat(Math.max(0, width - used));
}

function wrap(text: string, width: number): string[] {
  /** 按终端显示宽度换行（中文按 2 列计算），避免 Rich 再次折行. */
  const lines: string[] = [];
  let line = "";
  let used = 0;
  for (const char of text) {
    if (char === "\n") {
      lines.push(line.trimEnd());
      line = "";
      used = 0;
      continue;
    }
    const size = displayWidth(char);
    if (line && used + size > width) {
      lines.push(line.trimEnd());
      line = "";
      used = 0;
    }
    line += char;
    used += size;
  }
  if (line) {
    lines.push(line.trimEnd());
  }
  return lines.length > 0 ? lines : [""];
}

function weaponLine(record: WeaponRecord): string {
  return record.level !== null && record.level !== undefined
    ? `${record.name} Lv.${String(record.level)}`
    : record.name;
}

// ---------------------------------------------------------------- 展示

function printWeapon(record: WeaponRecord): void {
  console.print(
    `[bold cyan]武器: ${record.name}[/] [dim]·[/] ${stars(record.rarity)} · ${record.type}`,
  );
  let gem = record.gem;
  if (gem !== "-" && record.gem_rarity) {
    gem = `${gem}（${record.gem_rarity}★）`;
  }
  printKeyValue(
    [
      ["等级", record.level !== null && record.level !== undefined ? record.level : "-"],
      [
        "突破",
        record.breakthrough !== null && record.breakthrough !== undefined
          ? record.breakthrough
          : "-",
      ],
      [
        "精炼",
        record.refine !== null && record.refine !== undefined ? record.refine : "-",
      ],
      ["基质", gem !== "-" ? gem : "未镶嵌"],
      [
        "装备者",
        record.owner_level !== null && record.owner_level !== undefined
          ? `${record.owner} Lv.${String(record.owner_level)}`
          : record.owner,
      ],
    ],
  );

  const terms = record.gem_terms;
  const skills = record.skills;
  if (terms.length > 0) {
    const termText = terms
      .map((term) => {
        const name = asString(term["name"], "-");
        if (term["cost"] !== null && term["cost"] !== undefined) {
          return `${name}（消耗 ${String(term["cost"])}）`;
        }
        return name;
      })
      .join("、");
    console.print(`  [dim]词条:[/] ${termText}`);
  }
  if (skills.length > 0) {
    const rows = skills.map((skill) => [
      skill["name"] ?? "-",
      levelText(skill["level"], skill["currentMaxLevel"]),
    ]);
    printTable(
      "武器技能",
      [{ header: "技能" }, { header: "等级" }],
      rows,
    );
  }
  const desc = record.description;
  if (desc) {
    console.print(`\n[dim]${clean(desc)}[/]`);
  }
}

function printChar(char: JsonRecord): void {
  const data = asRecord(char["charData"]);
  const name = charName(char);
  const tactical =
    asString(
      asRecord(asRecord(char["tacticalItem"])["tacticalItemData"])["name"],
      "",
    ) || "-";
  console.print(
    `[bold cyan]干员: ${name}[/] [dim]·[/] ${stars(data["rarity"])} · ` +
      `${enumValue(data["profession"])} · ${enumValue(data["property"])}`,
  );
  printKeyValue([
    ["等级", char["level"] ?? "-"],
    ["精英化", char["evolvePhase"] ?? "-"],
    ["潜能", char["potentialLevel"] ?? "-"],
    ["武器类型", enumValue(data["weaponType"])],
    ["标签", asStrings(data["tags"]).join("、") || "-"],
    ["战术道具", tactical],
    ["获得时间", fmtSecondsDate(char["ownTs"])],
    ["干员ID", char["id"] ?? "-"],
  ]);

  const skills = getSkills(char);
  if (skills.length > 0) {
    const rows = skills.map((skill) => {
      let level: string;
      if (skill.level === null || skill.level === undefined) {
        level = "-";
      } else if (skill.max) {
        level = `Lv.${String(skill.level)}/${String(skill.max)}`;
      } else {
        level = `Lv.${String(skill.level)}`;
      }
      return [skill.type, skill.name, level];
    });
    printTable(
      "技能",
      [{ header: "类型" }, { header: "名称" }, { header: "等级" }],
      rows,
    );
  }

  const talents = activeTalents(char);
  if (talents.length > 0) {
    console.print("[bold cyan]战斗天赋[/]");
    const width = Math.max(20, console.width - 4);
    for (const talent of talents) {
      console.print(`  [cyan]· ${asString(talent["name"], "-")}[/]`);
      for (const line of wrap(
        clean(talent["desc"], talent["descParams"]),
        width,
      )) {
        console.print(`    [dim]${line}[/]`);
      }
    }
    console.print();
  }

  const equips = equipments(char);
  const equipped = equips.filter((equip) => Boolean(equip.name));
  if (equipped.length > 0) {
    console.print("[bold cyan]装备[/]");
    for (const equip of equips) {
      if (!equip.name) {
        console.print(`  [dim]${pad(equip.slot, 6)} 未装备[/]`);
        continue;
      }
      const suitText = equip.suit ? ` · ${String(equip.suit)}` : "";
      const valueText =
        equip.value !== null && equip.value !== undefined
          ? String(equip.value)
          : "-";
      console.print(
        `  [cyan]${pad(equip.slot, 6)}[/] ${String(equip.name)}  ` +
          `[dim]Lv.${equip.level} · ${equip.rarity} · ` +
          `属性值 ${valueText}${suitText}[/]`,
      );
      if (equip.props.length > 0) {
        console.print(
          `${" ".repeat(9)}[dim]词条: ${equip.props.join("、")}[/]`,
        );
      }
    }

    const suits = new Map<
      string,
      { count: number; desc: unknown; params: unknown }
    >();
    for (const equip of equipped) {
      if (!equip.suit) {
        continue;
      }
      const suitName = String(equip.suit);
      let node = suits.get(suitName);
      if (!node) {
        node = {
          count: 0,
          desc: equip.suit_desc,
          params: equip.suit_params,
        };
        suits.set(suitName, node);
      }
      node.count += 1;
    }
    if (suits.size > 0) {
      const width = Math.max(20, console.width - 4);
      console.print();
      console.print("[bold cyan]套装效果[/]");
      for (const [suitName, node] of suits) {
        const descText = asString(node.desc, "");
        const requiredMatch = /(\d+)\s*件套/.exec(descText);
        const required = requiredMatch?.[1]
          ? Number.parseInt(requiredMatch[1], 10)
          : 3;
        const status =
          node.count >= required
            ? `${node.count} 件，已激活`
            : `${node.count}/${required} 件，未激活`;
        console.print(`  [cyan]· ${suitName}[/][dim]（${status}）[/]`);
        if (!node.desc) {
          continue;
        }
        for (const line of wrap(clean(node.desc, node.params), width)) {
          console.print(`    [dim]${line}[/]`);
        }
      }
    }
  } else {
    console.print("[dim]装备: 未装备[/]");
  }

  const weapon = weaponRecord(char);
  if (weapon) {
    console.print();
    printWeapon(weapon);
  }
}

// ---------------------------------------------------------------- 命令

function levelNumber(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  return toInt(value, 0);
}

export function createPlayerCommand(): Command {
  const playerGroup = new Command("player").description(
    "查看当前账号的干员与武器详情 (需 Framework Token)",
  );

  playerGroup
    .command("info")
    .description("查看账号概览（昵称、等级、干员/武器数量等）")
    .option("--json", "输出 JSON")
    .action(async (options: { json?: boolean }) => {
      const detail = await playerDetail();
      const base = asRecord(detail["base"]);
      if (options.json) {
        emitJson(base);
        return;
      }
      printKeyValue(
        [
          ["昵称", base["name"] ?? "-"],
          ["角色ID", base["roleId"] ?? "-"],
          ["等级", base["level"] ?? "-"],
          ["世界等级", base["worldLevel"] ?? "-"],
          ["干员数", base["charNum"] ?? "-"],
          ["武器数", base["weaponNum"] ?? "-"],
          ["档案数", base["docNum"] ?? "-"],
          ["服务器", base["serverName"] || "-"],
          ["创建时间", fmtSecondsDate(base["createTime"])],
          ["最后登录", fmtSecondsDate(base["lastLoginTime"])],
        ],
        "玩家信息",
      );
    });

  playerGroup
    .command("chars")
    .description("列出账号当前拥有的干员（含所持武器）")
    .addOption(
      new Option("-r, --rarity <rarity>", "按稀有度筛选 (4-6)").argParser(
        intArg,
      ),
    )
    .option("-p, --profession <profession>", "按职业筛选，如 突击/术师/近卫")
    .addOption(
      new Option("-s, --sort <sortBy>", "排序方式")
        .choices(["rarity", "level", "potential", "name"])
        .default("rarity"),
    )
    .addOption(
      new Option("-l, --limit <limit>", "最多显示数量 (0=全部)")
        .argParser(intArg)
        .default(0),
    )
    .option("--json", "输出 JSON")
    .action(
      async (
        options: {
          rarity?: number;
          profession?: string;
          sort: string;
          limit: number;
          json?: boolean;
        },
      ) => {
        const detail = await playerDetail();
        let chars = charsFromDetail(detail);
        if (options.rarity !== undefined) {
          chars = chars.filter((char) => {
            const data = asRecord(char["charData"]);
            return rarityNum(data["rarity"]) === options.rarity;
          });
        }
        if (options.profession) {
          const profession = options.profession;
          chars = chars.filter((char) => {
            const data = asRecord(char["charData"]);
            return enumValue(data["profession"]).includes(profession);
          });
        }

        if (options.sort === "name") {
          chars.sort((a, b) => compareStrings(charName(a), charName(b)));
        } else if (options.sort === "level") {
          chars.sort((a, b) => {
            const byLevel = compareNumbers(
              -levelNumber(a["level"]),
              -levelNumber(b["level"]),
            );
            if (byLevel !== 0) {
              return byLevel;
            }
            const byRarity = compareNumbers(
              -rarityNum(asRecord(a["charData"])["rarity"]),
              -rarityNum(asRecord(b["charData"])["rarity"]),
            );
            if (byRarity !== 0) {
              return byRarity;
            }
            return compareStrings(charName(a), charName(b));
          });
        } else if (options.sort === "potential") {
          chars.sort((a, b) => {
            const byPotential = compareNumbers(
              -levelNumber(a["potentialLevel"]),
              -levelNumber(b["potentialLevel"]),
            );
            if (byPotential !== 0) {
              return byPotential;
            }
            const byLevel = compareNumbers(
              -levelNumber(a["level"]),
              -levelNumber(b["level"]),
            );
            if (byLevel !== 0) {
              return byLevel;
            }
            return compareStrings(charName(a), charName(b));
          });
        } else {
          chars.sort((a, b) => {
            const byRarity = compareNumbers(
              -rarityNum(asRecord(a["charData"])["rarity"]),
              -rarityNum(asRecord(b["charData"])["rarity"]),
            );
            if (byRarity !== 0) {
              return byRarity;
            }
            const byLevel = compareNumbers(
              -levelNumber(a["level"]),
              -levelNumber(b["level"]),
            );
            if (byLevel !== 0) {
              return byLevel;
            }
            return compareStrings(charName(a), charName(b));
          });
        }

        if (options.limit > 0) {
          chars = chars.slice(0, options.limit);
        }

        if (options.json) {
          emitJson(chars);
          return;
        }

        const rows = chars.map((char) => {
          const data = asRecord(char["charData"]);
          const weapon = weaponRecord(char);
          return [
            charName(char),
            stars(data["rarity"]),
            enumValue(data["profession"]),
            enumValue(data["property"]),
            char["level"] ?? "-",
            char["evolvePhase"] ?? "-",
            char["potentialLevel"] ?? "-",
            weapon ? weaponLine(weapon) : "—",
          ];
        });
        const base = asRecord(detail["base"]);
        const owner = asString(base["name"], "") || "玩家";
        printTable(
          `干员列表 · ${owner} Lv.${String(base["level"] ?? "-")} · 共 ${chars.length} 名`,
          [
            { header: "名称" },
            { header: "稀有度" },
            { header: "职业" },
            { header: "属性" },
            { header: "等级" },
            { header: "精英" },
            { header: "潜能" },
            { header: "武器" },
          ],
          rows,
        );
      },
    );

  playerGroup
    .command("char")
    .description("查看某个干员的完整详情（技能/天赋/装备/武器）")
    .argument("<name>", "干员名称")
    .option("--json", "输出 JSON")
    .action(async (name: string, options: { json?: boolean }) => {
      const char = pick(
        charsFromDetail(await playerDetail()),
        name,
        "干员",
        charName,
      );
      if (options.json) {
        emitJson(char);
        return;
      }
      printChar(char);
    });

  playerGroup
    .command("weapons")
    .description("列出账号现有武器（按干员装备统计）")
    .addOption(
      new Option("-r, --rarity <rarity>", "按稀有度筛选 (4-6)").argParser(
        intArg,
      ),
    )
    .option("-t, --type <weaponType>", "按武器类型筛选，如 双手剑/长柄武器")
    .addOption(
      new Option("-l, --limit <limit>", "最多显示数量 (0=全部)")
        .argParser(intArg)
        .default(0),
    )
    .option("--json", "输出 JSON")
    .action(
      async (
        options: {
          rarity?: number;
          type?: string;
          limit: number;
          json?: boolean;
        },
      ) => {
        const detail = await playerDetail();
        let records = weaponRecords(charsFromDetail(detail));
        if (options.rarity !== undefined) {
          const rarity = options.rarity;
          records = records.filter(
            (record) => rarityNum(record.rarity) === rarity,
          );
        }
        if (options.type) {
          const weaponType = options.type;
          records = records.filter((record) =>
            record.type.includes(weaponType),
          );
        }
        records.sort((a, b) => {
          const byRarity = compareNumbers(
            -rarityNum(a.rarity),
            -rarityNum(b.rarity),
          );
          if (byRarity !== 0) {
            return byRarity;
          }
          const byLevel = compareNumbers(
            -levelNumber(a.level),
            -levelNumber(b.level),
          );
          if (byLevel !== 0) {
            return byLevel;
          }
          return compareStrings(a.name, b.name);
        });
        if (options.limit > 0) {
          records = records.slice(0, options.limit);
        }

        if (options.json) {
          emitJson(records);
          return;
        }

        const rows = records.map((record) => [
          record.name,
          stars(record.rarity),
          record.type,
          record.level !== null && record.level !== undefined
            ? record.level
            : "-",
          record.breakthrough !== null && record.breakthrough !== undefined
            ? record.breakthrough
            : "-",
          record.refine !== null && record.refine !== undefined
            ? record.refine
            : "-",
          record.owner,
        ]);
        printTable(
          `武器列表 · 共 ${records.length} 把（已装备）`,
          [
            { header: "名称" },
            { header: "稀有度" },
            { header: "类型" },
            { header: "等级" },
            { header: "突破" },
            { header: "精炼" },
            { header: "装备者" },
          ],
          rows,
        );

        const base = asRecord(detail["base"]);
        const total = base["weaponNum"];
        if (
          typeof total === "number" &&
          Number.isInteger(total) &&
          total > records.length
        ) {
          const note =
            `注: 账号武器总数为 ${total}，此处仅列出已装备在干员身上的 ` +
            `${records.length} 把；未装备武器暂未由接口返回。`;
          for (const line of wrap(note, Math.max(20, console.width))) {
            console.print(`[dim]${line}[/]`);
          }
        }
      },
    );

  playerGroup
    .command("weapon")
    .description("查看某把武器的详情（等级/突破/精炼/基质/技能）")
    .argument("<name>", "武器名称")
    .option("-o, --owner <owner>", "按装备者筛选（同名武器有多把时使用）")
    .option("--json", "输出 JSON")
    .action(
      async (
        name: string,
        options: { owner?: string; json?: boolean },
      ) => {
        let records = weaponRecords(
          charsFromDetail(await playerDetail()),
        );
        if (options.owner) {
          const owner = options.owner;
          records = records.filter((record) => record.owner.includes(owner));
          if (records.length === 0) {
            console.print(`[yellow]未找到装备者为「${owner}」的武器[/]`);
            throw new CliExit(1);
          }
        }

        let exact = records.filter((record) => record.name === name);
        if (exact.length === 0) {
          const hit = pick(records, name, "武器", (record) => record.name);
          exact = [hit];
        }

        if (options.json) {
          emitJson(exact.length === 1 ? exact[0] : exact);
          return;
        }

        if (exact.length > 1) {
          console.print(
            `[yellow]「${name}」有 ${exact.length} 把，请用 --owner 指定装备者:[/]`,
          );
          printTable(
            "同名武器",
            [
              { header: "装备者" },
              { header: "等级" },
              { header: "突破" },
              { header: "精炼" },
            ],
            exact.map((record) => [
              record.owner,
              record.level !== null && record.level !== undefined
                ? record.level
                : "-",
              record.breakthrough !== null && record.breakthrough !== undefined
                ? record.breakthrough
                : "-",
              record.refine !== null && record.refine !== undefined
                ? record.refine
                : "-",
            ]),
          );
          return;
        }

        const only = exact[0];
        if (only) {
          printWeapon(only);
        }
      },
    );

  return playerGroup;
}
