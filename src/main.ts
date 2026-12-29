#!/usr/bin/env node
/** Endfield CLI — 终末地协议终端命令行工具集.
 *
 * 用法:
 *     endfield-cli auth status          查看认证状态
 *     endfield-cli auth login           登录协议终端账号 (--browser 浏览器授权登录 / --token JWT)
 *     endfield-cli auth browser         浏览器授权登录（统一获取游戏数据凭证）
 *     endfield-cli auth apikey          设置 API Key
 *     endfield-cli auth anonymous       设置匿名访问
 *     endfield-cli auth framework       设置游戏数据凭证 (--authorize 浏览器授权登录)
 *
 *     endfield-cli game character       查询角色
 *     endfield-cli game weapon          查询武器
 *     endfield-cli game search          搜索游戏内容
 *
 *     endfield-cli player info          账号概览
 *     endfield-cli player chars         现有干员列表
 *     endfield-cli player char          干员详情
 *     endfield-cli player weapons       现有武器列表
 *     endfield-cli player weapon        武器详情
 *
 *     endfield-cli wiki operator        查询干员
 *     endfield-cli wiki weapon          查询武器百科
 *     endfield-cli wiki item            查询物品
 *     endfield-cli wiki event           查询活动
 *
 *     endfield-cli blueprint search     搜索蓝图
 *     endfield-cli blueprint get        获取蓝图详情
 *     endfield-cli blueprint like       点赞蓝图
 *     endfield-cli blueprint favorite   收藏蓝图
 *     endfield-cli blueprint comment    评论蓝图
 *     endfield-cli blueprint publish    发布蓝图
 *
 *     endfield-cli gacha sync           同步抽卡记录 (--status/--watch 查看进度)
 *     endfield-cli gacha stats          个人抽卡统计与水位
 *     endfield-cli gacha records        详细抽卡记录 (分页/过滤/导出)
 *     endfield-cli gacha analysis       深度分析 (出货间隔/卡池水位/欧非评级)
 *     endfield-cli gacha global         全服抽卡统计
 *     endfield-cli gacha pool           卡池信息
 *     endfield-cli gacha simulate       模拟抽卡
 *
 *     endfield-cli announcement list    公告列表
 *     endfield-cli announcement get     公告详情
 *
 *     endfield-cli subscription plans   订阅计划
 *     endfield-cli subscription status  配额状态
 *     endfield-cli subscription signin  平台签到
 */
import { Command } from "commander";
import { config } from "./config.js";
import { CliExit } from "./errors.js";
import { VERSION } from "./version.js";
import { createAnnouncementCommand } from "./commands/announcement.js";
import { createAuthCommand } from "./commands/auth.js";
import { createBlueprintCommand } from "./commands/blueprint.js";
import { createGachaCommand } from "./commands/gacha.js";
import { createGameCommand } from "./commands/game.js";
import { createPlayerCommand } from "./commands/player.js";
import { createSubscriptionCommand } from "./commands/subscription.js";
import { createWikiCommand } from "./commands/wiki.js";

const program = new Command();

program
  .name("endfield-cli")
  .description(
    "终末地协议终端 CLI — Endfield API 命令行工具集\n\n" +
      "提供游戏数据查询、Wiki 百科、蓝图库社区、抽卡统计等功能。\n" +
      "API 文档: https://end-docs.shallow.ink",
  )
  .version(VERSION, "--version", "显示版本号")
  .option("--base-url <url>", "API 基础地址");

program.hook("preAction", (thisCommand) => {
  const options = thisCommand.opts<{ baseUrl?: string }>();
  const baseUrl = options.baseUrl ?? process.env.ENDFIELD_BASE_URL;
  if (baseUrl) {
    config.baseUrl = baseUrl;
  }
});

program.addCommand(createAuthCommand());
program.addCommand(createAnnouncementCommand());
program.addCommand(createGameCommand());
program.addCommand(createPlayerCommand());
program.addCommand(createWikiCommand());
program.addCommand(createBlueprintCommand());
program.addCommand(createGachaCommand());
program.addCommand(createSubscriptionCommand());

async function run(): Promise<void> {
  try {
    await program.parseAsync(process.argv);
  } catch (error) {
    if (error instanceof CliExit) {
      process.exitCode = error.code;
      return;
    }
    if (error instanceof Error) {
      process.stderr.write(`错误: ${error.message}\n`);
      process.exitCode = 1;
      return;
    }
    throw error;
  }
}

void run().catch((error: unknown) => {
  if (error instanceof CliExit) {
    process.exitCode = error.code;
    return;
  }
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`错误: ${message}\n`);
  process.exitCode = 1;
});
