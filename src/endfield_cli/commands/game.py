"""游戏数据查询命令."""

import httpx
import click

from ..client import client
from ..utils import console, print_table, handle_response


def _safe_request(method: str, path: str, **kwargs):
    """请求真实 API；凭证缺失/过期时自动通过网页授权获取，对权限/参数错误给出友好提示."""
    from .auth import ensure_framework_token

    ensure_framework_token()
    try:
        return client.request(method, path, **kwargs)
    except httpx.HTTPStatusError as e:
        status = e.response.status_code
        if status == 403:
            console.print("[yellow]⚠[/] 该接口需要 [bold]Framework Token[/] 游戏数据凭证 (Free 计划不可用)")
            console.print("[dim]   凭证缺失/过期时本命令会自动通过网页授权获取；若仍失败：[/]")
            console.print("[dim]     1. 网页授权: endfield-cli auth framework --authorize[/]")
            console.print("[dim]     2. 森空岛扫码兜底: endfield-cli auth framework --qr[/]")
        elif status == 400:
            console.print("[yellow]⚠[/] 请求参数不完整或无效 (HTTP 400)")
        elif status == 429:
            console.print("[yellow]⚠[/] 请求过于频繁 (HTTP 429)，请稍后再试")
        else:
            console.print(f"[red]✗[/] HTTP {status}: {e}")
        raise SystemExit(1)


@click.group(name="game")
def game_group() -> None:
    """查询终末地游戏数据 (自动获取游戏凭证)."""
    pass


def _field_value(v: object) -> object:
    """森空岛枚举字段形如 {'key': 'rarity_6', 'value': '6'}，提取 value 字段."""
    if isinstance(v, dict):
        return v.get("value", "-")
    return v if v is not None else "-"


def _rarity_int(rec: dict) -> int:
    """从记录中提取稀有度数字."""
    try:
        return int(_field_value(rec.get("rarity")))
    except (ValueError, TypeError):
        return 0


@game_group.command("character")
@click.argument("name", required=False)
@click.option("--rarity", "-r", type=int, help="按稀有度筛选")
@click.option("--limit", "-l", default=20, help="返回数量")
def game_character(name: str | None, rarity: int | None, limit: int) -> None:
    """搜索干员列表 (森空岛 API)."""
    params: dict = {"limit": limit}
    if name:
        params["keyword"] = name
    result = _safe_request("GET", "/api/endfield/search/chars", params=params)
    data = handle_response(result)
    if data:
        chars = data if isinstance(data, list) else data.get("chars", data.get("list", []))
        if rarity:
            chars = [c for c in chars if _rarity_int(c) == rarity]
        rows = [[
            c.get("char_id") or c.get("id"),
            c.get("name"),
            "★" * _rarity_int(c),
            _field_value(c.get("profession")),
        ] for c in chars]
        print_table("角色列表", [
            {"header": "ID"}, {"header": "名称"}, {"header": "稀有度"}, {"header": "职业"}
        ], rows)


@game_group.command("weapon")
@click.argument("name", required=False)
@click.option("--rarity", "-r", type=int, help="按稀有度筛选")
@click.option("--limit", "-l", default=20, help="返回数量")
def game_weapon(name: str | None, rarity: int | None, limit: int) -> None:
    """搜索武器列表 (森空岛 API)."""
    params: dict = {"limit": limit}
    if name:
        params["keyword"] = name
    result = _safe_request("GET", "/api/endfield/search/weapons", params=params)
    data = handle_response(result)
    if data:
        weapons = data if isinstance(data, list) else data.get("weapons", data.get("list", []))
        if rarity:
            weapons = [w for w in weapons if _rarity_int(w) == rarity]
        rows = [[
            w.get("weapon_id") or w.get("id"),
            w.get("name"),
            "★" * _rarity_int(w),
            _field_value(w.get("type")),
        ] for w in weapons]
        print_table("武器列表", [
            {"header": "ID"}, {"header": "名称"}, {"header": "稀有度"}, {"header": "类型"}
        ], rows)


@game_group.command("search")
@click.argument("keyword")
@click.option("--type", "-t", "search_type", default="chars",
              type=click.Choice(["chars", "weapons", "tactical-items", "equipments", "all"]),
              help="搜索类型")
@click.option("--limit", "-l", default=10, help="返回数量")
def game_search(keyword: str, search_type: str, limit: int) -> None:
    """搜索游戏内容 (森空岛 API，自动获取游戏凭证)."""
    mapping = {
        "chars": "/api/endfield/search/chars",
        "weapons": "/api/endfield/search/weapons",
        "tactical-items": "/api/endfield/search/tactical-items",
        "equipments": "/api/endfield/search/equipments",
    }
    if search_type == "all":
        for label, path in mapping.items():
            result = _safe_request("GET", path, params={"keyword": keyword, "limit": limit})
            data = handle_response(result)
            if not data:
                continue
            items = data if isinstance(data, list) else data.get(label, data.get("list", []))
            if items:
                rows = [[i.get("id"), i.get("name"), _field_value(i.get("rarity"))] for i in items]
                print_table(f"{label}: {keyword}", [
                    {"header": "ID"}, {"header": "名称"}, {"header": "稀有度"}
                ], rows)
        return
    path = mapping[search_type]
    result = _safe_request("GET", path, params={"keyword": keyword, "limit": limit})
    data = handle_response(result)
    if data:
        items = data if isinstance(data, list) else data.get("list", data.get(search_type, []))
        if not items:
            console.print("[dim]未找到结果[/]")
            return
        rows = [[i.get("id"), i.get("name"), _field_value(i.get("rarity"))] for i in items]
        print_table(f"搜索结果: {keyword}", [
            {"header": "ID"}, {"header": "名称"}, {"header": "稀有度"}
        ], rows)
