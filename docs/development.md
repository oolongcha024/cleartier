# 开发指南

本文档面向参与 ClearTier 开发与发布的维护者，涵盖环境准备、本地调试、自动化检查、Windows 打包、版本管理与发布流程。模块设计与架构约定见[架构说明](architecture.md)。

## 环境准备

ClearTier 当前优先在 **Windows x64** 上开发和打包，本机需要准备以下工具：

- **Node.js 与 pnpm**。Node.js 版本见 [.node-version](../.node-version)，pnpm 版本见 [package.json](../package.json) 的 `packageManager` 字段。
- **PowerShell 7**（确保终端可直接执行 `pwsh`）
- **Rustup**。Rust 工具链版本和 `rustfmt` 由 [rust-toolchain.toml](../rust-toolchain.toml) 指定。Windows x64 使用 MSVC 工具链。
- **Tauri Windows 依赖**：MSVC C++ 生成工具、Windows SDK 与 WebView2（详见 [Tauri 前置要求](https://v2.tauri.app/start/prerequisites/)）
- **LLVM**（提供 `libclang.dll`）：可通过 `scoop install llvm` 安装，安装后重新打开终端；若未加入 `PATH`，将环境变量 `LIBCLANG_PATH` 指向 LLVM 的 `bin` 目录

> 如果仅调试前端界面且不启动桌面壳，只需要 Node.js 与 pnpm。

如果使用 fnm，在仓库根目录运行 `fnm use --install-if-missing` 安装并切换到指定的 Node.js 版本。要在进入仓库时自动切换，将 `fnm env --use-on-cd --shell powershell | Out-String | Invoke-Expression` 加入 PowerShell 配置文件。

## 启动桌面开发版

首次在当前工作目录开发时，在仓库根目录安装依赖、准备 Windows 原生资源并启动开发版：

```powershell
rustup toolchain install --no-self-update
pnpm install --frozen-lockfile
pnpm prepare:windows
pnpm dev
```

### `prepare:windows` 做了什么

`pnpm prepare:windows` 会依次完成以下准备：

1. 检查本机是否存在 `libclang.dll`。
2. 下载并校验固定版本的 `protoc`，缓存至 `.cache/windows-build-tools/`。
3. 按 `Cargo.lock` 提取 EasyTier 对应的 Windows 运行文件（`wintun.dll`、`Packet.dll`、`WinDivert64.sys`、`Packet.lib`）与许可证至 `src-tauri/resources/windows/`。
4. 将 `PROTOC` 和 `PROTOC_INCLUDE` 写入当前工作目录的 `.cargo/config.toml`（若已存在自定义配置，按脚本提示补齐这两项；若存在旧版 `.cargo/config`，需先重命名为 `.cargo/config.toml`）。

清理 `.cache/`、`src-tauri/resources/windows/` 或升级锁定的 `easytier`／`windivert-sys` 依赖后，需要重新执行一次 `pnpm prepare:windows`。

### 桌面端与纯前端调试

- **桌面开发版（`pnpm dev`）**：加载 [tauri.dev.conf.json](../src-tauri/tauri.dev.conf.json)，启动名为 **ClearTier Dev** 的窗口。开发版使用独立的单实例标识（`app.cleartier.desktop.dev`）、配置目录与开机启动项，可与已安装的正式版并行运行。
  - 默认连接真实 Rust 后端，可直接调试完整桌面与组网能力。
  - 调试界面样式或异常状态时，展开窗口右下角的**开发 · 真实数据**面板，将数据来源切换为**模拟数据**并选择预设场景（支持调节外观与模拟更新下载进度）。切换数据来源、场景或外观会刷新页面，请先保存未提交草稿。
- **浏览器预览（`pnpm web:dev`）**：仅启动前端开发服务，默认使用内存模拟数据，无需编译 Rust。

`pnpm dev` 与 `pnpm web:dev` 共用 `127.0.0.1:5173`（已启用严格端口检查），切换入口前请先停止当前命令。

### 常用辅助命令

| 命令                  | 用途                                                |
| --------------------- | --------------------------------------------------- |
| `pnpm preview`        | 在 `127.0.0.1:4174` 预览构建后的前端产物            |
| `pnpm theme:generate` | 修改 `src/theme/palettes.ts` 后重新生成主题令牌     |
| `pnpm icons:generate` | 从 `public/app-icon.svg` 重新生成桌面图标           |
| `pnpm tauri build`    | 使用基础配置直接调用 Tauri CLI 构建当前平台桌面应用 |

更换应用图标时，编辑 `public/app-icon.svg`，运行 `pnpm icons:generate`，再提交源 SVG 和桌面图标。主题脚本生成的产物也需要随代码提交。

## 自动化检查

提交改动前，在仓库根目录运行日常检查：

```sh
pnpm format:check
pnpm test
pnpm typecheck
pnpm exec vite build
```

如需自动格式化前端文件与 Rust 代码，运行 `pnpm format`。

### Rust 工作区检查

GitHub Actions 在 Ubuntu 运行 [Check](../.github/workflows/check.yml)，检查并测试整个 Rust 工作区。

```sh
cargo check --workspace --locked --manifest-path src-tauri/Cargo.toml
cargo test --workspace --locked --manifest-path src-tauri/Cargo.toml
```

在 Windows 本地运行 `cleartier-core` 单元测试时，先执行 `pnpm prepare:windows`，再将运行时 DLL 所在目录加入当前会话的 `PATH`。

```powershell
$env:PATH = "$PWD\src-tauri\resources\windows;$env:PATH"
cargo test --locked --manifest-path src-tauri/Cargo.toml -p cleartier-core --lib
```

## Windows 构建

完成环境准备并运行 `pnpm prepare:windows` 后，使用 `pnpm build:windows` 在本机打包。

```powershell
pnpm build:windows [exe|nsis|all]
```

默认模式为 `all`。本地命令依次运行签名配置及资源预检、编译和打包。打包验证完成后，将产物写入 `artifacts/windows-x64/`。格式检查、类型检查和测试见[自动化检查](#自动化检查)。

| 模式   | 产物                                                                                     | 是否需要签名密钥 |
| ------ | ---------------------------------------------------------------------------------------- | ---------------- |
| `exe`  | 免安装目录 `exe/` 与压缩包 `cleartier-windows-x64.zip`                                   | 否               |
| `nsis` | 安装包 `nsis/ClearTier_<version>_x64-setup.exe`、`.sig` 签名文件与更新清单 `latest.json` | 是               |
| `all`  | 同时生成 `exe` 与 `nsis` 的全部产物                                                      | 是               |

所有模式都会同时生成构建清单 `artifacts/windows-x64/build-info.json`。

需要分开编译和打包时，将编译脚本返回的 Cargo Release 目录传给打包脚本。以 `all` 模式为例。

```powershell
$releaseDirectory = & ./scripts/windows/steps/compile.ps1 all
./scripts/windows/steps/package-artifacts.ps1 all -ReleaseDirectory $releaseDirectory
```

若编译已成功，重跑打包命令即可。使用原先的构建模式、提交和资源。打包 `nsis` 或 `all` 时，已编译的更新清单工具用公钥验证安装包。

### 更新签名密钥

构建 `nsis` 或 `all` 时，必须配置环境变量 `TAURI_SIGNING_PRIVATE_KEY`（私钥内容或文件路径）；若私钥设有密码，再配置 `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`。GitHub Actions 从同名仓库 Secrets 中读取。

- 客户端内置的更新公钥位于 [tauri.conf.json](../src-tauri/tauri.conf.json)，并启用了版本绑定签名校验（`requireSignedVersion`）。
- 私钥严禁提交到仓库或随包分发，请离线妥善备份；后续版本必须沿用同一密钥，否则现有安装版将无法验证并接收更新。

### 通过 GitHub Actions 构建测试包

如需在不发布正式 Release 的情况下分发测试包，可手动触发 [Build Windows 工作流](../.github/workflows/windows-build.yml)：

```sh
gh workflow run windows-build.yml --ref main -f bundle=all
```

完成后在工作流运行页面的 **Artifacts** 中下载 `cleartier-windows-x64-*`。手动触发的工作流不会创建或发布 Release。

## 版本管理

`package.json` 是应用版本的唯一来源，Tauri 从中读取版本。应用版本使用不带 `+build` 的 SemVer。`0.2.0` 是正式版，`0.2.0-beta.0` 和 `0.2.0-preview.1` 都是预发布版。构建对应的提交和产物哈希记录在 `build-info.json` 中。

在干净的工作区升版。以 `0.2.0` 为例，可先预览目标版本，再执行升版。

```sh
pnpm version 0.2.0 --dry-run
pnpm version 0.2.0
```

pnpm 提交 `package.json` 的版本改动，并创建 `v0.2.0` 标签。Rust 根包使用固定的内部版本 `0.0.0`。

## 发布

### 1. 推送版本标签

先推送版本提交。确认该提交的自动化检查和实机验证都通过后，推送升版时创建的标签。以 `0.2.0` 为例。

```sh
git push origin v0.2.0
```

标签触发的发布构建在安装依赖前校验标签是否匹配 `package.json`、标签是否指向构建提交，以及工作区是否干净。

[发布标签规则集](https://github.com/oolongcha024/cleartier/rules/28302461)要求每个 `v*` 标签指向的提交都有来自 GitHub Actions 的 `check` 通过状态。若 Check 尚未通过，GitHub 会拒绝推送标签。等同一提交的 Check 通过后，再推送标签。

### 2. 自动构建、发布与更新索引

推送 `v*` 标签会触发 [Release 工作流](../.github/workflows/release.yml)。

1. **构建与校验**。调用 [Build Windows](../.github/workflows/windows-build.yml) 构建完整的 Windows x64 安装包和免安装 ZIP，并上传本次构建产物。
2. **上传并发布 Release**。创建或复用同名草稿，上传本次构建的 `cleartier-windows-x64.zip`、`ClearTier_<version>_x64-setup.exe` 与 `latest.json`，核对远端 SHA-256 后发布。预发布版本标记为 Pre-release。已有草稿的标题和说明会保留。
3. **部署更新索引**。调用 [Publish update index](../.github/workflows/update-index.yml)，从已发布且附件完整的 Release 重建 `stable` 与 `preview` 更新索引，并部署到 GitHub Pages。

### 3. 单独重建更新索引

若 Release 已发布成功但更新索引部署失败，或手动修改了 Release 说明，无需重新编译安装包，直接重跑索引工作流即可：

```sh
gh workflow run update-index.yml --ref main
```

也可在本地运行 `pnpm updates:generate [output-dir]` 验证索引生成结果（默认输出至 `.cache/update-site/updates/updates.json`）。
