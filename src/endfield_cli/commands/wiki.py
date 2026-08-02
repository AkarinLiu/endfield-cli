"""Wiki 百科命令."""

import difflib

import click
import httpx

from ..client import client
from ..utils import console, print_table, print_key_value, handle_response


def _fetch_all(path: str, key: str) -> list[dict]:
    """分页拉取全部列表数据，用于名称提示."""
    items: list[dict] = []
    page = 1
    while True:
        try:
            result = client.get(path, params={"page": page, "page_size": 100})
        except httpx.HTTPStatusError:
            break
        data = handle_response(result)
        if not data:
            break
        batch = data.get(key, data if isinstance(data, list) else [])
        if not batch:
            break
        items.extend(batch)
        total = data.get("total", 0) if isinstance(data, dict) else 0
        if total and len(items) >= total:
            break
        if not isinstance(data, dict) or "total" not in data:
            break  # 非分页响应，直接结束
        page += 1
    return items


def _suggest_names(path: str, key: str, name: str, label: str) -> None:
    """404 时拉取列表，提示相近或可选名称."""
    items = _fetch_all(path, key)
    if not items:
        return
    candidates = [str(i.get("name", "")) for i in items if i.get("name")]
    if not candidates:
        return
    matches = difflib.get_close_matches(name, candidates, n=5, cutoff=0.35)
    if matches:
        console.print(f"[yellow]未找到{label}「{name}」，你是否想查:[/] [bold cyan]{'、'.join(matches)}[/]")
    else:
        shown = candidates[:30]
        suffix = f" 等共 {len(candidates)} 个" if len(candidates) > len(shown) else ""
        console.print(f"[yellow]未找到{label}「{name}」，可用名称:[/] {'、'.join(shown)}{suffix}")
        console.print("[dim]   提示: 中文名称请核对准确汉字（同音字容易混淆）[/]")


def _stars(rarity) -> str:
    """将稀有度字符串/数字转换为星标显示."""
    if rarity is None:
        return "-"
    if isinstance(rarity, str):
        # "6星" / "金色" / "6"
        if "星" in rarity:
            n = rarity.replace("星", "")
            try:
                return "★" * int(n)
            except ValueError:
                return rarity
        return rarity
    return "★" * int(rarity)


@click.group(name="wiki")
def wiki_group() -> None:
    """查询终末地 Wiki 百科数据."""
    pass


@wiki_group.command("operator")
@click.argument("name", required=False)
@click.option("--rarity", "-r", type=int, help="按稀有度筛选")
@click.option("--class", "-c", "class_", help="按职业筛选")
@click.option("--limit", "-l", default=20, help="返回数量")
def wiki_operator(name: str | None, rarity: int | None, class_: str | None, limit: int) -> None:
    """查询干员信息 (B站 Wiki)."""
    if name:
        try:
            result = client.get(f"/api/bili-wiki/operators/{name}")
        except httpx.HTTPStatusError as e:
            if e.response.status_code == 404:
                _suggest_names("/api/bili-wiki/operators", "operators", name, "干员")
                raise SystemExit(1)
            raise
        data = handle_response(result)
        if data:
            print_key_value([
                ("名称", data.get("name", "-")),
                ("稀有度", _stars(data.get("rarity"))),
                ("职业", data.get("profession", "-")),
                ("元素", data.get("element", "-")),
                ("阵营", data.get("faction", "-")),
                ("种族", data.get("race", "-")),
                ("武器类型", data.get("weapon_type", "-")),
                ("主属性", data.get("main_ability", "-")),
                ("标签", ", ".join(data.get("tags", []))),
            ], f"干员: {data.get('name', name)}")
            if desc := data.get("description"):
                console.print(f"\n[dim]{desc}[/]")
    else:
        result = client.get("/api/bili-wiki/operators")
        data = handle_response(result)
        if data:
            ops = data.get("operators", data if isinstance(data, list) else [])
            # 客户端筛选
            if rarity is not None:
                ops = [o for o in ops if str(rarity) in str(o.get("rarity", ""))]
            if class_:
                ops = [o for o in ops if class_ in str(o.get("profession", ""))]
            ops = ops[:limit]
            rows = [[o.get("name"), _stars(o.get("rarity")), o.get("profession", "-"), o.get("element", "-"), o.get("faction", "-")] for o in ops]
            print_table("干员列表", [
                {"header": "名称"}, {"header": "稀有度"}, {"header": "职业"}, {"header": "元素"}, {"header": "阵营"}
            ], rows)


@wiki_group.command("weapon")
@click.argument("name", required=False)
@click.option("--rarity", "-r", type=int, help="按稀有度筛选")
@click.option("--type", "-t", "weapon_type", help="按武器类型筛选")
@click.option("--limit", "-l", default=20)
def wiki_weapon(name: str | None, rarity: int | None, weapon_type: str | None, limit: int) -> None:
    """查询武器百科 (B站 Wiki)."""
    if name:
        try:
            result = client.get(f"/api/bili-wiki/weapons/{name}")
        except httpx.HTTPStatusError as e:
            if e.response.status_code == 404:
                _suggest_names("/api/bili-wiki/weapons", "weapons", name, "武器")
                raise SystemExit(1)
            raise
        data = handle_response(result)
        if data:
            print_key_value([
                ("名称", data.get("name", "-")),
                ("稀有度", _stars(data.get("rarity"))),
                ("类型", data.get("weapon_type", "-")),
                ("主效果", data.get("main_effect", "-")),
                ("副效果", data.get("second_effect", "-")),
                ("特殊技能", data.get("special_skill", "-")),
            ], f"武器: {data.get('name', name)}")
            if desc := data.get("description"):
                console.print(f"\n[dim]{desc}[/]")
    else:
        result = client.get("/api/bili-wiki/weapons")
        data = handle_response(result)
        if data:
            weapons = data.get("weapons", data if isinstance(data, list) else [])
            if rarity is not None:
                weapons = [w for w in weapons if str(rarity) in str(w.get("rarity", ""))]
            if weapon_type:
                weapons = [w for w in weapons if weapon_type in str(w.get("weapon_type", ""))]
            weapons = weapons[:limit]
            rows = [[w.get("name"), _stars(w.get("rarity")), w.get("weapon_type", "-")] for w in weapons]
            print_table("武器列表", [{"header": "名称"}, {"header": "稀有度"}, {"header": "类型"}], rows)


@wiki_group.command("item")
@click.argument("name", required=False)
@click.option("--category", "-c", help="物品分类")
@click.option("--limit", "-l", default=20)
def wiki_item(name: str | None, category: str | None, limit: int) -> None:
    """查询物品百科 (B站 Wiki)."""
    if name:
        # 无按名称的详情端点，使用全文搜索
        result = client.get("/api/bili-wiki/search", params={"q": name})
        data = handle_response(result)
        item = None
        if data:
            items = data.get("items") or []
            item = next((i for i in items if i.get("name") == name), items[0] if items else None)
        if item:
            print_key_value([
                ("名称", item.get("name", "-")),
                ("分类", item.get("type", "-")),
                ("稀有度", item.get("rarity", "-")),
                ("来源", item.get("source", "-")),
                ("描述", item.get("description", "-")),
            ], f"物品: {item.get('name', name)}")
        else:
            console.print("[dim]未找到物品[/]")
    else:
        result = client.get("/api/bili-wiki/items")
        data = handle_response(result)
        if data:
            items = data.get("items", data if isinstance(data, list) else [])
            if category:
                items = [i for i in items if category in str(i.get("type", ""))]
            items = items[:limit]
            rows = [[i.get("name"), i.get("type", "-"), i.get("rarity", "-")] for i in items]
            print_table("物品列表", [{"header": "名称"}, {"header": "分类"}, {"header": "稀有度"}], rows)


@wiki_group.command("event")
@click.option("--ongoing", is_flag=True, help="仅显示进行中的活动")
@click.option("--limit", "-l", default=10)
def wiki_event(ongoing: bool, limit: int) -> None:
    """查询活动百科 (B站 Wiki)."""
    result = client.get("/api/bili-wiki/activities")
    data = handle_response(result)
    if data:
        events = data.get("activities", data if isinstance(data, list) else [])
        if ongoing:
            events = [e for e in events if e.get("is_active")]
        events = events[:limit]
        rows = []
        for e in events:
            rows.append([
                e.get("name", "-"),
                str(e.get("start_time", "-"))[:10],
                str(e.get("end_time", "-"))[:10],
                "进行中" if e.get("is_active") else "已结束",
            ])
        print_table("活动列表", [
            {"header": "名称"}, {"header": "开始"}, {"header": "结束"}, {"header": "状态"}
        ], rows)
