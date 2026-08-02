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
endfield-cli auth anonymous          # 匿名访问
endfield-cli auth login              # JWT 登录
endfield-cli auth apikey             # API Key

# 2. 配置游戏数据凭证（获取抽卡记录等个人数据）
endfield-cli auth framework --authorize   # 协议终端网页授权（推荐，与网页版共用凭证）

# 3. 开始使用
endfield-cli game character --rarity 6
endfield-cli wiki operator "干员名"
endfield-cli gacha simulate --count 10
```

## 命令结构

```
endfield-cli
├── auth             认证管理
│   ├── status       查看状态
│   ├── login        设置 JWT
│   ├── apikey       设置 API Key
│   ├── anonymous    设置匿名访问
│   ├── framework    设置游戏数据凭证 (--authorize 网页授权 / --qr 扫码 / --force 强制)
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

## 与网页版控制台的森空岛登录共存

同一森空岛账号在平台上仅保留一份有效 Framework Token，网页版控制台与 CLI
共用该账号时会互相顶掉对方的凭证。推荐直接用**网页授权**方式获取凭证：

- `endfield-cli auth framework --authorize`：通过协议终端 API 的数据授权流程获取
  framework_token（需先配置 API Key/JWT）。用户在网页版控制台确认后，CLI
  直接复用其现有凭证，**不会发起新的森空岛登录**，与网页版互不冲突。
- `gacha`/`game` 命令会自动获取游戏凭证：已保存凭证有效则直接使用；过期则
  自动发起网页授权；若网页版凭证本身已失效（森空岛会话过期），自动改用
  **森空岛扫码登录兜底**，确保命令可正常取数。
- 若使用 `--qr` 扫码登录：CLI 会先校验本地已保存的 token，仍有效时提示确认，
  不会无谓地重新扫码顶掉网页版登录；确需重新登录请加 `--force`。
- `--qr` 的二维码直接渲染在终端中（Unicode 半块字符），同时保存 PNG 到临时目录
  并打印路径，方便 AI 助手读取后直接在对话中展示；不再自动弹出图片浏览器。
- 扫码登录成功后会自动同步平台绑定记录，网页版刷新页面即可复用最新凭证。
- `endfield-cli auth status` 会显示 Framework Token 的有效性（有效/已过期/未知），
  便于排查 gacha 等命令报 401/403 的问题。
