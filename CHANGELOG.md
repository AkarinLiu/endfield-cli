# Changelog

本项目的重要变更记录在此文件中。

格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，
版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

## [0.4.2] - 2026-12-29

### Added

- 新增浏览器授权登录命令：`endfield-cli auth browser` / `endfield-cli auth login --browser`，统一通过协议终端浏览器授权流程获取游戏数据凭证（`auth framework --authorize` 保留为兼容别名）。

### Changed

- 统一协议终端登录方式：同一协议终端账号仅保留一种登录方式，设置 JWT、API Key 或匿名凭证时会自动清除其他登录凭证及旧的 Framework Token。
- 游戏数据凭证统一通过浏览器授权登录获取，`gacha` / `game` / `player` 命令自动获取凭证时不再回退到森空岛扫码登录。
- 移除 `auth switch` 命令，不再支持多种登录方式并存切换。

### Removed

- 移除森空岛扫码登录（`auth framework --qr`）及扫码兜底逻辑，避免同一账号因不同登录方式产生冲突凭证。

## [0.4.1] - 2026-12-29

### Fixed

- 修复安装阶段执行 `prepare` 构建脚本导致在缺少开发依赖的环境中（如 `npm install -g .`、从 Git 安装或部分包管理器）安装失败或缺少 `endfield-cli` 可执行入口的问题。
- 构建脚本改为 `prepack`，仅在 `npm pack` / `npm publish` 前执行，不再在用户安装阶段运行。
- 修复全局安装后 `endfield-cli` 命令可能无法使用的问题。

## [0.4.0] - 2026-12-29

### Added

- 新增 GitHub Actions **Check** 流水线（`.github/workflows/check.yml`），在 Node.js 20 / 22 下执行依赖安装、类型检查、构建和 CLI 冒烟测试。
- 新增构建后处理脚本，确保类 Unix 系统上的 CLI 入口具有可执行权限。
- 新增 TypeScript 库入口导出（`endfield-cli`、`endfield-cli/client`、`endfield-cli/config`、`endfield-cli/utils`）。
- 新增 `CHANGELOG.md`。

### Changed

- **项目由 Python 完整重写为 TypeScript**：移除全部 Python 代码、`pyproject.toml`、`uv.lock` 与 `.python-version`。
- CLI 框架替换为 `commander`，HTTP 客户端改用 Node.js 原生 `fetch`，终端表格和色彩渲染由内置实现完成。
- 系统凭证继续存储在系统 keyring 中（通过 `@napi-rs/keyring`），不可用时回退到权限受限的本地凭据文件。
- 安装与开发方式改为 Node.js 20+ 与 npm（`npm install` / `npm run build` / `npm link`）。
- 更新 `README.md` 与 `skills/endfield/SKILL.md` 为 TypeScript 使用说明和示例。
- 请求头 `User-Agent` 版本号改为统一读取 `VERSION` 常量。

### Fixed

- 修复 `--base-url` 与 `ENDFIELD_BASE_URL` 在全局客户端初始化后不生效的问题，现在会动态生效于后续请求。
- 修复终端表格折行时在无颜色输出中泄漏 ANSI 转义序列的问题。

### Removed

- 移除全部 Python 源码及 Python 相关工具链配置（Python 代码零保留）。

## 版本链接

- [0.4.2](https://github.com/AkarinLiu/endfield-cli/releases/tag/v0.4.2)
- [0.4.1](https://github.com/AkarinLiu/endfield-cli/releases/tag/v0.4.1)
- [0.4.0](https://github.com/AkarinLiu/endfield-cli/releases/tag/v0.4.0)
