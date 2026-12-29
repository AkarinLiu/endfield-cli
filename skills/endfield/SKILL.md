---
name: endfield
description: "终末地协议终端 CLI 和 API 技能。用于查询终末地游戏数据、Wiki 百科、蓝图库社区、抽卡统计、公告和订阅管理。当用户需要查询终末地/Arknights: Endfield 相关内容时使用此 skill。"
---

# 终末地协议终端 (Endfield API) Skill

## 概述

Endfield API 是终末地协议终端的开放接口平台，为开发者和第三方客户端提供完整的终末地游戏数据服务。该 skill 为 pi coding agent 提供使用 `endfield-cli` 工具的能力。

核心功能：
- **游戏数据查询**: 角色详情、武器装备、搜索（需 Framework Token）
- **Wiki 百科**: 干员、武器、物品、活动（B站 Wiki，公开可查）
- **蓝图库社区**: 搜索、详情、点赞、收藏、评论、发布
- **抽卡统计**: 记录同步/监控、详细记录查看/导出、深度分析（出货间隔/水位/欧非评级）、全服统计、模拟抽卡
- **公告系统**: 获取公告列表和详情
- **订阅管理**: 查看计划、配额状态、平台签到

## 前置条件

需要 Node.js 20 及以上版本。可以直接从 npm 全局安装：

```bash
npm install -g endfield-cli
```

或从项目源码安装（可编辑，改代码后重新构建即时生效）：

```bash
cd <项目目录>
npm install
npm run build
npm link            # 或 npm install -g .
```

安装后 `endfield-cli` 命令可直接使用，无需进入项目目录。从源码更新到最新代码：

```bash
cd <项目目录>
npm install
npm run build       # 重新构建 dist/
endfield-cli --version   # 应显示当前版本
```

## 认证配置

Endfield API 采用双层凭证设计：

1. **接口认证** (三选一):
   - `X-Anonymous-Token`: 匿名访问
   - `Authorization: Bearer <JWT>`: Web 平台登录用户
   - `X-API-Key`: 第三方开发者/机器人（格式 `sk_xxx`）

2. **游戏数据凭证** (可选):
   - `X-Framework-Token`: 通过森空岛登录获取，查询个人游戏数据（角色/武器搜索、抽卡记录）时使用

### 配置认证

```bash
# 查看当前认证状态
endfield-cli auth status

# 设置 JWT 登录
endfield-cli auth login

# 设置 API Key
endfield-cli auth apikey

# 设置匿名访问
endfield-cli auth anonymous

# 设置游戏数据凭证 (Framework Token)
endfield-cli auth framework --authorize  # 推荐：协议终端网页授权（与网页版共用凭证，互不冲突）
endfield-cli auth framework --qr        # 森空岛 App 扫码登录
endfield-cli auth framework             # 直接输入已有 Token
endfield-cli auth framework --qr --force  # 跳过有效性检查，强制重新扫码

# 查看当前认证状态（含 Framework Token 有效性）
endfield-cli auth status

# 切换认证模式
endfield-cli auth switch jwt|apikey|anonymous
```

### 环境变量

- `ENDFIELD_BASE_URL`: API 基础地址 (默认: `https://end-api.shallow.ink`)

### Framework Token 获取流程

#### 方式一：协议终端网页授权（推荐）

```bash
endfield-cli auth framework --authorize
```

无需森空岛扫码，直接使用协议终端 API 的数据授权流程获取凭证：
1. 调用 `POST /api/v1/authorization/requests` 创建授权请求
2. 浏览器打开授权地址，在**网页版控制台**确认（需已登录）
3. 轮询 `GET /api/v1/authorization/requests/{id}/status`，授权成功后直接返回 framework_token
4. 保存到系统 keyring

> 要求已配置 API Key 或 JWT（`endfield-cli auth apikey` / `endfield-cli auth login`）。
> 该方式**复用网页版控制台的现有凭证**，不会发起新的森空岛登录，与网页版互不冲突。

#### 方式二：森空岛扫码登录

```bash
endfield-cli auth framework --qr
```

该命令自动完成以下步骤：
1. 调用 `GET /login/endfield/qr` 获取二维码（**直接显示在终端**，同时保存 PNG 到临时目录并打印路径，AI 助手可读取该图片在对话中展示）
2. 用户用**森空岛 App → 扫一扫**扫码并在手机上确认
3. 轮询 `GET /login/endfield/qr/status` 至状态 `done` 后，调用 `POST /login/endfield/qr/confirm` 获取正式 token
4. 自动调用 `POST /api/v1/bindings` 将 token 绑定到当前 API Key（幂等，重复绑定返回“绑定更新成功”）
5. 保存到系统 keyring

> 注意：confirm 必须在扫码状态为 `done` 时调用（`authed` 时调用会返回 404）；
> 已配置 API Key 时自动绑定，抽卡同步（`gacha sync`）才能使用。

> ⚠ **与网页版控制台共存**：同一森空岛账号在平台上仅保留一份有效凭证，重新扫码
> 登录会签发新 token 并使旧 token（如网页版正在使用的凭证）失效。因此
> `endfield-cli auth framework --qr` 会先校验本地已保存的 token：仍有效时提示确认，
> 避免无谓顶掉网页版登录；确需重新登录可用 `--force` 跳过确认。登录成功后
> 会自动同步绑定记录，网页版刷新页面即可复用最新凭证。

## CLI 命令参考

### Wiki 百科 (`endfield-cli wiki`) — 公开可查，无需特殊凭证

```bash
# 查询干员列表 / 筛选 / 详情
endfield-cli wiki operator                      # 全部干员
endfield-cli wiki operator --rarity 6 --limit 10
endfield-cli wiki operator "伊冯"               # 干员详情（名称）

# 查询武器百科
endfield-cli wiki weapon --type "长柄武器" --limit 10
endfield-cli wiki weapon "O.B.J.尖峰"           # 武器详情

# 查询物品
endfield-cli wiki item --category "材料" --limit 10
endfield-cli wiki item "协议化武器原型"         # 物品详情（全文搜索）

# 查询活动
endfield-cli wiki event --ongoing               # 仅进行中活动
```

### 游戏数据查询 (`endfield-cli game`) — 需 Framework Token 游戏凭证

```bash
# 搜索干员 / 武器列表
endfield-cli game character "伊冯"
endfield-cli game weapon "O.B.J."

# 搜索游戏内容
endfield-cli game search "关键词" --type chars|weapons|tactical-items|equipments|all
```

> 未配置 Framework Token 时这些命令会提示权限不足，使用 `endfield-cli auth framework` 配置。

### 蓝图库 (`endfield-cli blueprint`)

```bash
# 搜索蓝图
endfield-cli blueprint search "基建" --sort popular --limit 10

# 获取蓝图详情
endfield-cli blueprint get <blueprint_id>

# 点赞（接口为切换操作，再次调用取消）
endfield-cli blueprint like <blueprint_id>
endfield-cli blueprint unlike <blueprint_id>

# 收藏（到默认收藏夹）/ 取消收藏（需指定收藏夹 ID）
endfield-cli blueprint favorite <blueprint_id>
endfield-cli blueprint unfavorite <blueprint_id> --collection-id <collection_id>

# 评论蓝图（需人机验证 Token）
endfield-cli blueprint comment <blueprint_id> --content "内容" --cap-token <token>

# 发布蓝图（蓝图码必填）
endfield-cli blueprint publish --title "标题" --description "描述" --code <蓝图码>
```

### 抽卡统计 (`endfield-cli gacha`)

> 前置条件：gacha 相关命令会自动获取游戏凭证（协议终端网页授权优先，
> 森空岛扫码兜底），无需手动配置；自动绑定（`POST /api/v1/bindings`）
> 后 `sync/stats` 才能正常使用。

```bash
# 同步抽卡记录（需 Framework Token，后台异步执行）
endfield-cli gacha sync
endfield-cli gacha sync --status           # 查看同步任务进度
endfield-cli gacha sync --watch            # 触发并轮询等待完成（--timeout 默认 600s）

# 查看个人抽卡统计（含总览 + 各卡池明细表 + 水位/最近6星出货）
endfield-cli gacha stats
endfield-cli gacha stats --pool limited    # --pool: limited/standard/weapon/beginner/joint

# 查看详细抽卡记录（时间/角色/稀有度/卡池/新获得/免费）
endfield-cli gacha records                       # 最近 20 条（分页）
endfield-cli gacha records --page 2 --limit 50   # 分页浏览
endfield-cli gacha records --pool weapon         # 按卡池过滤（API 不支持服务端过滤，自动全量拉取）
endfield-cli gacha records --rarity 6 --all      # 只看 6 星（全量 + 稀有度分布统计）
endfield-cli gacha records --format csv -o out.csv   # 导出 CSV（或 json），默认时间升序
endfield-cli gacha records --format json         # 导出 JSON 到 stdout

# 深度分析（全量拉取）：出货间隔、6星/5星历史、卡池水位、欧非评级
endfield-cli gacha analysis
endfield-cli gacha analysis --rarity 5      # 分析 5 星及以上出货
endfield-cli gacha analysis --show-5star    # 同时展示 5 星及以上历史
endfield-cli gacha analysis --pool limited  # 只看限定角色池

# 查看全服抽卡统计（公开接口）
endfield-cli gacha global

# 查看可模拟卡池
endfield-cli gacha pool --active
endfield-cli gacha simulate --list-pools

# 模拟抽卡（--pool 为池类型: limited/standard/weapon）
endfield-cli gacha simulate --pool limited --count 10
```

> `gacha stats` 的 API 响应字段：`data.stats.total_count`（总计抽数）、`data.stats.star6_count/star5_count/star4_count`、`data.pool_stats`（各卡池 star6/star5/total）、`data.user_info.nickname`。
>
> `gacha records` 的数据字段：`char_name`（角色名）、`rarity`（1-6）、`gacha_ts`（毫秒时间戳）、`pool_id/pool_name`（卡池）、`is_new`（新获得）、`is_free`（免费抽）、`seq_id`（序号）。注意：records 接口的 `pool_type` 参数当前不生效，`--pool` 过滤在本地完成（按 pool_id 前缀分类：`special_*`=限定、`weaponbox_*/weponbox_*`=武器、`standard`=常驻、`beginner`=新手）。

### 公告 (`endfield-cli announcement`)

```bash
# 公告列表（默认终末地 game_id=3）
endfield-cli announcement list --limit 10
endfield-cli announcement list --cate-id 12 --view-kind 3

# 公告详情（列表中的 ID 或 item_id 均可，hex ID 自动解析）
endfield-cli announcement get 6060601
endfield-cli announcement get 6a6c101a1175f3d43fb0fd5e
```

### 订阅管理 (`endfield-cli subscription`)

```bash
# 查看订阅计划（公开接口）
endfield-cli subscription plans

# 查看当前订阅与配额状态（需有效 API Key / JWT）
endfield-cli subscription status

# 查看签到状态（签到需在 Web 控制台完成人机验证）
endfield-cli subscription signin
```

## API 信息

- **Base URL**: `https://end-api.shallow.ink`
- **响应格式**: `{"code": 0, "message": "成功", "data": {...}}`
- **错误格式**: `{"code": 400, "message": "请求参数错误"}`
- **文档**: https://end-docs.shallow.ink
- **OpenAPI 规范**: https://end-docs.shallow.ink/openapi.json

### 订阅计划

| 计划 | 价格 | 速率限制 | 日配额 | 月配额 |
|------|------|----------|--------|--------|
| Free | 免费 | 300次/分钟 | 10,000 | 30,000 |
| Pro | ¥9/月 | 600次/分钟 | 50,000 | 1,000,000 |
| Plus | ¥15/月 | 无限制 | 无限制 | 无限制 |

量包: 300,000次请求 ¥5 (Pro 级权限)

## 在代码中使用

```ts
import { client } from "endfield-cli/client";
import { config } from "endfield-cli/config";

// 配置认证
config.anonymousToken = "your-token";
// 或
config.apiKey = "your-api-key";
config.authMode = "apikey";

// 发起请求（端点与 openapi.json 一致）
const result = await client.get("/api/bili-wiki/operators", {
  params: { limit: 10 },
});
if (result.code === 0) {
  console.log(JSON.stringify(result.data, null, 2));
}
```

## 注意事项

1. 查询个人游戏数据（角色/武器搜索、抽卡记录）需要额外携带 `X-Framework-Token` 游戏凭证（Free 计划不可用）
2. Wiki 百科数据来自 B站 Wiki（`/api/bili-wiki/*`），干员稀有度为字符串（如 `"6星"`、`"金色"`）
3. 蓝图点赞/取消点赞为同一切换接口；取消收藏必须指定 `collection_id`
4. 评论蓝图和平台签到需要人机验证（PoW + CAPTCHA），验证码 Token 需通过 Web 控制台获取
5. 凭证安全存储: JWT Token、API Key、Framework Token 使用系统 keyring 存储
6. 模拟抽卡结果为通用显示（星级 + UP/限定标记），角色名称可参考 `endfield-cli gacha simulate --list-pools`
7. 错误提示会显示 API 真实消息并给出指引：HTTP 400 提示缺少 framework_token 时运行 `endfield-cli auth framework --authorize`；Framework Token 过期（401）时 `gacha`/`game` 命令会自动重新获取（网页授权优先，森空岛扫码兜底），也可手动执行 `endfield-cli auth framework --authorize` 或 `endfield-cli auth framework --qr`
