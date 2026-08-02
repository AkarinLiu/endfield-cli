"""公告命令."""

import datetime

import click

from ..client import client
from ..utils import console, print_table, handle_response, error_exit, safe_request


def _resolve_item_id(announcement_id: str) -> str | None:
    """将列表中的 ID 解析为接口所需的 item_id.

    列表返回两条 ID：`id`（hex，如 6a6c101a1175f3d43fb0fd5e）与 `item_id`（数字，如 6060601）；
    详情接口只接受 `item_id`。数字直接返回，hex ID 则查列表换算。
    """
    if announcement_id.isdigit():
        return announcement_id
    try:
        result = client.get("/api/announcements", params={"game_id": 3, "limit": 100})
        data = handle_response(result)
        if data:
            items = data if isinstance(data, list) else data.get("list", data.get("items", []))
            for ann in items:
                if str(ann.get("id")) == announcement_id or str(ann.get("item_id")) == announcement_id:
                    return str(ann.get("item_id"))
    except Exception:
        pass
    return None


@click.group(name="announcement")
def announcement_group() -> None:
    """获取游戏公告信息."""
    pass


@announcement_group.command("list")
@click.option("--limit", "-n", default=10, help="返回数量")
@click.option("--offset", "-o", default=0, help="偏移量")
@click.option("--game-id", "game_id", default=3, help="游戏 ID (3=终末地)")
@click.option("--cate-id", "cate_id", default=None, type=int, help="公告分类 ID (12=官方)")
@click.option("--view-kind", "view_kind", default=None, type=int, help="类型 (1=视频, 3=图文)")
def announcement_list(
    limit: int,
    offset: int,
    game_id: int,
    cate_id: int | None,
    view_kind: int | None,
) -> None:
    """获取公告列表."""
    params: dict = {"game_id": game_id, "limit": limit, "offset": offset}
    if cate_id is not None:
        params["cate_id"] = cate_id
    if view_kind is not None:
        params["view_kind"] = view_kind
    result = client.get("/api/announcements", params=params)
    data = handle_response(result, "获取公告列表成功")
    if data:
        announcements = data if isinstance(data, list) else data.get("list", data.get("items", []))
        if not announcements:
            console.print("[dim]暂无公告[/]")
            return

        rows = []
        for ann in announcements:
            # 森空岛公告字段: item_id/title/cate.name/published_at_ts
            cate = ann.get("cate") or {}
            ts = ann.get("published_at_ts") or ann.get("published_at")
            pub = ""
            if isinstance(ts, (int, float)) and ts > 0:
                pub = datetime.datetime.fromtimestamp(ts).strftime("%Y-%m-%d")
            elif ts:
                pub = str(ts)[:10]
            rows.append([
                ann.get("id") or ann.get("item_id", "-"),
                ann.get("title", "-"),
                cate.get("name", "-") if isinstance(cate, dict) else "-",
                pub or "-",
            ])

        print_table(
            title="公告列表",
            columns=[
                {"header": "ID", "style": "dim"},
                {"header": "标题"},
                {"header": "分类"},
                {"header": "发布日期"},
            ],
            rows=rows,
        )


@announcement_group.command("get")
@click.argument("announcement_id")
def announcement_get(announcement_id: str) -> None:
    """获取公告详情（接受列表中的 ID 或 item_id）."""
    item_id = _resolve_item_id(announcement_id)
    if item_id is None:
        error_exit(f"未找到公告 {announcement_id}，请使用列表中的 ID 或 item_id")
    result = safe_request("GET", f"/api/announcements/{item_id}")
    data = handle_response(result)
    if data:
        cate = data.get("cate") or {}
        ts = data.get("published_at_ts") or data.get("published_at")
        pub = ""
        if isinstance(ts, (int, float)) and ts > 0:
            pub = datetime.datetime.fromtimestamp(ts).strftime("%Y-%m-%d %H:%M")
        elif ts:
            pub = str(ts)
        console.print(f"[bold cyan]{data.get('title', '公告详情')}[/]")
        console.print(f"[dim]分类: {cate.get('name', '-') if isinstance(cate, dict) else '-'} | 发布时间: {pub or '-'}[/]")
        console.print()
        content = data.get("content") or data.get("body")
        if not content and data.get("texts"):
            content = "\n".join(t.get("content", "") for t in data.get("texts", []) if t.get("content"))
        console.print(content or "暂无内容")
