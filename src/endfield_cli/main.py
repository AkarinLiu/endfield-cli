"""Endfield CLI — 终末地协议终端命令行工具集.

用法:
    endfield auth status          查看认证状态
    endfield auth login           设置 JWT 登录凭证
    endfield auth apikey          设置 API Key
    endfield auth anonymous       设置匿名访问
    endfield auth framework       设置游戏数据凭证 (--authorize 网页授权 / --qr 扫码)

    endfield game character       查询角色
    endfield game weapon          查询武器
    endfield game search          搜索游戏内容

    endfield player info          账号概览
    endfield player chars         现有干员列表
    endfield player char          干员详情
    endfield player weapons       现有武器列表
    endfield player weapon        武器详情

    endfield wiki operator        查询干员
    endfield wiki weapon          查询武器百科
    endfield wiki item            查询物品
    endfield wiki event           查询活动

    endfield blueprint search     搜索蓝图
    endfield blueprint get        获取蓝图详情
    endfield blueprint like       点赞蓝图
    endfield blueprint favorite   收藏蓝图
    endfield blueprint comment    评论蓝图
    endfield blueprint publish    发布蓝图

    endfield gacha sync           同步抽卡记录 (--status/--watch 查看进度)
    endfield gacha stats          个人抽卡统计与水位
    endfield gacha records        详细抽卡记录 (分页/过滤/导出)
    endfield gacha analysis       深度分析 (出货间隔/卡池水位/欧非评级)
    endfield gacha global         全服抽卡统计
    endfield gacha pool           卡池信息
    endfield gacha simulate       模拟抽卡

    endfield announcement list    公告列表
    endfield announcement get     公告详情

    endfield subscription plans   订阅计划
    endfield subscription status  配额状态
    endfield subscription signin  平台签到
"""

import click

from .commands import (
    auth,
    announcement,
    game,
    player,
    wiki,
    blueprint,
    gacha,
    subscription,
)
from .config import config
from .utils import console


@click.group()
@click.version_option(version="0.3.0", prog_name="endfield-cli")
@click.option("--base-url", envvar="ENDFIELD_BASE_URL", help="API 基础地址")
def main(base_url: str | None) -> None:
    """终末地协议终端 CLI — Endfield API 命令行工具集.

    提供游戏数据查询、Wiki 百科、蓝图库社区、抽卡统计等功能。
    API 文档: https://end-docs.shallow.ink
    """
    if base_url:
        config.base_url = base_url


# 注册子命令组
main.add_command(auth.auth_group, "auth")
main.add_command(announcement.announcement_group, "announcement")
main.add_command(game.game_group, "game")
main.add_command(player.player_group, "player")
main.add_command(wiki.wiki_group, "wiki")
main.add_command(blueprint.blueprint_group, "blueprint")
main.add_command(gacha.gacha_group, "gacha")
main.add_command(subscription.subscription_group, "subscription")


if __name__ == "__main__":
    main()
