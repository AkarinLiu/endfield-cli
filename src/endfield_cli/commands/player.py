"""玩家数据命令 — 查看当前账号的干员与武器详情."""

import ast
import difflib
import json
import re
import unicodedata
from datetime import datetime
from typing import Any, Callable

import click

from ..utils import console, handle_response, print_key_value, print_table
from .game import _safe_request

EQUIP_SLOTS = (
    ("armEquip", "护手"),
    ("bodyEquip", "护甲"),
    ("firstAccessory", "配件一"),
    ("secondAccessory", "配件二"),
)

# 装备属性 key → 显示名（未知 key 自动去掉前缀并转成可读形式）
ATTR_NAMES = {
    "equip_attr_str": "力量",
    "equip_attr_will": "意志",
    "equip_attr_agi": "敏捷",
    "equip_attr_wisd": "智识",
    "equip_attr_atk": "攻击",
    "equip_attr_max_hp": "生命值",
    "equip_attr_physical_damage_increase": "物理伤害提升",
    "equip_attr_cryst_and_pulse_damage_increase": "寒冷与脉冲伤害提升",
    "equip_fire_and_natural_damage_increase": "灼热与自然伤害提升",
    "equip_all_skill_damage_increase": "全技能伤害提升",
    "equip_attr_normal_attack_damage_increase": "普通攻击伤害提升",
    "equip_attr_normal_skill_damage_increase": "战技伤害提升",
    "equip_attr_combo_skill_damage_increase": "连携技伤害提升",
    "equip_attr_ultimate_skill_damage_increase": "终结技伤害提升",
    "equip_attr_heal_output_increase": "治疗效率提升",
    "equip_attr_ultimate_sp_gain_scalar": "终结技技力获取提升",
    "equip_attr_physical_and_spellInfliction_enhance": "物理与法术附着增强",
    "equip_main": "主属性",
    "equip_sub": "副属性",
}

_TAG_RE = re.compile(r"<[^>]*>")
_PARAM_RE = re.compile(r"\{([^{}:]+?)(?::([^{}]*))?\}")
_NAME_RE = re.compile(r"[A-Za-z_][A-Za-z0-9_]*")


# ---------------------------------------------------------------- 数据解析


def _enum(value: Any) -> str:
    """森空岛枚举字段形如 {'key': ..., 'value': '6'}，取 value."""
    if isinstance(value, dict):
        value = value.get("value")
    if value is None or value == "":
        return "-"
    return str(value)


def _stars(value: Any) -> str:
    """稀有度显示为 6★ 形式."""
    text = _enum(value)
    try:
        return f"{int(text)}★"
    except ValueError:
        return text


def _rarity_num(value: Any) -> int:
    try:
        return int(_enum(value))
    except ValueError:
        return 0


def _fmt_ts(value: Any) -> str:
    """Unix 秒级时间戳格式化为 YYYY-MM-DD."""
    try:
        return datetime.fromtimestamp(int(value)).strftime("%Y-%m-%d")
    except (ValueError, TypeError, OSError):
        return "-"


def _format_value(number: float, spec: str) -> str:
    """按 {key:0%} / {key:0.0} 这类格式说明格式化数值."""
    if "%" in spec:
        decimals = len(spec.split(".")[1].split("%")[0]) if "." in spec else 0
        return f"{number * 100:.{decimals}f}%"
    if spec.startswith("0"):
        decimals = len(spec.split(".", 1)[1]) if "." in spec else 0
        return f"{number:.{decimals}f}"
    return f"{number:g}"


def _eval_expr(expr: str, params: dict) -> float | None:
    """安全计算文案里的参数表达式（如 `1-dmg_taken_down`）."""
    def replace_name(match: re.Match) -> str:
        name = match.group(0)
        if name in params:
            try:
                return repr(float(params[name]))
            except (TypeError, ValueError):
                return name
        return name

    source = _NAME_RE.sub(replace_name, expr)
    try:
        node = ast.parse(source, mode="eval").body
    except SyntaxError:
        return None

    binary_ops = {
        ast.Add: lambda a, b: a + b,
        ast.Sub: lambda a, b: a - b,
        ast.Mult: lambda a, b: a * b,
        ast.Div: lambda a, b: a / b,
        ast.Mod: lambda a, b: a % b,
    }

    def evaluate(current: ast.AST) -> float:
        if isinstance(current, ast.Constant) and isinstance(current.value, (int, float)):
            return float(current.value)
        if isinstance(current, ast.UnaryOp) and isinstance(current.op, (ast.UAdd, ast.USub)):
            value = evaluate(current.operand)
            return value if isinstance(current.op, ast.UAdd) else -value
        if isinstance(current, ast.BinOp) and type(current.op) in binary_ops:
            return binary_ops[type(current.op)](evaluate(current.left), evaluate(current.right))
        raise ValueError("unsupported expression")

    try:
        return evaluate(node)
    except (ValueError, ZeroDivisionError, TypeError):
        return None


def _clean(text: Any, params: dict | None = None) -> str:
    """去除游戏文本中的富文本标记，并尽量填入参数数值."""
    if not text:
        return "-"
    text = _TAG_RE.sub("", str(text))
    params = params or {}

    def replace(match: re.Match) -> str:
        expr, spec = match.group(1).strip(), match.group(2) or ""
        value = _eval_expr(expr, params)
        if value is None:
            return expr
        return _format_value(value, spec)

    text = _PARAM_RE.sub(replace, text)
    return text.strip() or "-"


def _player_detail() -> dict:
    """拉取当前账号的角色详情（干员、武器、基建等全量数据）."""
    result = _safe_request("GET", "/api/endfield/card/detail")
    data = handle_response(result)
    detail = (data or {}).get("detail") if isinstance(data, dict) else None
    if not detail:
        console.print("[yellow]⚠[/] 未获取到玩家数据，请确认账号已绑定角色且 Framework Token 有效")
        raise SystemExit(1)
    return detail


def _char_name(char: dict) -> str:
    return str(((char.get("charData") or {}).get("name")) or "未知干员")


def _chars(detail: dict) -> list[dict]:
    return list(detail.get("chars") or [])


def _active_talents(char: dict) -> list[dict]:
    """取已解锁的战斗天赋（按 talent.latestPassiveSkillNodes 过滤，去除同名的低级节点）."""
    data = char.get("charData") or {}
    talents = list(data.get("combatTalents") or [])
    active = set((char.get("talent") or {}).get("latestPassiveSkillNodes") or [])
    if active:
        unlocked = [t for t in talents if t.get("id") in active]
        if unlocked:
            talents = unlocked
    # 兜底：同名节点仅保留 id 序号最大的（即最高等级）
    deduped: dict[str, dict] = {}
    for talent in talents:
        name = talent.get("name") or ""
        current = deduped.get(name)
        if current is None or str(talent.get("id", "")) > str(current.get("id", "")):
            deduped[name] = talent
    return list(deduped.values())


def _attr_name(key: str) -> str:
    """装备属性 key 转为可读名称."""
    if not key:
        return ""
    if key in ATTR_NAMES:
        return ATTR_NAMES[key]
    return key.replace("equip_attr_", "").replace("equip_", "").replace("_", " ")


def _level_text(level: Any, top: Any = None) -> str:
    if level is None:
        return "-"
    return f"Lv.{level}/{top}" if top else f"Lv.{level}"


def _weapon_record(char: dict) -> dict | None:
    """把一个干员的武器实例整理为便于展示的记录."""
    weapon = char.get("weapon") or {}
    data = weapon.get("weaponData") or {}
    if not data:
        return None
    gem = weapon.get("gem") or {}
    gem_data = gem.get("gemData") or {}
    template = str(gem_data.get("templateId") or "")
    rarity_match = re.search(r"rarity_(\d+)", template)
    return {
        "name": data.get("name") or "未知武器",
        "type": _enum(data.get("type")),
        "rarity": _enum(data.get("rarity")),
        "level": weapon.get("level"),
        "breakthrough": weapon.get("breakthroughLevel"),
        "refine": weapon.get("refineLevel"),
        "gem": gem_data.get("name") or "-",
        "gem_rarity": int(rarity_match.group(1)) if rarity_match else None,
        "gem_terms": gem.get("terms") or [],
        "skills": weapon.get("skills") or [],
        "description": data.get("description"),
        "owner": _char_name(char),
        "owner_level": char.get("level"),
    }


def _weapon_records(chars: list[dict]) -> list[dict]:
    return [w for c in chars if (w := _weapon_record(c))]


def _equipments(char: dict) -> list[dict]:
    rows = []
    for key, label in EQUIP_SLOTS:
        equip = char.get(key) or {}
        data = equip.get("equipData") or {}
        suit = data.get("suit") or {}
        rows.append({
            "slot": label,
            "name": data.get("name"),
            "level": _enum(data.get("level")),
            "rarity": _enum(data.get("rarity")),
            "value": data.get("baseAttrValue"),
            "props": [_attr_name(p) for p in (data.get("properties") or [])
                      if p and p not in ("equip_main", "equip_sub")],
            "suit": suit.get("name"),
            "suit_desc": suit.get("skillDesc"),
            "suit_params": suit.get("skillDescParams"),
        })
    return rows


def _skills(char: dict) -> list[dict]:
    data = char.get("charData") or {}
    levels = char.get("userSkills") or {}
    rows = []
    for skill in data.get("skills") or []:
        level = levels.get(skill.get("id")) or {}
        rows.append({
            "type": _enum(skill.get("type")),
            "name": skill.get("name") or "-",
            "level": level.get("level"),
            "max": level.get("maxLevel"),
        })
    return rows


def _pick(items: list[dict], query: str, label: str, key: Callable[[dict], str]) -> dict:
    """按名称精确/包含/模糊匹配，失败时给出候选并退出."""
    if not items:
        console.print(f"[yellow]未找到{label}「{query}」[/]")
        raise SystemExit(1)
    named = [(key(i), i) for i in items]
    for name, item in named:
        if name == query:
            return item
    hits = [item for name, item in named if query and query in name]
    if len(hits) == 1:
        return hits[0]
    pool = [key(i) for i in hits] if hits else [n for n, _ in named]
    matches = difflib.get_close_matches(query, [n for n in pool if n], n=5, cutoff=0.4)
    if matches:
        console.print(f"[yellow]未找到{label}「{query}」，你是否想查:[/] [bold cyan]{'、'.join(matches)}[/]")
    else:
        console.print(f"[yellow]未找到{label}「{query}」[/]")
        available = sorted({n for n in (key(i) for i in items) if n})
        console.print("[dim]可用: " + "、".join(available) + "[/]")
    raise SystemExit(1)


def _emit_json(obj: Any) -> None:
    click.echo(json.dumps(obj, ensure_ascii=False, indent=2))


def _display_width(char: str) -> int:
    return 2 if unicodedata.east_asian_width(char) in ("W", "F") else 1


def _pad(text: str, width: int) -> str:
    used = sum(_display_width(char) for char in text)
    return text + " " * max(0, width - used)


def _wrap(text: str, width: int) -> list[str]:
    """按终端显示宽度换行（中文按 2 列计算），避免 Rich 再次折行."""
    lines: list[str] = []
    line, used = "", 0
    for char in text:
        if char == "\n":
            lines.append(line.rstrip())
            line, used = "", 0
            continue
        size = _display_width(char)
        if line and used + size > width:
            lines.append(line.rstrip())
            line, used = "", 0
        line += char
        used += size
    if line:
        lines.append(line.rstrip())
    return lines or [""]


def _weapon_line(record: dict) -> str:
    level = record.get("level")
    return f"{record['name']} Lv.{level}" if level is not None else record["name"]


# ---------------------------------------------------------------- 展示


def _print_weapon(record: dict) -> None:
    console.print(
        f"[bold cyan]武器: {record['name']}[/] [dim]·[/] {_stars(record['rarity'])} · {record['type']}"
    )
    gem = record["gem"]
    if gem != "-" and record.get("gem_rarity"):
        gem = f"{gem}（{record['gem_rarity']}★）"
    print_key_value([
        ("等级", record["level"] if record["level"] is not None else "-"),
        ("突破", record["breakthrough"] if record["breakthrough"] is not None else "-"),
        ("精炼", record["refine"] if record["refine"] is not None else "-"),
        ("基质", gem if gem != "-" else "未镶嵌"),
        ("装备者", f"{record['owner']} Lv.{record['owner_level']}"
                   if record.get("owner_level") is not None else record["owner"]),
    ])

    terms = record["gem_terms"]
    skills = record["skills"]
    if terms:
        term_text = "、".join(
            f"{term.get('name', '-')}（消耗 {term['cost']}）" if term.get("cost") is not None
            else str(term.get("name", "-"))
            for term in terms
        )
        console.print(f"  [dim]词条:[/] {term_text}")
    if skills:
        rows = [[
            skill.get("name", "-"),
            _level_text(skill.get("level"), skill.get("currentMaxLevel")),
        ] for skill in skills]
        print_table("武器技能", [{"header": "技能"}, {"header": "等级"}], rows)
    if desc := record.get("description"):
        console.print(f"\n[dim]{_clean(desc)}[/]")


def _print_char(char: dict) -> None:
    data = char.get("charData") or {}
    name = _char_name(char)
    tactical = ((char.get("tacticalItem") or {}).get("tacticalItemData") or {}).get("name") or "-"
    console.print(
        f"[bold cyan]干员: {name}[/] [dim]·[/] {_stars(data.get('rarity'))} · "
        f"{_enum(data.get('profession'))} · {_enum(data.get('property'))}"
    )
    print_key_value([
        ("等级", char.get("level", "-")),
        ("精英化", char.get("evolvePhase", "-")),
        ("潜能", char.get("potentialLevel", "-")),
        ("武器类型", _enum(data.get("weaponType"))),
        ("标签", "、".join(data.get("tags") or []) or "-"),
        ("战术道具", tactical),
        ("获得时间", _fmt_ts(char.get("ownTs"))),
        ("干员ID", char.get("id", "-")),
    ])

    skills = _skills(char)
    if skills:
        rows = []
        for skill in skills:
            if skill["level"] is None:
                level = "-"
            elif skill["max"]:
                level = f"Lv.{skill['level']}/{skill['max']}"
            else:
                level = f"Lv.{skill['level']}"
            rows.append([skill["type"], skill["name"], level])
        print_table("技能", [{"header": "类型"}, {"header": "名称"}, {"header": "等级"}], rows)

    talents = _active_talents(char)
    if talents:
        console.print("[bold cyan]战斗天赋[/]")
        width = max(20, console.width - 4)
        for talent in talents:
            console.print(f"  [cyan]· {talent.get('name', '-')}[/]")
            for line in _wrap(_clean(talent.get("desc"), talent.get("descParams")), width):
                console.print(f"    [dim]{line}[/]")
        console.print()

    equips = _equipments(char)
    equipped = [e for e in equips if e["name"]]
    if equipped:
        console.print("[bold cyan]装备[/]")
        for equip in equips:
            if not equip["name"]:
                console.print(f"  [dim]{_pad(equip['slot'], 6)} 未装备[/]")
                continue
            suit_text = f" · {equip['suit']}" if equip["suit"] else ""
            console.print(
                f"  [cyan]{_pad(equip['slot'], 6)}[/] {equip['name']}  "
                f"[dim]Lv.{equip['level']} · {equip['rarity']} · "
                f"属性值 {equip['value'] if equip['value'] is not None else '-'}{suit_text}[/]"
            )
            if equip["props"]:
                console.print(f"{' ' * 9}[dim]词条: {'、'.join(equip['props'])}[/]")

        suits: dict[str, dict] = {}
        for equip in equipped:
            if not equip["suit"]:
                continue
            node = suits.setdefault(equip["suit"], {
                "count": 0,
                "desc": equip["suit_desc"],
                "params": equip["suit_params"],
            })
            node["count"] += 1
        if suits:
            width = max(20, console.width - 4)
            console.print()
            console.print("[bold cyan]套装效果[/]")
            for suit_name, node in suits.items():
                required_match = re.search(r"(\d+)\s*件套", node["desc"] or "")
                required = int(required_match.group(1)) if required_match else 3
                if node["count"] >= required:
                    status = f"{node['count']} 件，已激活"
                else:
                    status = f"{node['count']}/{required} 件，未激活"
                console.print(
                    f"  [cyan]· {suit_name}[/]"
                    f"[dim]（{status}）[/]"
                )
                if not node["desc"]:
                    continue
                for line in _wrap(_clean(node["desc"], node["params"]), width):
                    console.print(f"    [dim]{line}[/]")
    else:
        console.print("[dim]装备: 未装备[/]")

    weapon = _weapon_record(char)
    if weapon:
        console.print()
        _print_weapon(weapon)


# ---------------------------------------------------------------- 命令


@click.group(name="player")
def player_group() -> None:
    """查看当前账号的干员与武器详情 (需 Framework Token)."""
    pass


@player_group.command("info")
@click.option("--json", "as_json", is_flag=True, help="输出 JSON")
def player_info(as_json: bool) -> None:
    """查看账号概览（昵称、等级、干员/武器数量等）."""
    detail = _player_detail()
    base = detail.get("base") or {}
    if as_json:
        _emit_json(base)
        return
    print_key_value([
        ("昵称", base.get("name", "-")),
        ("角色ID", base.get("roleId", "-")),
        ("等级", base.get("level", "-")),
        ("世界等级", base.get("worldLevel", "-")),
        ("干员数", base.get("charNum", "-")),
        ("武器数", base.get("weaponNum", "-")),
        ("档案数", base.get("docNum", "-")),
        ("服务器", base.get("serverName") or "-"),
        ("创建时间", _fmt_ts(base.get("createTime"))),
        ("最后登录", _fmt_ts(base.get("lastLoginTime"))),
    ], "玩家信息")


@player_group.command("chars")
@click.option("--rarity", "-r", type=int, help="按稀有度筛选 (4-6)")
@click.option("--profession", "-p", help="按职业筛选，如 突击/术师/近卫")
@click.option("--sort", "-s", "sort_by", default="rarity",
              type=click.Choice(["rarity", "level", "potential", "name"]),
              show_default=True, help="排序方式")
@click.option("--limit", "-l", default=0, show_default=True, help="最多显示数量 (0=全部)")
@click.option("--json", "as_json", is_flag=True, help="输出 JSON")
def player_chars(rarity: int | None, profession: str | None, sort_by: str,
                 limit: int, as_json: bool) -> None:
    """列出账号当前拥有的干员（含所持武器）."""
    detail = _player_detail()
    chars = _chars(detail)
    if rarity is not None:
        chars = [c for c in chars if _rarity_num((c.get("charData") or {}).get("rarity")) == rarity]
    if profession:
        chars = [c for c in chars
                 if profession in _enum((c.get("charData") or {}).get("profession"))]

    if sort_by == "name":
        chars.sort(key=_char_name)
    elif sort_by == "level":
        chars.sort(key=lambda c: (-(c.get("level") or 0),
                                  -_rarity_num((c.get("charData") or {}).get("rarity")),
                                  _char_name(c)))
    elif sort_by == "potential":
        chars.sort(key=lambda c: (-(c.get("potentialLevel") or 0),
                                  -(c.get("level") or 0),
                                  _char_name(c)))
    else:
        chars.sort(key=lambda c: (-_rarity_num((c.get("charData") or {}).get("rarity")),
                                  -(c.get("level") or 0),
                                  _char_name(c)))

    if limit > 0:
        chars = chars[:limit]

    if as_json:
        _emit_json(chars)
        return

    rows = []
    for char in chars:
        data = char.get("charData") or {}
        weapon = _weapon_record(char)
        rows.append([
            _char_name(char),
            _stars(data.get("rarity")),
            _enum(data.get("profession")),
            _enum(data.get("property")),
            char.get("level", "-"),
            char.get("evolvePhase", "-"),
            char.get("potentialLevel", "-"),
            _weapon_line(weapon) if weapon else "—",
        ])
    base = detail.get("base") or {}
    owner = base.get("name") or "玩家"
    print_table(f"干员列表 · {owner} Lv.{base.get('level', '-')} · 共 {len(chars)} 名", [
        {"header": "名称"}, {"header": "稀有度"}, {"header": "职业"}, {"header": "属性"},
        {"header": "等级"}, {"header": "精英"}, {"header": "潜能"}, {"header": "武器"},
    ], rows)


@player_group.command("char")
@click.argument("name")
@click.option("--json", "as_json", is_flag=True, help="输出 JSON")
def player_char(name: str, as_json: bool) -> None:
    """查看某个干员的完整详情（技能/天赋/装备/武器）."""
    char = _pick(_chars(_player_detail()), name, "干员", _char_name)
    if as_json:
        _emit_json(char)
        return
    _print_char(char)


@player_group.command("weapons")
@click.option("--rarity", "-r", type=int, help="按稀有度筛选 (4-6)")
@click.option("--type", "-t", "weapon_type", help="按武器类型筛选，如 双手剑/长柄武器")
@click.option("--limit", "-l", default=0, show_default=True, help="最多显示数量 (0=全部)")
@click.option("--json", "as_json", is_flag=True, help="输出 JSON")
def player_weapons(rarity: int | None, weapon_type: str | None,
                   limit: int, as_json: bool) -> None:
    """列出账号现有武器（按干员装备统计）."""
    detail = _player_detail()
    records = _weapon_records(_chars(detail))
    if rarity is not None:
        records = [w for w in records if _rarity_num(w["rarity"]) == rarity]
    if weapon_type:
        records = [w for w in records if weapon_type in w["type"]]
    records.sort(key=lambda w: (-_rarity_num(w["rarity"]), -(w.get("level") or 0), w["name"]))
    if limit > 0:
        records = records[:limit]

    if as_json:
        _emit_json(records)
        return

    rows = [[
        w["name"], _stars(w["rarity"]), w["type"],
        w["level"] if w["level"] is not None else "-",
        w["breakthrough"] if w["breakthrough"] is not None else "-",
        w["refine"] if w["refine"] is not None else "-",
        w["owner"],
    ] for w in records]
    print_table(f"武器列表 · 共 {len(records)} 把（已装备）", [
        {"header": "名称"}, {"header": "稀有度"}, {"header": "类型"}, {"header": "等级"},
        {"header": "突破"}, {"header": "精炼"}, {"header": "装备者"},
    ], rows)

    base = detail.get("base") or {}
    total = base.get("weaponNum")
    if isinstance(total, int) and total > len(records):
        note = (f"注: 账号武器总数为 {total}，此处仅列出已装备在干员身上的 "
                f"{len(records)} 把；未装备武器暂未由接口返回。")
        for line in _wrap(note, max(20, console.width)):
            console.print(f"[dim]{line}[/]")


@player_group.command("weapon")
@click.argument("name")
@click.option("--owner", "-o", help="按装备者筛选（同名武器有多把时使用）")
@click.option("--json", "as_json", is_flag=True, help="输出 JSON")
def player_weapon(name: str, owner: str | None, as_json: bool) -> None:
    """查看某把武器的详情（等级/突破/精炼/基质/技能）."""
    records = _weapon_records(_chars(_player_detail()))
    if owner:
        records = [w for w in records if owner in w["owner"]]
        if not records:
            console.print(f"[yellow]未找到装备者为「{owner}」的武器[/]")
            raise SystemExit(1)

    exact = [w for w in records if w["name"] == name]
    if not exact:
        hit = _pick(records, name, "武器", lambda w: w["name"])
        exact = [hit]

    if as_json:
        _emit_json(exact[0] if len(exact) == 1 else exact)
        return

    if len(exact) > 1:
        console.print(f"[yellow]「{name}」有 {len(exact)} 把，请用 --owner 指定装备者:[/]")
        print_table("同名武器", [
            {"header": "装备者"}, {"header": "等级"}, {"header": "突破"}, {"header": "精炼"},
        ], [[
            w["owner"], w["level"] if w["level"] is not None else "-",
            w["breakthrough"] if w["breakthrough"] is not None else "-",
            w["refine"] if w["refine"] is not None else "-",
        ] for w in exact])
        return

    _print_weapon(exact[0])
