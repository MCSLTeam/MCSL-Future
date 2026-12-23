# Changelog

All notable changes to MCServerLauncher Future are documented in this file.

## Unreleased

### Security & Control Plane (P0)
- Added `mcsl-client` IAM with Argon2id salted password hashing, HS256 JWT issuance/verification, and RBAC (`admin` / `operator` / `viewer`) persisted to `users.json` and `jwt.secret`.
- Added AES-256-GCM encrypted upstream daemon credential vault (`credentials.json` + `vault.key` mode `0600`).
- Exposed authenticated HTTP APIs on `mcsl-client`: `/api/client/auth/{status,setup,login,logout,me}`, `/api/client/users` CRUD, and `/api/client/nodes` CRUD; `/proxy/{daemon_id}/api/v2` now verifies client sessions and transparently injects vaulted upstream tokens.
- Added optional built-in TLS termination (`--tls-cert` / `--tls-key` / `--daemon-tls-cert` / `--daemon-tls-key`) via `tokio-rustls` + `axum::serve::Listener`.
- Added persistent token storage (`auth_tokens` KV) and revocation in `mcsl-daemon`.
- Added optional `postgres` Cargo feature (`sea-orm/sqlx-postgres`) on `mcsl-core` and `mcsl`.
- Fixed `--client-only` mode so it no longer initializes `DaemonState` or `SqliteStore`.
- Added Ed25519 extension package signing, verification, and `TrustRootStore` in `mcsl-plugin-sdk`.

### WebUI, PWA & Delivery (P2)
- Added installable PWA manifest (`manifest.webmanifest`) with `window-controls-overlay` (WCO) safe-area styles and Service Worker (`sw.js`).
- Added `AuthGate` login/setup view, RBAC user management in `SettingsPage`, and sandboxed `ExtensionFrame` (`sandbox="allow-scripts"` with structured `postMessage` bridge).
- Added multi-stage production `Dockerfile` (Node 24 LTS + Rust + minimal non-root runtime).
- Added multi-platform single-binary release workflow (`.github/workflows/release.yml`).

### Ecosystem Migration (P1)
- Migrated full `MCSL-Plugin-Registry` (`apps/registry`), `MCSL-Plugin-Market` (`apps/market/{api,web,e2e}`), and `MCSL-Plugin-Designer` (`apps/designer`) into the unified pnpm workspace.
