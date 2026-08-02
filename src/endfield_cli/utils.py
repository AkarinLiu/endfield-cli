"""公用工具函数."""

from typing import Any

import httpx
from rich.console import Console
from rich.table import Table
from rich.text import Text

console = Console()


def safe_request(method: str, path: str, **kwargs: Any) -> dict[str, Any]:
    """发起 API 请求，对认证/权限错误给出友好提示."""
    from .client import client
    try:
        return client.request(method, path, **kwargs)
    except httpx.HTTPStatusError as e:
        status = e.response.status_code
        # 读取 API 返回的具体错误信息（如 "缺少 framework_token"）
        api_message = ""
        try:
            body = e.response.json()
            api_message = str(body.get("message", ""))
        except Exception:
            pass
        detail = f" — {api_message}" if api_message else ""

        if status == 401:
            console.print(f"[yellow]⚠[/] 当前认证凭证无法访问该接口 (HTTP 401){detail}")
            console.print("[dim]   请确认凭证有效: endfield auth status 查看状态[/]")
            if "framework" in api_message.lower():
                console.print("[dim]   Framework Token 过期时可自动重新获取: endfield auth framework --authorize[/]")
                console.print("[dim]   或森空岛扫码兜底: endfield auth framework --qr[/]")
        elif status == 403:
            console.print(f"[yellow]⚠[/] 该接口需要更高级别权限 (HTTP 403){detail}")
            console.print("[dim]   游戏数据接口需 Framework Token: endfield auth framework[/]")
            console.print("[dim]   社区写操作需有效 API Key / JWT[/]")
        elif status == 400:
            console.print(f"[yellow]⚠[/] 请求参数不完整或无效 (HTTP 400){detail}")
            if "framework_token" in api_message.lower() or "framework-token" in api_message.lower():
                console.print("[dim]   此接口需要 Framework Token (游戏凭证) 才能访问[/]")
                console.print("[dim]   请通过 森空岛 获取后配置: endfield auth framework[/]")
            else:
                console.print("[dim]   请检查命令参数，或运行 endfield <command> --help 查看用法[/]")
        else:
            console.print(f"[red]✗[/] HTTP {status}: {e}")
        raise SystemExit(1)


def handle_response(result: dict[str, Any], success_msg: str = "") -> None:
    """统一处理 API 响应."""
    code = result.get("code", -1)
    message = result.get("message", "未知错误")
    data = result.get("data")

    if code == 0:
        if success_msg:
            console.print(f"[green]✓[/] {success_msg}")
        if data is not None:
            return data
        return None
    else:
        console.print(f"[red]✗[/] 错误 ({code}): {message}")
        return None


def print_table(
    title: str,
    columns: list[dict[str, Any]],
    rows: list[list[Any]],
) -> None:
    """使用 Rich 打印表格."""
    table = Table(title=title, title_style="bold cyan")
    for col in columns:
        table.add_column(
            col.get("header", ""),
            style=col.get("style", ""),
            no_wrap=col.get("no_wrap", False),
        )
    for row in rows:
        table.add_row(*[str(cell) if cell is not None else "-" for cell in row])
    console.print(table)


def print_key_value(items: list[tuple[str, Any]], title: str = "") -> None:
    """使用 Rich 打印键值对."""
    if title:
        console.print(f"[bold cyan]{title}[/]")
    for key, value in items:
        console.print(f"  [dim]{key}:[/] {value}")


def error_exit(msg: str, code: int = 1) -> None:
    """打印错误并退出."""
    console.print(f"[red]错误:[/] {msg}")
    raise SystemExit(code)


def success(msg: str) -> None:
    """打印成功消息."""
    console.print(f"[green]✓[/] {msg}")


def info(msg: str) -> None:
    """打印信息."""
    console.print(f"[blue]ℹ[/] {msg}")


def warn(msg: str) -> None:
    """打印警告."""
    console.print(f"[yellow]⚠[/] {msg}")
