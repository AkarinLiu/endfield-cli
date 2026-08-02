"""Wiki 百科命令."""

import click

from ..client import client
from ..utils import console, print_table, print_key_value, handle_response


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
        result = client.get(f"/api/bili-wiki/operators/{name}")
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
        result = client.get(f"/api/bili-wiki/weapons/{name}")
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
