"""订阅计划命令."""

import httpx
import click

from ..client import client
from ..utils import console, print_table, print_key_value, handle_response


def _safe_request(method: str, path: str, **kwargs):
    """请求真实 API；对 401/403 给出友好提示."""
    try:
        return client.request(method, path, **kwargs)
    except httpx.HTTPStatusError as e:
        status = e.response.status_code
        if status == 401:
            console.print("[yellow]⚠[/] 当前认证凭证无法访问该接口 (HTTP 401)")
            console.print("[dim]   请确认 API Key 有效: endfield auth apikey 重新配置[/]")
            console.print("[dim]   或使用 JWT 登录: endfield auth login[/]")
        elif status == 403:
            console.print("[yellow]⚠[/] 该接口需要更高级别的订阅计划 (HTTP 403)")
        else:
            console.print(f"[red]✗[/] HTTP {status}: {e}")
        raise SystemExit(1)


@click.group(name="subscription")
def subscription_group() -> None:
    """查询订阅计划和配额信息."""
    pass


@subscription_group.command("plans")
def subscription_plans() -> None:
    """查看订阅计划."""
    result = client.get("/api/v1/subscription/plans")
    data = handle_response(result)
    if data:
        plans = data.get("plans", [])
        rows = []
        for p in plans:
            price = f"¥{p.get('monthly_price', 0)}/月" if p.get("monthly_price") else "免费"
            rows.append([
                p.get("name", "-"),
                p.get("description", "-"),
                price,
                str(p.get("rate_limit", "-")),
                str(p.get("daily_quota", "-")),
                str(p.get("monthly_quota", "-")),
            ])
        print_table("订阅计划", [
            {"header": "计划"}, {"header": "说明"}, {"header": "价格"},
            {"header": "速率限制"}, {"header": "日配额"}, {"header": "月配额"}
        ], rows)
        for pack in data.get("quota_packs", []):
            console.print(f"[dim]量包: {pack.get('name', '-')} ¥{pack.get('price', '-')}[/]")
    else:
        # Fallback: show known plans from docs
        console.print("[bold cyan]订阅计划 (来自文档)[/]")
        rows = [
            ["Free", "免费", "300 次/分钟", "10,000", "30,000"],
            ["Pro", "¥9/月 | ¥90/年", "600 次/分钟", "50,000", "1,000,000"],
            ["Plus", "¥15/月 | ¥150/年", "无限制", "无限制", "无限制"],
        ]
        print_table("订阅计划", [
            {"header": "计划"}, {"header": "价格"}, {"header": "速率限制"}, {"header": "日配额"}, {"header": "月配额"}
        ], rows)

    console.print()
    console.print("[dim]签到可免费获得额外配额，签到配额可访问 Pro 级接口。[/]")


@subscription_group.command("status")
def subscription_status() -> None:
    """查看当前订阅与配额状态 (需有效 API Key / JWT)."""
    result = _safe_request("GET", "/api/v1/subscription/status")
    data = handle_response(result)
    if data:
        plan = data.get("plan", {})
        print_key_value([
            ("当前计划", plan.get("name", data.get("plan_name", "-")) if isinstance(plan, dict) else plan),
            ("计划级别", plan.get("access_level", "-") if isinstance(plan, dict) else "-"),
            ("速率限制", f"{plan.get('rate_limit', '-')} 次/分钟" if isinstance(plan, dict) else "-"),
            ("今日已用配额", data.get("daily_used", data.get("today_used", "-"))),
            ("今日配额", data.get("daily_quota", data.get("today_quota", "-"))),
            ("本月已用配额", data.get("monthly_used", "-")),
            ("本月配额", data.get("monthly_quota", "-")),
        ], "订阅状态")


@subscription_group.command("signin")
def subscription_signin() -> None:
    """查看 API 平台签到状态 (签到需在 Web 控制台完成人机验证)."""
    result = _safe_request("GET", "/api/v1/subscription/checkin/status")
    data = handle_response(result)
    if data:
        print_key_value([
            ("今日是否已签到", "是" if data.get("checked_in_today", data.get("checked_in")) else "否"),
            ("本月签到天数", data.get("monthly_checked_days", data.get("month_days", "-"))),
            ("本月签到配额", data.get("monthly_signin_quota", data.get("signin_quota", "-"))),
        ], "签到状态")
        if not data.get("checked_in_today", data.get("checked_in")):
            console.print()
            console.print("[yellow]⚠[/] 平台签到需要人机验证 (PoW + CAPTCHA)，请到 Web 控制台完成:")
            console.print("[dim]  https://end.shallow.ink/dashboard[/]")
