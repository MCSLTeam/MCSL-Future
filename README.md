<div align="center">

<img src="assets/MCServerLauncherFuture.svg" alt="MCServerLauncher Future Logo" width="112" height="112" />

# MCServerLauncher Future

**Next-generation server management suite — Redefined, Versatile, Easy to use.**

English | [简体中文](README_ZH.md)

[![AGPL-3.0](https://img.shields.io/badge/License-AGPL--3.0%20%2B%20Commercial-4ec820?style=flat-square)](LICENSE)
![Platform](https://img.shields.io/badge/Platform-Windows%20%7C%20Linux%20%7C%20macOS-blue?style=flat-square)
![Rust](https://img.shields.io/badge/Rust-2024%20Edition-orange?style=flat-square&logo=rust)
![WebUI](https://img.shields.io/badge/WebUI-React%2019%20%2B%20HeroUI-61dafb?style=flat-square&logo=react)

</div>

> **Unified Monorepo (2.0)**: MCServerLauncher Future ships as a single zero-dependency Rust + React (HeroUI) binary (`mcsl`) embedding the pure WebUI, alongside the migrated plugin ecosystem apps (`apps/registry`, `apps/market`, `apps/designer`).

## Overview

MCServerLauncher Future is the next generation of server management software for Minecraft servers and general console applications, evolving from [MCServerLauncher 2](https://github.com/MCSLTeam/MCSL2).

## Repository Layout

- `crates/mcsl` — Unified single-binary launcher (`mcsl`, `--client-only`, `--daemon-only`, `--tls-cert/--tls-key`, `--daemon-tls-cert/--daemon-tls-key`)
- `crates/client` — Control plane IAM (Argon2id + HS256 JWT + RBAC), AES-256-GCM credential vault, optional TLS listener, TOFU-pinned `/proxy/{daemon_id}/api/v2` WebSocket relay, and embedded WebUI
- `crates/daemon` — Process/PTY/file/instance daemon with persistent auth tokens and optional `postgres` storage feature (`--features postgres`)
- `crates/core` — Domain models, SeaORM persistence, and runtime abstractions
- `crates/protocol` — Shared MFP v2.0 JSON-RPC / WebSocket protocol definitions
- `crates/plugin-sdk` — Out-of-process plugin SDK with Ed25519 signature verification & trust roots
- `apps/web` — React 19 + HeroUI WebUI / installable PWA (WCO, Service Worker, sandboxed `ExtensionFrame`)
- `apps/registry` — Plugin registry service
- `apps/market` — Plugin marketplace (`api`, `web`, `e2e`)
- `apps/designer` — Plugin & extension template designer
- `packages/*` — Shared TypeScript protocol client, locales, and UI kit

## Features

- **Single-Binary & Docker Deployment**: Ship one standalone executable (`mcsl`) with embedded WebUI, run control plane and daemon separately, or deploy via the multi-stage `Dockerfile`.
- **Hardened Security**: First-run admin setup, Argon2id + HS256 JWT auth, `admin`/`operator`/`viewer` RBAC, AES-256-GCM encrypted upstream daemon credential vault, optional built-in TLS, TOFU pinning for `wss://` relays, and Ed25519 extension signing.
- **Multi-Node & Instance Management**: Manage Minecraft servers and general console processes across multiple hosts via authenticated `/proxy/{daemon_id}/api/v2` relays.
- **Real-Time Terminal & Monitoring**: Low-latency interactive PTY console powered by `xterm.js`, live process status, and resource telemetry.
- **Built-In File Manager & Editor**: Browse, upload/download, and safely edit server configuration files directly in the browser with offline Monaco Editor.
- **Desktop-Like WebUI & PWA**: Responsive React 19 + HeroUI interface with Window Controls Overlay (WCO), Service Worker offline shell, and multi-language localization.
- **Extensible Plugin Ecosystem**: Sandboxed out-of-process plugins, `sandbox="allow-scripts"` iframe UI hosting, plus integrated Registry, Market, and Designer apps.

## Quick Start

```bash
# Build WebUI and workspace
pnpm install
pnpm -r --if-present build
cargo build --bin mcsl

# Run unified single-binary (control plane + local daemon)
./target/debug/mcsl

# Run control plane only with TLS
./target/debug/mcsl --client-only --tls-cert cert.pem --tls-key key.pem
```

## Verification Commands

```bash
cargo fmt --all --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
cargo check -p mcsl-core --features postgres
pnpm typecheck && pnpm lint && pnpm test
```

## Runtime Requirements

- **Operating System**:
  - **Windows**: Windows 10 / 11 or Windows Server 2019+ (`x86_64`, `ARM64`)
  - **Linux**: Modern distributions with `glibc 2.28+` (`x86_64`, `ARM64`)
  - **macOS**: macOS 12+ (`x86_64`, Apple Silicon `ARM64`)
- **Runtime Dependencies**: **None** — distributed as a standalone single binary with embedded WebUI (no .NET, Node.js, or external WebView required).
- **Browser (for WebUI / PWA)**: Any modern Chromium-based browser (Chrome / Edge 110+), Firefox 115+, or Safari 16.4+.
- **Managed Servers (Optional)**: Install the corresponding runtime only for the servers you manage (e.g., Java `8–25` for Minecraft servers).

## Development Requirements

- **Rust**: Stable toolchain (`2024` edition, MSRV `1.85+`)
- **Node.js & pnpm**: Node.js `24 LTS` + `pnpm` `12+`

## Contribute

- Translations: <https://translate.mcsl.com.cn/engage/mcsl-future/>
- Issues: [Open an issue](https://github.com/MCSLTeam/MCServerLauncher-Future/issues/new/choose)
- Pull Requests: [Submit a PR](https://github.com/MCSLTeam/MCServerLauncher-Future/compare)

## Contact

- Email: [services@mcsl.com.cn](mailto:services@mcsl.com.cn)
- QQ Group 1: [733951376](https://qm.qq.com/q/WtVCQWSBEe)
- QQ Group 2: [1025218881](https://qm.qq.com/q/ljxb0XpSEi)

## License

- **Core Applications** (`mcsl`, `mcsl-daemon`, `mcsl-client`, `apps/*`): Licensed under the [GNU Affero General Public License v3.0 only](LICENSE) (`AGPL-3.0-only`). For closed-source commercial, OEM, or hosted SaaS licensing without AGPL-3.0 obligations, please contact [services@mcsl.com.cn](mailto:services@mcsl.com.cn).
- **SDK & Protocol Libraries** (`crates/protocol`, `crates/plugin-sdk`, `@mcslteam/mcsl-protocol-ts`): Licensed under the [Apache License, Version 2.0](LICENSE-APACHE) (`Apache-2.0`).
- **Contributions**: By submitting a Pull Request, you agree to the [MCSLTeam CLA](CLA.md).

Copyright © 2022-2026 MCSLTeam. All rights reserved.
