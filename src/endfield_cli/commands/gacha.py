"""抽卡统计命令.

- sync:     同步/监控个人抽卡记录
- stats:    个人抽卡统计总览（含水位）
- records:  详细抽卡记录（分页/过滤/导出）
- analysis: 深度分析（出货间隔、卡池水位、欧非评级）
- global:   全服抽卡统计
- pool:     可模拟卡池列表
- simulate: 模拟抽卡
"""

from __future__ import annotations

import csv
import io
import json
import time
from datetime import datetime
from typing import Any

import click

from ..client import client
from ..utils import (
    console,
    error_exit,
    handle_response,
    print_key_value,
    print_table,
    safe_request,
)

# ============ 常量 ============

POOL_NAMES = {
    "limited_char": "限定角色",
    "standard_char": "常驻角色",
    "weapon": "武器",
    "beginner_char": "新手",
    "joint_char": "联合角色",
}

# 短名 → 卡池类型 key
POOL_ALIASES = {
    "limited": "limited_char",
    "standard": "standard_char",
    "weapon": "weapon",
    "beginner": "beginner_char",
    "joint": "joint_char",
}

POOL_FILTERS = tuple(POOL_NAMES.keys())

STAR_STYLE = {6: "yellow", 5: "magenta", 4: "cyan", 3: "blue", 2: "dim", 1: "dim"}
STAR_LABEL = {6: "6★", 5: "5★", 4: "4★", 3: "3★", 2: "2★", 1: "1★"}

RECORDS_PAGE_SIZE = 500

# ============ 公共辅助函数 ============


def _require_framework() -> None:
    """确保存在有效的 Framework Token；缺失/过期时自动通过协议终端授权获取."""
    from .auth import ensure_framework_token

    ensure_framework_token()


def _fmt_ts(ts: Any, with_seconds: bool = False) -> str:
    """时间戳 → 本地时间字符串，兼容毫秒时间戳与 ISO 时间."""
    if ts is None:
        return "-"
    fmt = "%Y-%m-%d %H:%M:%S" if with_seconds else "%Y-%m-%d %H:%M"
    s = str(ts)
    # ISO 时间
    try:
        if "T" in s:
            return datetime.fromisoformat(s.replace("Z", "+00:00")).astimezone().strftime(fmt)
    except (ValueError, TypeError):
        pass
    # 毫秒时间戳
    try:
        ms = int(s)
        if ms > 1_000_000_000_000:
            ms //= 1000
        return datetime.fromtimestamp(ms).strftime(fmt)
    except (ValueError, TypeError, OverflowError, OSError):
        return s


def _pool_label(key: str) -> str:
    """卡池类型 key → 中文名."""
    return POOL_NAMES.get(key, key)


def _pool_category(pool_id: str) -> str:
    """根据 pool_id 推断卡池类型 key（记录接口不返回 pool_type）."""
    pid = pool_id or ""
    if pid.startswith("special_"):
        return "limited_char"
    if pid.startswith(("weponbox_", "weaponbox_")):
        return "weapon"
    if pid == "standard":
        return "standard_char"
    if pid == "beginner":
        return "beginner_char"
    return pid


def _match_pool(rec: dict, pool_filter: str | None) -> bool:
    """记录是否匹配卡池过滤条件（类型短名/类型 key 或卡池名称关键字）."""
    f = (pool_filter or "").strip().lower()
    if not f:
        return True
    canonical = POOL_ALIASES.get(f, f)
    if canonical in POOL_FILTERS:
        return _pool_category(rec.get("pool_id") or "") == canonical
    return f in (rec.get("pool_name") or "").lower()


def _rec_sort_key(rec: dict) -> tuple[int, int]:
    """记录排序键：时间升序 → 序号升序."""
    try:
        t = int(rec.get("gacha_ts") or 0)
    except (ValueError, TypeError):
        t = 0
    try:
        seq = int(rec.get("seq_id") or 0)
    except (ValueError, TypeError):
        seq = 0
    return (t, seq)


def _records_asc(records: list[dict]) -> list[dict]:
    """按时间升序（旧 → 新）排序."""
    return sorted(records, key=_rec_sort_key)


def _fetch_records_page(page: int = 1, limit: int = RECORDS_PAGE_SIZE) -> dict[str, Any]:
    """拉取一页抽卡记录."""
    data = handle_response(
        safe_request("GET", "/api/endfield/gacha/records", params={"page": page, "limit": limit})
    ) or {}
    return data


def _fetch_all_records(pool_filter: str | None = None) -> list[dict]:
    """分页拉取全部抽卡记录，返回时间升序列表.

    注意：API 的 pool_type 参数当前不生效，卡池过滤在本地完成。
    """
    first = _fetch_records_page(1, RECORDS_PAGE_SIZE)
    pages = int(first.get("pages") or 1)
    records: list[dict] = list(first.get("records") or [])
    for page in range(2, pages + 1):
        data = _fetch_records_page(page, RECORDS_PAGE_SIZE)
        records.extend(data.get("records") or [])
    if pool_filter:
        records = [r for r in records if _match_pool(r, pool_filter)]
    return _records_asc(records)


def _star_distribution(records: list[dict]) -> dict[int, int]:
    """稀有度分布 {star: count}."""
    dist: dict[int, int] = {}
    for rec in records:
        star = int(rec.get("rarity") or 0)
        dist[star] = dist.get(star, 0) + 1
    return dist


def _star_text(star: int) -> str:
    """带颜色的星级文本."""
    style = STAR_STYLE.get(star, "white")
    text = STAR_LABEL.get(star, f"{star}★")
    return f"[{style}]{text}[/]"


def _pity_analysis(records: list[dict], rarity: int = 6) -> tuple[list[dict], int]:
    """分析出货间隔.

    传入时间升序记录，返回 (出货历史, 当前水位)：
    - 出货历史每项: {pull_no, rec, gap}，gap 为距上次出货的抽数（含本次）
    - 当前水位: 距上次出货已抽的抽数（从未出货则为总抽数）
    rarity >= 该值即视为出货（如 rarity=5 表示 5 星及以上）。
    """
    history: list[dict] = []
    since = 0
    for pull_no, rec in enumerate(records, start=1):
        since += 1
        if int(rec.get("rarity") or 0) >= rarity:
            history.append({"pull_no": pull_no, "rec": rec, "gap": since})
            since = 0
    return history, since


def _sync_status() -> dict[str, Any]:
    """查询抽卡同步状态."""
    return handle_response(safe_request("GET", "/api/endfield/gacha/sync/status")) or {}


def _print_sync_status(status: dict[str, Any]) -> None:
    """打印同步状态详情."""
    stage_map = {
        "pending": "排队中",
        "running": "同步中",
        "completed": "已完成",
        "failed": "失败",
        "error": "失败",
        "cancelled": "已取消",
    }
    label = stage_map.get(status.get("status"), status.get("status", "-"))
    items = [
        ("状态", label),
        ("进度", f"{status.get('progress', '-')}%"),
        ("已发现记录", status.get("records_found", "-")),
        ("新增记录", status.get("new_records", "-")),
        ("卡池进度", f"{status.get('completed_pools', '-')}/{status.get('total_pools', '-')}"),
        ("角色 ID", status.get("role_id", "-")),
        ("服务器", status.get("server_id", "-")),
        ("开始时间", _fmt_ts(status.get("started_at"), with_seconds=True)),
        ("更新时间", _fmt_ts(status.get("updated_at"), with_seconds=True)),
        ("耗时", f"{float(status.get('elapsed_seconds') or 0):.1f}s"),
    ]
    if status.get("message"):
        items.append(("消息", status.get("message")))
    if status.get("error"):
        items.append(("错误", f"[red]{status.get('error')}[/]"))
    print_key_value(items, "抽卡同步状态")


def _watch_sync(timeout: int) -> None:
    """轮询同步状态直至完成."""
    deadline = time.monotonic() + timeout
    done_states = {"completed", "failed", "error", "cancelled"}
    last_progress = -1
    console.print("[dim]等待同步完成 (Ctrl+C 退出)...[/]")
    try:
        while time.monotonic() < deadline:
            status = _sync_status()
            progress = int(status.get("progress") or 0)
            if progress != last_progress:
                console.print(f"[dim]  进度 {progress}%[/] {status.get('message', '')}")
                last_progress = progress
            if status.get("status") in done_states:
                console.print()
                _print_sync_status(status)
                return
            time.sleep(3)
        console.print("[yellow]⚠[/] 等待超时，可用 [cyan]endfield gacha sync --status[/] 查看最新状态")
    except KeyboardInterrupt:
        console.print("\n[dim]已停止等待，同步仍在后台进行: endfield gacha sync --status[/]")


def _print_pool_pity_table(records: list[dict]) -> None:
    """各卡池水位明细表."""
    rows = []
    for key in POOL_FILTERS:
        pool_records = [r for r in records if _pool_category(r.get("pool_id") or "") == key]
        if not pool_records:
            continue
        pt = len(pool_records)
        p6 = sum(1 for r in pool_records if int(r.get("rarity") or 0) == 6)
        p5 = sum(1 for r in pool_records if int(r.get("rarity") or 0) == 5)
        history, current = _pity_analysis(pool_records, 6)
        gaps = [h["gap"] for h in history]
        worst = max(gaps) if gaps else "-"
        rate = f"{p6 / pt:.2%}" if pt else "-"
        rows.append([_pool_label(key), pt, p6, p5, rate, current, worst])
    if rows:
        print_table("各卡池水位", [
            {"header": "卡池"}, {"header": "抽数"}, {"header": "6星"}, {"header": "5星"},
            {"header": "6星率"}, {"header": "当前水位"}, {"header": "最长间隔"},
        ], rows)


def _luck_label(ratio: float) -> str:
    """根据 平均6星抽数 / 全服平均 比值给出欧非评价."""
    if ratio <= 0.6:
        return "欧皇"
    if ratio <= 0.85:
        return "偏欧"
    if ratio <= 1.15:
        return "普通"
    if ratio <= 1.4:
        return "偏非"
    return "非酋"


def _export_records(records: list[dict], fmt: str, output: str | None) -> None:
    """导出抽卡记录 (json/csv)."""
    if fmt == "json":
        text = json.dumps({"count": len(records), "records": records}, ensure_ascii=False, indent=2)
    else:
        buf = io.StringIO()
        writer = csv.writer(buf)
        writer.writerow([
            "seq_id", "gacha_time", "char_id", "char_name", "rarity",
            "pool_id", "pool_name", "is_new", "is_free",
        ])
        for r in records:
            writer.writerow([
                r.get("seq_id", ""),
                _fmt_ts(r.get("gacha_ts"), with_seconds=True),
                r.get("char_id", ""),
                r.get("char_name", ""),
                r.get("rarity", ""),
                r.get("pool_id", ""),
                r.get("pool_name", ""),
                r.get("is_new", ""),
                r.get("is_free", ""),
            ])
        text = buf.getvalue()
    if output:
        with open(output, "w", encoding="utf-8") as f:
            f.write(text)
        console.print(f"[green]✓[/] 已导出 {len(records)} 条记录到 [cyan]{output}[/]")
    else:
        click.echo(text.rstrip("\n"))


def _print_records_table(records: list[dict], summary: bool) -> None:
    """打印详细抽卡记录表."""
    rows = []
    for rec in records:
        status = []
        if rec.get("is_new"):
            status.append("新")
        if rec.get("is_free"):
            status.append("免费")
        rows.append([
            _fmt_ts(rec.get("gacha_ts"), with_seconds=True),
            rec.get("char_name", "-"),
            _star_text(int(rec.get("rarity") or 0)),
            f"{_pool_label(_pool_category(rec.get('pool_id') or ''))}·{rec.get('pool_name', '-')}",
            "·".join(status) or "-",
            rec.get("seq_id", "-"),
        ])
    print_table("抽卡记录", [
        {"header": "时间"}, {"header": "角色"}, {"header": "稀有度"},
        {"header": "卡池"}, {"header": "状态"}, {"header": "序号"},
    ], rows)
    if summary:
        dist = _star_distribution(records)
        parts = [f"{_star_text(s)}: {dist.get(s, 0)}" for s in sorted(dist, reverse=True)]
        console.print(f"[dim]共 {len(records)} 条 — {' | '.join(parts)}[/]")


# ============ 命令组 ============


@click.group(name="gacha")
def gacha_group() -> None:
    """抽卡统计与分析."""
    pass


@gacha_group.command("sync")
@click.option("--uid", "-u", help="游戏 UID（可省略，使用已绑定的账号）")
@click.option("--status", "show_status", is_flag=True, help="仅查看当前同步状态")
@click.option("--watch", is_flag=True, help="触发同步并轮询等待完成")
@click.option("--timeout", type=click.IntRange(1), default=600, help="--watch 最长等待秒数（默认 600）")
def gacha_sync(uid: str | None, show_status: bool, watch: bool, timeout: int) -> None:
    """同步个人抽卡记录 (自动获取游戏凭证)."""
    _require_framework()
    if show_status:
        _print_sync_status(_sync_status())
        return

    payload: dict = {}
    if uid:
        payload["account_uid"] = uid
    result = safe_request("POST", "/api/endfield/gacha/fetch", json=payload)
    data = handle_response(result, "抽卡记录同步已触发（后台异步执行）")
    if data:
        # 响应中的账号位于 data.target（game_uid/nickname/server_name）
        target = data.get("target") or {}
        account = (
            uid
            or target.get("game_uid")
            or target.get("role_id")
            or "-"
        )
        nickname = target.get("nickname") or ""
        server = target.get("server_name") or target.get("channel_name") or ""
        account_label = f"{nickname} (UID {account})" if nickname and account != "-" else account
        print_key_value([
            ("任务状态", data.get("status", "-")),
            ("账号", account_label),
            ("服务器", server or "-"),
        ], "同步任务")
        if account == "-":
            console.print("[yellow]⚠[/] 未解析到同步账号，同步可能无法取数")
            console.print("    [dim]可指定游戏 UID: endfield gacha sync --uid <游戏UID>[/]")
        else:
            console.print("[dim]   同步在后台异步执行，可查看进度: endfield gacha sync --status[/]")
            console.print("[dim]   或等待完成: endfield gacha sync --watch[/]")

    if watch:
        _watch_sync(timeout)


@gacha_group.command("stats")
@click.option("--uid", "-u", help="游戏 UID")
@click.option("--pool", "-p", help="卡池过滤（类型: limited/standard/weapon/beginner/joint）")
def gacha_stats(uid: str | None, pool: str | None) -> None:
    """查看个人抽卡统计与水位 (自动获取游戏凭证)."""
    _require_framework()
    params = {}
    if uid:
        params["account_uid"] = uid
    if pool:
        params["pool_type"] = pool
    result = safe_request("GET", "/api/endfield/gacha/stats", params=params)
    data = handle_response(result)
    if not data:
        return
    stats = data.get("stats", data)
    user = data.get("user_info", {})
    total = stats.get("total_count", 0)
    s6 = stats.get("star6_count", 0)
    s5 = stats.get("star5_count", 0)
    rate = s6 / total if total else 0
    avg = round(total / s6, 1) if s6 else "-"
    nick = user.get("nickname") or ""
    print_key_value([
        ("总计抽数", total),
        ("6星数量", s6),
        ("5星数量", s5),
        ("4星数量", stats.get("star4_count", 0)),
        ("6星概率", f"{rate:.2%}" if total else "-"),
        ("平均6星抽数", avg),
        ("最后同步", _fmt_ts(data.get("last_fetch"), with_seconds=True)),
    ], f"抽卡统计{nick and f' ({nick})' or ''}")

    api_pools = data.get("pool_stats") or {}
    if api_pools:
        rows = []
        for key, p in api_pools.items():
            if not isinstance(p, dict):
                continue
            pt = p.get("total", 0)
            p6 = p.get("star6", 0)
            pr = p6 / pt if pt else 0
            rows.append([
                _pool_label(key), pt, p6, p.get("star5", 0), f"{pr:.2%}" if pt else "-",
            ])
        if rows:
            print_table("卡池明细", [
                {"header": "卡池"}, {"header": "抽数"},
                {"header": "6星"}, {"header": "5星"}, {"header": "6星率"},
            ], rows)

    # 本地水位分析（基于全部记录）
    try:
        records = _fetch_all_records(pool)
    except SystemExit:
        return
    if not records:
        return
    console.print()
    history, current = _pity_analysis(records, 6)
    p6 = sum(1 for r in records if int(r.get("rarity") or 0) == 6)
    avg6 = round(len(records) / p6, 1) if p6 else "-"
    print_key_value([
        ("当前水位", f"[bold]{current}[/] 抽未出6星"),
        ("平均6星抽数", f"[bold]{avg6}[/]"),
    ], "水位信息")
    if history:
        recent = history[-5:]
        rows = []
        for h in recent:
            rec = h["rec"]
            rows.append([
                _fmt_ts(rec.get("gacha_ts"), with_seconds=True),
                rec.get("char_name", "-"),
                _star_text(int(rec.get("rarity") or 0)),
                h["gap"],
                rec.get("pool_name", "-"),
            ])
        print_table("最近 5 次 6 星出货", [
            {"header": "时间"}, {"header": "角色"}, {"header": "稀有度"},
            {"header": "间隔(抽)"}, {"header": "卡池"},
        ], rows)
    _print_pool_pity_table(records)


@gacha_group.command("records")
@click.option("--pool", "-p", "pool_filter", help="卡池过滤（类型: limited/standard/weapon/beginner/joint，或卡池名称关键字）")
@click.option("--rarity", "-r", type=click.IntRange(1, 6), help="仅显示指定稀有度 (1-6)")
@click.option("--page", "-P", type=click.IntRange(1), default=1, help="页码（默认 1）")
@click.option("--limit", "-n", type=click.IntRange(1, RECORDS_PAGE_SIZE), default=20, help="每页条数（默认 20，最大 500）")
@click.option("--all", "all_pages", is_flag=True, help="拉取全部记录并展示（含稀有度分布统计）")
@click.option("--sort", "sort_order", type=click.Choice(["desc", "asc"]), default="desc", help="排序（desc=最新在前，默认）")
@click.option("--format", "fmt", type=click.Choice(["table", "json", "csv"]), default="table", help="输出格式")
@click.option("--output", "-o", help="导出到文件（需与 --format json/csv 配合）")
def gacha_records(
    pool_filter: str | None,
    rarity: int | None,
    page: int,
    limit: int,
    all_pages: bool,
    sort_order: str,
    fmt: str,
    output: str | None,
) -> None:
    """查看详细抽卡记录：时间、角色、稀有度、卡池、新获得/免费 (自动获取游戏凭证)."""
    _require_framework()
    if output and fmt == "table":
        error_exit("--output 需与 --format json/csv 配合使用")

    if all_pages or fmt != "table" or pool_filter or rarity:
        # 带过滤条件时需要全量拉取（API 不支持服务端过滤）
        records = _fetch_all_records(pool_filter)
        if rarity:
            records = [r for r in records if int(r.get("rarity") or 0) == rarity]
        records = _records_asc(records)
        if fmt != "table":
            _export_records(records, fmt, output)
            return
        if sort_order == "desc":
            records = records[::-1]
        if pool_filter or rarity:
            console.print(f"[dim]过滤条件需全量拉取，命中 {len(records)} 条[/]")
        _print_records_table(records, summary=True)
    else:
        data = _fetch_records_page(page, limit)
        records = list(data.get("records") or [])
        if pool_filter:
            records = [r for r in records if _match_pool(r, pool_filter)]
        if rarity:
            records = [r for r in records if int(r.get("rarity") or 0) == rarity]
        records = _records_asc(records)
        if sort_order == "desc":
            records = records[::-1]
        total_pages = int(data.get("pages") or 1)
        console.print(
            f"[bold cyan]抽卡记录[/] [dim](第 {page}/{total_pages} 页 · 每页 {limit} 条 · 过滤后 {len(records)} 条)[/]"
        )
        _print_records_table(records, summary=False)
        if page < total_pages:
            console.print(f"[dim]  还有更多: endfield gacha records --page {page + 1}[/]")


@gacha_group.command("analysis")
@click.option("--pool", "-p", "pool_filter", help="卡池过滤（类型: limited/standard/weapon/beginner/joint，或卡池名称关键字）")
@click.option("--rarity", "-r", type=click.Choice(["6", "5"]), default="6", help="出货分析目标稀有度（默认 6）")
@click.option("--show-5star", is_flag=True, help="同时展示 5 星及以上出货历史")
def gacha_analysis(pool_filter: str | None, rarity: str, show_5star: bool) -> None:
    """深度分析抽卡记录：出货间隔、卡池水位、欧非评级 (自动获取游戏凭证)."""
    _require_framework()
    console.print("[dim]正在拉取全部抽卡记录...[/]")
    records = _fetch_all_records(pool_filter)
    if not records:
        console.print("[yellow]⚠[/] 暂无抽卡记录，请先执行: endfield gacha sync")
        return
    _print_analysis(records, int(rarity), show_5star)


def _print_analysis(records: list[dict], target: int, show_5star: bool) -> None:
    """深度分析打印."""
    total = len(records)
    dist = _star_distribution(records)
    s6 = dist.get(6, 0)
    s5 = dist.get(5, 0)
    s4 = dist.get(4, 0)
    s3 = dist.get(3, 0)
    history, current = _pity_analysis(records, target)
    h_count = len(history)
    avg_target = round(total / h_count, 1) if h_count else 0
    target_label = f"{target}星" if target == 6 else "5星及以上"

    # 全服平均 6 星出货率对比
    global_avg: float | None = None
    try:
        gd = handle_response(safe_request("GET", "/api/endfield/gacha/global-stats"))
        if gd:
            gs = gd.get("stats", gd)
            gp, g6 = gs.get("total_pulls", 0), gs.get("star6_total", gs.get("total_six_stars", 0))
            if gp and g6:
                global_avg = round(gp / g6, 1)
    except SystemExit:
        pass

    # 总览
    items = [
        ("总计抽数", total),
        (f"{target_label}出货", h_count),
        ("6星数量", s6),
        ("5星数量", s5),
        ("4星数量", s4),
        ("3星及以下", s3),
        ("6星概率", f"{s6 / total:.2%}" if total else "-"),
        ("5星及以上概率", f"{(s5 + s6) / total:.2%}" if total else "-"),
        (f"平均{target_label}抽数", f"[bold]{avg_target}[/]" if avg_target else "-"),
        ("当前水位", f"[bold]{current}[/] 抽未出{target_label}"),
    ]
    if target == 6 and history:
        gaps = sorted(h["gap"] for h in history)
        items.append(("6星间隔 最欧/最非", f"{gaps[0]} / {gaps[-1]}"))
        items.append(("6星间隔 中位数", gaps[len(gaps) // 2]))
    if global_avg:
        if target == 6 and avg_target:
            ratio = avg_target / global_avg
            items.append(("全服平均6星", f"{global_avg} 抽/个"))
            items.append(("欧非评级", f"[bold]{_luck_label(ratio)}[/] (你的均值/全服均值 = {ratio:.2f})"))
        else:
            items.append(("全服平均6星", f"{global_avg} 抽/个"))
    print_key_value(items, "抽卡分析")

    # 出货历史
    if history:
        rows = []
        for h in history:
            rec = h["rec"]
            gap = h["gap"]
            mark = ""
            if gap > 60:
                mark = " [red]非![/]"
            elif gap <= 20:
                mark = " [green]欧![/]"
            rows.append([
                h["pull_no"],
                _fmt_ts(rec.get("gacha_ts"), with_seconds=True),
                rec.get("char_name", "-"),
                _star_text(int(rec.get("rarity") or 0)),
                f"{gap}{mark}",
                rec.get("pool_name", "-"),
            ])
        print_table(f"{target_label}出货历史（{h_count} 次）", [
            {"header": "#"}, {"header": "时间"}, {"header": "角色"}, {"header": "稀有度"},
            {"header": "间隔(抽)"}, {"header": "卡池"},
        ], rows)

    # 5 星及以上出货历史
    if show_5star:
        h5, _ = _pity_analysis(records, 5)
        rows = []
        for h in h5:
            rec = h["rec"]
            rows.append([
                h["pull_no"],
                _fmt_ts(rec.get("gacha_ts"), with_seconds=True),
                rec.get("char_name", "-"),
                _star_text(int(rec.get("rarity") or 0)),
                h["gap"],
                rec.get("pool_name", "-"),
            ])
        print_table(f"5星及以上出货历史（{len(h5)} 次）", [
            {"header": "#"}, {"header": "时间"}, {"header": "角色"}, {"header": "稀有度"},
            {"header": "间隔(抽)"}, {"header": "卡池"},
        ], rows)

    _print_pool_pity_table(records)


@gacha_group.command("global")
@click.option("--refresh", is_flag=True, help="强制刷新缓存")
@click.option("--pool-period", "pool_period", help="按限定池分期过滤")
def gacha_global(refresh: bool, pool_period: str | None) -> None:
    """查看全服抽卡统计 (公开接口)."""
    params = {}
    if refresh:
        params["refresh"] = "true"
    if pool_period:
        params["pool_period"] = pool_period
    result = safe_request("GET", "/api/endfield/gacha/global-stats", params=params)
    data = handle_response(result)
    if data:
        stats = data.get("stats", data)
        print_key_value([
            ("统计玩家数", stats.get("total_users", 0)),
            ("总计抽数", stats.get("total_pulls", 0)),
            ("6星总数", stats.get("star6_total", stats.get("total_six_stars", "-"))),
            ("数据更新时间", _fmt_ts(data.get("last_update"), with_seconds=True)),
        ], "全服抽卡统计")


@gacha_group.command("pool")
@click.option("--active", is_flag=True, help="仅显示当前可抽卡池")
def gacha_pool(active: bool) -> None:
    """查看可模拟卡池列表."""
    result = safe_request("GET", "/api/endfield/gacha/simulate/pools")
    data = handle_response(result)
    if data:
        pools = data.get("pools", data if isinstance(data, list) else [])
        if active:
            pools = [p for p in pools if p.get("is_active")]
        rows = []
        for p in pools:
            rows.append([
                p.get("pool_name", "-"),
                p.get("pool_type", "-"),
                ", ".join(p.get("up_char_names", []) or []) or "-",
                "进行中" if p.get("is_active") else "已结束",
            ])
        print_table("卡池列表", [
            {"header": "名称"}, {"header": "类型"}, {"header": "UP 角色"}, {"header": "状态"}
        ], rows)


@gacha_group.command("simulate")
@click.option("--pool", "-p", "pool_type", help="卡池类型 (limited/standard/weapon)", default="limited")
@click.option("--count", "-n", type=click.IntRange(1, 10), default=10, help="模拟抽数 (1-10)")
@click.option("--list-pools", is_flag=True, help="先列出可用卡池")
def gacha_simulate(pool_type: str, count: int, list_pools: bool) -> None:
    """模拟抽卡."""
    if list_pools:
        result = safe_request("GET", "/api/endfield/gacha/simulate/pools")
        data = handle_response(result)
        if data:
            pools = data.get("pools", [])
            for p in pools:
                console.print(
                    f"  [cyan]{p.get('pool_type')}[/] {p.get('pool_name', '-')} "
                    f"[dim]UP: {', '.join(p.get('up_char_names', []) or []) or '-'}[/]"
                )
        return

    # 先获取卡池信息以显示 UP 角色名
    pool_name = pool_type
    up_chars: list[str] = []
    try:
        pools_resp = client.get("/api/endfield/gacha/simulate/pools")
        if pools_resp.get("code") == 0:
            for p in (pools_resp.get("data", {}).get("pools") or []):
                if p.get("pool_type") == pool_type:
                    pool_name = p.get("pool_name", pool_type)
                    up_chars = p.get("up_char_names", []) or []
                    break
    except Exception:
        pass

    endpoint = "/api/endfield/gacha/simulate/ten" if count >= 10 else "/api/endfield/gacha/simulate/single"
    result = safe_request("POST", endpoint, json={"pool_type": pool_type})
    data = handle_response(result)
    if data:
        results = data.get("results", [])
        if isinstance(data.get("result"), dict):
            results = [data["result"]]
        console.print(f"[bold cyan]模拟抽卡结果 ({pool_name}, {count}连)[/]")
        if up_chars:
            console.print(f"[dim]UP 角色: {', '.join(up_chars)}[/]")
        stars: dict[int, int] = {}
        for r in results:
            star = int(r.get("rarity") or 0)
            stars[star] = stars.get(star, 0) + 1
            mark = ""
            if r.get("is_up"):
                mark = " [bold]UP![/]"
            elif r.get("is_limited"):
                mark = " [bold]限定[/]"
            console.print(f"  {_star_text(star)}{mark}")
        console.print()
        console.print(
            f"6星: {stars.get(6, 0)} | 5星: {stars.get(5, 0)} | "
            f"4星: {stars.get(4, 0)} | 3星: {stars.get(3, 0)}"
        )
