"""蓝图库社区命令."""

import click

from ..client import client
from ..utils import console, print_table, print_key_value, handle_response, safe_request


@click.group(name="blueprint")
def blueprint_group() -> None:
    """蓝图库社区功能."""
    pass


@blueprint_group.command("search")
@click.argument("keyword", required=False)
@click.option("--tag", "-t", multiple=True, help="按标签筛选（可多次指定）")
@click.option("--author", "-a", help="按作者筛选")
@click.option("--sort", "-s", type=click.Choice(["latest", "popular", "rating"]), default="latest", help="排序方式")
@click.option("--limit", "-l", default=20, help="返回数量")
def blueprint_search(
    keyword: str | None,
    tag: tuple[str, ...],
    author: str | None,
    sort: str,
    limit: int,
) -> None:
    """搜索蓝图."""
    params: dict = {"sort": sort, "limit": limit}
    if keyword:
        params["keyword"] = keyword
    if tag:
        params["tags"] = ",".join(tag)
    if author:
        params["author"] = author

    result = safe_request("GET", "/api/blueprints", params=params)
    data = handle_response(result)
    if data:
        blueprints = data.get("blueprints", data if isinstance(data, list) else [])
        if not blueprints:
            console.print("[dim]未找到蓝图[/]")
            return
        rows = []
        for bp in blueprints:
            rows.append([
                bp.get("id", "-"),
                bp.get("title", "-"),
                bp.get("creator_nickname", bp.get("author", "-")),
                bp.get("like_count", bp.get("likes", 0)),
                bp.get("comment_count", bp.get("comments", 0)),
                str(bp.get("code", "-"))[:20],
            ])
        print_table("蓝图搜索结果", [
            {"header": "ID"}, {"header": "标题"}, {"header": "作者"},
            {"header": "赞"}, {"header": "评论"}, {"header": "蓝图码"}
        ], rows)


@blueprint_group.command("get")
@click.argument("blueprint_id")
def blueprint_get(blueprint_id: str) -> None:
    """获取蓝图详情."""
    result = safe_request("GET", f"/api/blueprints/{blueprint_id}")
    data = handle_response(result)
    if data:
        print_key_value([
            ("标题", data.get("title", "-")),
            ("作者", data.get("creator_nickname", "-")),
            ("点赞数", data.get("like_count", data.get("likes", 0))),
            ("评论数", data.get("comment_count", data.get("comments", 0))),
            ("蓝图码", data.get("code", "-")),
            ("基地区域", data.get("base_region", "-")),
            ("服务器区域", data.get("server_region", "-")),
            ("创建时间", data.get("created_at", "-")),
        ], f"蓝图: {data.get('title', blueprint_id)}")
        if desc := data.get("description"):
            console.print(f"\n[dim]{desc}[/]")


@blueprint_group.command("like")
@click.argument("blueprint_id")
def blueprint_like(blueprint_id: str) -> None:
    """点赞蓝图 (再次调用可取消点赞)."""
    result = safe_request("POST", f"/api/blueprints/{blueprint_id}/like")
    handle_response(result, "点赞成功")


@blueprint_group.command("unlike")
@click.argument("blueprint_id")
def blueprint_unlike(blueprint_id: str) -> None:
    """取消点赞蓝图 (接口为切换操作)."""
    result = safe_request("POST", f"/api/blueprints/{blueprint_id}/like")
    handle_response(result, "取消点赞成功")


@blueprint_group.command("favorite")
@click.argument("blueprint_id")
def blueprint_favorite(blueprint_id: str) -> None:
    """收藏蓝图 (收藏到默认收藏夹)."""
    result = safe_request("POST", f"/api/blueprints/{blueprint_id}/favorite")
    handle_response(result, "收藏成功")


@blueprint_group.command("unfavorite")
@click.argument("blueprint_id")
@click.option("--collection-id", "-c", required=True, help="收藏夹 ID (必填)")
def blueprint_unfavorite(blueprint_id: str, collection_id: str) -> None:
    """取消收藏蓝图 (需指定收藏夹 ID)."""
    result = safe_request("DELETE", 
        f"/api/blueprints/{blueprint_id}/favorite",
        params={"collection_id": collection_id},
    )
    handle_response(result, "取消收藏成功")


@blueprint_group.command("comment")
@click.argument("blueprint_id")
@click.option("--content", "-c", prompt=True, help="评论内容")
@click.option("--cap-token", "cap_token", help="人机验证 Token (通过 API 平台验证码流程获取)")
def blueprint_comment(blueprint_id: str, content: str, cap_token: str | None) -> None:
    """评论蓝图 (需要人机验证 Token)."""
    payload: dict = {"content": content}
    if cap_token:
        payload["cap_token"] = cap_token
    result = safe_request("POST", f"/api/blueprints/{blueprint_id}/comments", json=payload)
    handle_response(result, "评论成功")


@blueprint_group.command("publish")
@click.option("--title", "-t", prompt=True, help="蓝图标题")
@click.option("--description", "-d", prompt=True, help="蓝图描述")
@click.option("--code", "-c", "blueprint_code", prompt=True, help="蓝图码")
@click.option("--base-region", "base_region", help="基地区域")
@click.option("--server-region", "server_region", help="服务器区域")
def blueprint_publish(
    title: str,
    description: str,
    blueprint_code: str,
    base_region: str | None,
    server_region: str | None,
) -> None:
    """发布蓝图."""
    payload: dict = {"title": title, "description": description, "blueprint_code": blueprint_code}
    if base_region:
        payload["base_region"] = base_region
    if server_region:
        payload["server_region"] = server_region

    result = safe_request("POST", "/api/blueprints", json=payload)
    handle_response(result, "蓝图发布成功")
