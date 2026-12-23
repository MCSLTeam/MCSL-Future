<div align="center">

<img src="assets/MCServerLauncherFuture.svg" alt="MCServerLauncher Future Logo" width="112" height="112" />

# MCServerLauncher Future

**新一代 Minecraft 与通用控制台服务器管理套件 —— 全新设计、功能全面、简单上手。**

简体中文 | [English](README.md)

[![AGPL-3.0](https://img.shields.io/badge/License-AGPL--3.0%20%2B%20Commercial-4ec820?style=flat-square)](LICENSE)
![平台](https://img.shields.io/badge/Platform-Windows%20%7C%20Linux%20%7C%20macOS-blue?style=flat-square)
![Rust](https://img.shields.io/badge/Rust-2024%20Edition-orange?style=flat-square&logo=rust)
![WebUI](https://img.shields.io/badge/WebUI-React%2019%20%2B%20HeroUI-61dafb?style=flat-square&logo=react)

</div>

> **统一 Monorepo（2.0）**：MCServerLauncher Future 以内嵌纯 WebUI 的零依赖单文件可执行程序（`mcsl`）交付，同时整合了已迁移的插件生态应用（`apps/registry`、`apps/market`、`apps/designer`）。

## 概览

MCServerLauncher Future 是新一代服务器管理软件，作为 [MCServerLauncher 2](https://github.com/MCSLTeam/MCSL2) 的下一世代产品，提供统一的多节点、多实例、控制台与文件管理体验。

## 仓库结构

- `crates/mcsl` — 统一单文件入口（`mcsl`、`--client-only`、`--daemon-only`、`--tls-cert/--tls-key`、`--daemon-tls-cert/--daemon-tls-key`）
- `crates/client` — 控制面 IAM（Argon2id + HS256 JWT + RBAC）、AES-256-GCM 凭据保险库、可选内置 TLS、支持 TOFU 指纹钉扎的 `/proxy/{daemon_id}/api/v2` WS 代理与内嵌 WebUI
- `crates/daemon` — 进程 / PTY / 文件 / 实例节点服务，支持 `auth_tokens` 持久化与可选 `postgres` feature（`--features postgres`）
- `crates/core` — 领域模型、SeaORM 持久化与运行时抽象
- `crates/protocol` — MFP v2.0 JSON-RPC / WebSocket 共享协议
- `crates/plugin-sdk` — 进程外插件 SDK，支持 Ed25519 签名校验与信任根管理
- `apps/web` — React 19 + HeroUI WebUI / 可安装 PWA（WCO、Service Worker、沙箱 `ExtensionFrame`）
- `apps/registry` — 插件注册表服务
- `apps/market` — 插件市场（`api`、`web`、`e2e`）
- `apps/designer` — 插件与扩展模板设计器
- `packages/*` — 共享 TS 协议客户端、多语言包与 UI 组件库

## 核心特性

- **单文件与 Docker 部署**：内置完整 WebUI 的单一可执行文件（`mcsl`），支持控制端与节点端分离部署及多阶段 `Dockerfile` 生产镜像。
- **纵深安全能力**：首次初始化管理员、Argon2id + HS256 JWT 登录态、`admin`/`operator`/`viewer` RBAC、AES-256-GCM 加密上游节点凭据保险库、可选内置 TLS、`wss://` TOFU 指纹钉扎与 Ed25519 扩展签名。
- **多节点与多实例管理**：通过鉴权 `/proxy/{daemon_id}/api/v2` 代理集中管理多台主机上的 Minecraft 服务端及通用控制台进程。
- **实时终端与状态监控**：基于 `xterm.js` 的低延迟交互式 PTY 控制台，实时查看进程状态与资源占用。
- **内置文件管理与编辑器**：在浏览器中直接浏览、上传/下载文件，并通过离线 Monaco Editor 在线编辑服务端配置。
- **现代化 WebUI 与 PWA**：基于 React 19 + HeroUI 的响应式界面，支持 WCO 无边框 PWA 桌面级体验、Service Worker 与多语言国际化。
- **可扩展插件生态**：支持沙箱隔离的进程外插件与 `sandbox="allow-scripts"` iframe 前端扩展托管，配套整合的 Registry、Market 与 Designer。

## 快速开始

```bash
# 构建前端工作区与后端二进制
pnpm install
pnpm -r --if-present build
cargo build --bin mcsl

# 启动一体式单文件（控制端 + 本地节点端）
./target/debug/mcsl

# 仅启动控制端并启用内置 TLS
./target/debug/mcsl --client-only --tls-cert cert.pem --tls-key key.pem
```

## 验证命令

```bash
cargo fmt --all --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
cargo check -p mcsl-core --features postgres
pnpm typecheck && pnpm lint && pnpm test
```

## 运行环境

- **操作系统**：
  - **Windows**：Windows 10 / 11 或 Windows Server 2019+（`x86_64`、`ARM64`）
  - **Linux**：主流发行版，`glibc 2.28+`（`x86_64`、`ARM64`）
  - **macOS**：macOS 12+（`x86_64`、Apple Silicon `ARM64`）
- **运行时依赖**：**无** —— 内嵌完整 WebUI 的单一可执行文件，无需预装 .NET、Node.js 或外部 WebView。
- **浏览器（WebUI / PWA）**：现代 Chromium 内核浏览器（Chrome / Edge 110+）、Firefox 115+ 或 Safari 16.4+。
- **托管服务端依赖（按需）**：仅需按你实际运行的服务端安装对应环境（例如运行 Minecraft 服务端所需的 Java `8–25`）。

## 开发环境要求

- **Rust**：Stable 工具链（`2024` Edition，MSRV `1.85+`）
- **Node.js & pnpm**：Node.js `24 LTS` + `pnpm` `12+`

## 贡献

- 国际化翻译：<https://translate.mcsl.com.cn/engage/mcsl-future/>
- 问题反馈：[提交 Issue](https://github.com/MCSLTeam/MCServerLauncher-Future/issues/new/choose)
- 代码贡献：[提交 Pull Request](https://github.com/MCSLTeam/MCServerLauncher-Future/compare)

## 联系我们

- 电子邮件：[services@mcsl.com.cn](mailto:services@mcsl.com.cn)
- QQ群1：[733951376](https://qm.qq.com/q/WtVCQWSBEe)
- QQ群2：[1025218881](https://qm.qq.com/q/V2blZlJOee)

## 开源许可证

- **核心程序**（`mcsl`、`mcsl-daemon`、`mcsl-client`、`apps/*`）：采用 [GNU Affero General Public License v3.0 only](LICENSE)（`AGPL-3.0-only`）许可。如需闭源商用、OEM 贴牌或 SaaS 托管豁免，请联系 [services@mcsl.com.cn](mailto:services@mcsl.com.cn) 获取商业许可。
- **SDK 与协议库**（`crates/protocol`、`crates/plugin-sdk`、`@mcslteam/mcsl-protocol-ts`）：采用 [Apache License, Version 2.0](LICENSE-APACHE)（`Apache-2.0`）许可。
- **贡献协议**：向本仓库提交 Pull Request 即表示同意 [MCSLTeam CLA](CLA.md)。

版权所有 © 2022-2026 MCSLTeam。保留所有权利。
