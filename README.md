# Endfield CLI

终末地协议终端命令行工具集 — 为 Endfield API 提供完整的 CLI 操作界面。

## 功能

- 🎮 **游戏数据查询** — 角色详情、武器装备、搜索
- 📚 **Wiki 百科** — 干员、武器、物品、活动数据
- 🏗️ **蓝图库社区** — 搜索、发布、点赞、收藏、评论
- 🎰 **抽卡统计** — 记录同步、详细记录查看/导出、出货间隔与卡池水位分析、全服统计、模拟抽卡
- 📢 **公告系统** — 获取游戏公告
- 💎 **订阅管理** — 查看计划、配额状态、签到

## 安装

### uv （推荐）
 
```bash
uv tool install -e .
```

### pip

```bash
pip install -e .
```

## 快速开始

```bash
# 1. 配置认证（三选一）
endfield auth anonymous          # 匿名访问
endfield auth login              # JWT 登录
endfield auth apikey             # API Key

# 2. 开始使用
endfield game character --rarity 6
endfield wiki operator "干员名"
endfield gacha simulate --count 10
```

## 命令结构

```
endfield
├── auth             认证管理
│   ├── status       查看状态
│   ├── login        设置 JWT
│   ├── apikey       设置 API Key
│   ├── anonymous    设置匿名访问
│   ├── framework    设置游戏数据凭证
│   ├── switch       切换认证模式
│   └── clear        清除凭证
├── game             游戏数据
│   ├── character    角色查询
│   ├── weapon       武器查询
│   └── search       搜索
├── wiki             Wiki 百科
│   ├── operator     干员
│   ├── weapon       武器
│   ├── item         物品
│   └── event        活动
├── blueprint        蓝图库
│   ├── search       搜索
│   ├── get          详情
│   ├── like/unlike  点赞
│   ├── favorite     收藏
│   ├── comment      评论
│   └── publish      发布
├── gacha            抽卡统计
│   ├── sync         同步/监控记录 (--status/--watch)
│   ├── stats        个人统计与水位
│   ├── records      详细抽卡记录 (分页/过滤/导出)
│   ├── analysis     深度分析 (出货间隔/欧非评级)
│   ├── global       全服统计
│   ├── pool         卡池信息
│   └── simulate     模拟抽卡
├── announcement     公告
│   ├── list         列表
│   └── get          详情
└── subscription     订阅
    ├── plans        计划查询
    ├── status       配额状态
    └── signin       签到
```

## API 文档

- 文档: https://end-docs.shallow.ink
- API Base URL: https://end-api.shallow.ink
