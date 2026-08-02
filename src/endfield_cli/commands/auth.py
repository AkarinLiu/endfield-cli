"""认证管理命令."""

import base64
import os
import tempfile
import time
import webbrowser
from pathlib import Path

import click
import httpx

from ..client import client
from ..config import config
from ..utils import console, print_key_value, success, error_exit, info


@click.group(name="auth")
def auth_group() -> None:
    """管理 API 认证凭证."""
    pass


@auth_group.command("status")
def auth_status() -> None:
    """查看当前认证状态."""
    mode = config.auth_mode
    mode_display = {
        "anonymous": "匿名访问 (Anonymous Token)",
        "jwt": "JWT 登录 (Access Token)",
        "apikey": "API Key 开发者",
    }

    ft_desc = "未设置"
    if config.framework_token:
        state = _framework_token_state()
        state_label = {
            "valid": "有效",
            "invalid": "已过期，建议重新登录",
            "unknown": "状态未知",
        }.get(state, "状态未知")
        ft_desc = f"已设置 ({state_label})"

    items = [
        ("认证模式", mode_display.get(mode, mode)),
        ("API 地址", config.base_url),
        ("Anonymous Token", "已设置" if config.anonymous_token else "未设置"),
        ("Access Token (JWT)", "已设置" if config.access_token else "未设置"),
        ("API Key", "已设置" if config.api_key else "未设置"),
        ("Framework Token (游戏凭证)", ft_desc),
    ]
    print_key_value(items, "认证状态")


@auth_group.command("anonymous")
@click.option("--token", "-t", prompt=True, hide_input=True, help="Anonymous Token")
def auth_anonymous(token: str) -> None:
    """设置匿名访问凭证."""
    config.anonymous_token = token
    config.auth_mode = "anonymous"
    success("Anonymous Token 已设置，认证模式切换为匿名访问")


@auth_group.command("login")
@click.option("--token", "-t", prompt=True, hide_input=True, help="JWT Access Token")
def auth_login(token: str) -> None:
    """设置 JWT 登录凭证."""
    config.access_token = token
    config.auth_mode = "jwt"
    success("JWT Access Token 已设置，认证模式切换为 JWT 登录")


@auth_group.command("apikey")
@click.option("--key", "-k", prompt=True, hide_input=True, help="API Key")
def auth_apikey(key: str) -> None:
    """设置 API Key 开发者凭证."""
    config.api_key = key
    config.auth_mode = "apikey"
    success("API Key 已设置，认证模式切换为 API Key")


@auth_group.command("framework")
@click.option("--token", "-t", prompt=False, hide_input=True, help="Framework Token (森空岛)")
@click.option("--qr", "qr_mode", is_flag=True, help="通过森空岛 App 扫码登录获取")
@click.option("--force", "-f", is_flag=True, help="跳过有效性检查，强制重新扫码登录")
def auth_framework(token: str | None, qr_mode: bool, force: bool) -> None:
    """设置游戏数据凭证 (Framework Token).

    通过森空岛登录获取，用于查询个人游戏数据。
    两种方式：
      endfield auth framework --qr   森空岛 App 扫码登录（推荐）
      endfield auth framework        直接输入已有 Token
    """
    if qr_mode:
        if not force and _confirm_redundant_login():
            return
        token = _framework_via_qr()
    if not token:
        token = click.prompt("Framework Token (森空岛)", hide_input=True)
    config.framework_token = token
    success("Framework Token 已设置")
    console.print(f"  [dim]Token:[/] {token[:12]}...{token[-6:] if len(token) > 18 else ''}")


def _framework_token_state() -> str:
    """校验已保存的 Framework Token 状态.

    返回: "valid"（有效） / "invalid"（已过期或失效） / "unknown"（无法判断）.
    """
    if not config.framework_token:
        return "invalid"
    try:
        resp = client.request("GET", "/api/endfield/user", timeout=5.0)
        if resp.get("code") == 0:
            return "valid"
    except httpx.HTTPStatusError as e:
        try:
            body = e.response.json()
        except Exception:
            body = {}
        # 40301 = 无效的 Framework Token 或会话已过期，需要重新登录
        if e.response.status_code == 403 and body.get("code") == 40301:
            return "invalid"
    except httpx.RequestError:
        pass
    return "unknown"


def _confirm_redundant_login() -> bool:
    """已保存的 Framework Token 仍有效时，提示重复扫码登录的影响.

    网页版控制台与 CLI 共用同一森空岛账号时，平台上同一账号仅保留一份
    有效凭证；重复扫码登录会签发新 token 并使旧 token（如网页版正在使用
    的凭证）失效。因此在 token 仍有效时先询问用户，避免无谓顶掉网页版登录。

    Returns True 表示用户选择取消（保留现有凭证）。
    """
    if not config.framework_token:
        return False
    state = _framework_token_state()
    if state == "valid":
        console.print("[yellow]⚠[/] 当前已保存的 Framework Token 仍然有效")
        console.print("    [dim]同一个森空岛账号在同一时间仅保留一份有效凭证，重新扫码登录[/]")
        console.print("    [dim]会使 网页版控制台 等其他设备上该账号的凭证失效[/]")
        if not click.confirm("仍然继续重新扫码登录？", default=False):
            info("已取消，继续使用现有 Framework Token")
            return True
    elif state == "invalid":
        console.print("[dim]已保存的 Framework Token 已过期或失效，将重新扫码登录[/]")
    return False


def _framework_via_qr() -> str:
    """森空岛扫码登录流程，返回最终的 framework_token."""
    console.print("[bold cyan]森空岛扫码登录[/]")
    console.print("  1. 正在获取二维码...")
    resp = client.get("/login/endfield/qr")
    if resp.get("code") != 0:
        error_exit(f"获取二维码失败: {resp.get('message')}")
    data = resp.get("data") or {}
    ft = data.get("framework_token")
    scan_id = data.get("scan_id")
    qr_uri = data.get("qrcode", "")
    expire_ms = data.get("expire", 0)
    if not ft or not qr_uri:
        error_exit("二维码响应缺少必要字段")

    # 保存并打开二维码图片
    img_path = Path(tempfile.gettempdir()) / f"endfield_qr_{int(time.time())}.png"
    try:
        b64 = qr_uri.split(",", 1)[1]
        img_path.write_bytes(base64.b64decode(b64))
    except Exception as e:
        error_exit(f"二维码图片解析失败: {e}")

    console.print(f"  2. 二维码已保存: {img_path}")
    console.print("     [dim]请打开 森空岛 App → 扫一扫 完成登录[/]")
    try:
        os.startfile(str(img_path))  # Windows
    except AttributeError:
        webbrowser.open(img_path.as_uri())

    # 轮询扫码状态
    remaining = max((expire_ms - int(time.time() * 1000)) / 1000, 30)
    deadline = time.time() + remaining
    status = ""
    sdata: dict = {}
    while time.time() < deadline:
        time.sleep(2)
        try:
            sresp = client.get(
                "/login/endfield/qr/status", params={"framework_token": ft}
            )
            sdata = sresp.get("data") or {}
        except Exception:
            continue
        status = sdata.get("status", "")
        msg = sdata.get("msg", "")
        if status == "done":
            break
        elif status in ("expired", "failed"):
            break
        elif status == "scanned":
            console.print("  [green]✓[/] 已扫描，请在手机上确认登录")
        elif status == "authed":
            if msg:
                console.print(f"  [dim]{msg}[/]")
        elif status in ("pending", ""):
            if msg:
                console.print(f"  [dim]状态: {msg}[/]")

    if status != "done":
        console.print(f"[yellow]⚠[/] 登录未完成 (状态: {status or 'pending'})")
        error_exit("二维码已过期或未确认，请重试 endfield auth framework --qr")

    # 确认登录，获取正式 token
    console.print("  3. 正在确认登录...")
    # 与网页版一致：优先使用 status 返回的 framework_token（服务端可能在 done 时轮换令牌）
    confirm_ft = sdata.get("framework_token") or ft
    cresp = client.post(
        "/login/endfield/qr/confirm",
        json={"framework_token": confirm_ft, "scan_id": scan_id},
    )
    if cresp.get("code") != 0:
        error_exit(f"确认登录失败: {cresp.get('message')}")
    cdata = cresp.get("data") or {}
    final_token = cdata.get("framework_token") or confirm_ft
    console.print("  [green]✓[/] 登录成功")
    console.print("  [yellow]⚠[/] 该森空岛账号在 网页版控制台 等其他设备上的旧凭证已失效")
    console.print("     [dim]网页版刷新页面（或重新登录）后即可同步最新凭证[/]")

    # 自动绑定到当前 API Key（幂等操作：重复绑定返回“绑定更新成功”)
    # 绑定记录同步最新 framework_token 后，网页版控制台刷新页面即可复用同一凭证
    roles = cdata.get("available_roles") or []
    if config.api_key and roles:
        skland_uid = roles[0].get("skland_uid")
        if skland_uid:
            try:
                bresp = client.post(
                    "/api/v1/bindings",
                    json={
                        "framework_token": final_token,
                        "user_identifier": f"skland_{skland_uid}",
                    },
                )
            except httpx.HTTPStatusError as e:
                bresp = {"code": e.response.status_code, "message": "绑定请求失败"}
            if bresp.get("code") == 0:
                bdata = bresp.get("data") or {}
                nick = bdata.get("nickname") or roles[0].get("nickname", skland_uid)
                console.print(f"  [green]✓[/] 已绑定账号: {nick} [dim](网页版刷新后同步最新凭证)[/]")
            else:
                console.print(f"[yellow]⚠[/] 自动绑定失败: {bresp.get('message')}")
                console.print("[dim]   不影响 Token 保存；可稍后重试本命令或手动绑定[/]")
    elif roles:
        console.print("[dim]   未配置 API Key，跳过自动绑定（仅保存 Token）[/]")
    try:
        img_path.unlink(missing_ok=True)
    except OSError:
        pass
    return final_token


@auth_group.command("switch")
@click.argument("mode", type=click.Choice(["anonymous", "jwt", "apikey"]))
def auth_switch(mode: str) -> None:
    """切换认证模式."""
    config.auth_mode = mode
    mode_names = {"anonymous": "匿名访问", "jwt": "JWT 登录", "apikey": "API Key"}
    success(f"已切换为 {mode_names[mode]} 模式")


@auth_group.command("clear")
@click.option("--force", "-f", is_flag=True, help="跳过确认")
def auth_clear(force: bool) -> None:
    """清除所有凭证."""
    if not force:
        click.confirm("确定要清除所有认证凭证吗？", abort=True)
    config.clear_all()
    success("所有凭证已清除")
