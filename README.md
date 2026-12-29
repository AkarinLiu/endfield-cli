# Endfield CLI

终末地协议终端命令行工具集 — 为 Endfield API 提供完整的 CLI 操作界面。

## 功能

- 🎮 **游戏数据查询** — 角色详情、武器装备、搜索
- 👤 **玩家数据** — 现有干员列表/详情、武器列表/详情（需 Framework Token）
- 📚 **Wiki 百科** — 干员、武器、物品、活动数据
- 🏗️ **蓝图库社区** — 搜索、发布、点赞、收藏、评论
- 🎰 **抽卡统计** — 记录同步、详细记录查看/导出、出货间隔与卡池水位分析、全服统计、模拟抽卡
- 📢 **公告系统** — 获取游戏公告
- 💎 **订阅管理** — 查看计划、配额状态、签到

## 安装

需要 Node.js 20 及以上版本。

### npm（推荐）

```bash
npm install -g endfield-cli
```

### 从源码安装

```bash
# 在项目目录中安装依赖、构建并注册全局命令
npm install
npm run build
npm link            # 或 npm install -g .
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
endfield-cli player chars            # 查看自己现有的干员
endfield-cli player char "别礼"      # 干员详情（技能/天赋/装备/武器）
endfield-cli player weapons          # 查看现有武器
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
├── player           玩家数据 (需 Framework Token)
│   ├── info         账号概览
│   ├── chars        现有干员列表
│   ├── char         干员详情
│   ├── weapons      现有武器列表
│   └── weapon       武器详情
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

## 玩家数据

`player` 命令组用于查看**当前账号**的干员与武器，数据来自协议终端
`/api/endfield/card/detail`（需 Framework Token，未配置时会自动引导获取）。

```bash
endfield-cli player info                     # 昵称、等级、世界等级、干员/武器数量
endfield-cli player chars                    # 全部现有干员（含等级/精英/潜能/所持武器）
endfield-cli player chars -r 6 -p 突击        # 按稀有度、职业筛选
endfield-cli player chars --sort level -l 10  # 按等级排序，只看前 10
endfield-cli player char "别礼"               # 干员详情：技能/天赋/装备词条与套装/武器基质
endfield-cli player weapons                  # 现有武器列表（类型/等级/突破/精炼/装备者）
endfield-cli player weapons -r 6 -t 双手剑
endfield-cli player weapon "赫拉芬格"          # 武器详情：技能等级/基质/描述
endfield-cli player weapon "赫拉芬格" -o 别礼  # 同名武器有多把时指定装备者
```

所有子命令都支持 `--json`，便于脚本处理。干员/武器名称支持精确、包含和模糊匹配，
写错时会提示相近名称。

`player char` 会列出该干员**已穿上的四件装备**（等级、品质、属性值、词条、所属套装）
和**套装效果**（标注激活状态与件数）；武器部分会显示所镶嵌的**基质**及其词条、
消耗和武器技能等级。

> 说明：接口目前只返回装备在各干员身上的武器，因此 `player weapons` 列出的是
> “已装备武器”；账号武器总数（`player info` 中的武器数）可能更多，未装备的
> 武器暂无法通过接口获取。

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

## 更新日志

见 [CHANGELOG.md](CHANGELOG.md)。

## 发布

推送 `vX.Y.Z` 格式的 Git 标签（需与 `package.json` 版本一致）会自动触发 GitHub Actions 的 `Publish` 流水线，执行检查、构建并通过 npm trusted publishing 发布到 npm registry。
