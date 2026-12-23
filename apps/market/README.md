# MCSL Plugin Market

The **user-facing frontend + backend** of the MCSL Future extension system.
People browse and install extensions here; publishers upload, update and
delete their plugins here. All of that flows through the
[MCSL Plugin Registry](../MCSL-Plugin-Registry) public API — the market
never stores packages itself.

| Product | Role |
| --- | --- |
| `MCSL-Plugin-Registry` | **Public API** — hosts `.mpx` packages, validates uploads, publisher auth, moderation. |
| `MCSL-Plugin-Market` | **User site** — browse/search/detail/download + publisher portal (upload/update/delete). |
| `MCSL-Plugin-Designer` | **Developer tooling** — author manifest/UI/theme, build + preview `.mpx` in the browser. |

## Architecture

```text
Browser (Vite + React + Tailwind v4)
        │  /api/* (same origin)
        ▼
Market API (Fastify, apps/api)
   ├── user accounts (scrypt hashes, HMAC sessions)
   ├── publisher key vault (AES-256-GCM, key derived from MARKET_SECRET)
   └── registry client (server-side fetch proxy)
        │
        ▼
Registry public API (http://127.0.0.1:8741 by default)
```

Security model:

- The browser never talks to the registry directly and never sees registry
  API keys — they are encrypted at rest in the market's vault and only
  decrypted server-side per request.
- Registry API keys are shown once at creation/rotation and stored only as
  SHA-256 digests by the registry.
- The registry is the validation authority: every upload is re-validated
  against the public `.mpx` schema and structural rules on the registry
  side (the market passes bytes through untouched).

## Quickstart

```bash
# 1. start the registry (separate product)
cd ../MCSL-Plugin-Registry && pnpm install && pnpm dev   # port 8741

# 2. market api + web
pnpm install
pnpm dev          # api on :8742, web dev server on :5173 (proxies /api)
```

Production:

```bash
pnpm --filter mcsl-market-web build      # builds apps/web/dist
pnpm --filter mcsl-market-api start      # serves API + dist on :8742
```

## Configuration (market API)

| Variable | Default | Meaning |
| --- | --- | --- |
| `MARKET_PORT` | `8742` | API + static site port |
| `MARKET_HOST` | `127.0.0.1` | Bind host |
| `MARKET_DATA_DIR` | `./data` | `users.json` (accounts + encrypted keys) |
| `MARKET_SECRET` | dev value | Session signing + vault key derivation. **Set this in production.** |
| `MARKET_REGISTRY_URL` | `http://127.0.0.1:8741` | Registry public API base URL |
| `MARKET_WEB_DIST` | `apps/web/dist` | Built frontend directory (served statically) |
| `MARKET_ADMIN_USERS` | – | Comma-separated usernames granted the market admin role |
| `MARKET_REGISTRY_ADMIN_KEY` | – | Registry admin key used to proxy moderation/backup endpoints |

## Market API

Public:

- `GET /api/health`
- `GET /api/categories`
- `GET /api/plugins?q=&category=&target=&sort=&page=&pageSize=`
- `GET /api/plugins/:id`
- `GET /api/plugins/:id/versions/:version/download`
- `POST /api/validate` (multipart `package`) — validate `.mpx` before publishing

Auth (session cookie):

- `POST /api/auth/register` · `POST /api/auth/login` · `POST /api/auth/logout` · `GET /api/auth/me`
- `POST /api/auth/forgot-password` · `POST /api/auth/reset-password` · `POST /api/auth/verify-email`
  (one-time signed tokens; self-hosted deployments get the token in the
  response until an SMTP transport is wired in)
- `POST /api/auth/forgot-password` · `POST /api/auth/reset-password` · `POST /api/auth/verify-email`
  (one-time signed tokens; this build returns tokens in the response for
  self-hosted use — wire an SMTP transport to email them in production)

Publisher (session + linked registry publisher):

- `GET /api/publisher` · `POST /api/publisher/register` · `POST /api/publisher/keys/rotate` · `DELETE /api/publisher/keys`
- `GET /api/publisher/plugins`
- `POST /api/publisher/plugins` (multipart publish)
- `POST /api/publisher/plugins/:id/versions` (multipart new version)
- `PATCH /api/publisher/plugins/:id` (metadata)
- `POST /api/publisher/plugins/:id/publish|unpublish`
- `POST /api/publisher/plugins/:id/versions/:version/publish|unpublish`
- `DELETE /api/publisher/plugins/:id/versions/:version` · `DELETE /api/publisher/plugins/:id`

## Pages

- **Browse** (`/`) — search, category chips, sort, paginated grid.
- **Plugin detail** (`/plugins/:id`) — description (Markdown), versions,
  SHA-256, install instructions, download, and an "Install with MCSL client"
  button that hands off to the desktop client via the `mcsl://` URI scheme.
- **Sign in / Create account** (`/login`, `/register`) — includes a
  forgot-password flow and email-verification support.
- **Language** — the UI ships with an en / 简体中文 toggle (persisted).
- **Dashboard** (`/dashboard`) — link/unlink a registry publisher, rotate
  the vaulted API key, list your extensions.
- **Publish** (`/publish`) — drag & drop `.mpx`, validate first, fill
  listing metadata, publish.
- **Manage** (`/manage/:id`) — edit metadata, publish a new version,
  publish/unpublish/delete versions, archive the plugin.
- **Admin** (`/admin`) — moderation queue (approve/reject), publisher ban/unban,
  registry backup download (role-gated via `MARKET_ADMIN_USERS`).

## Tests

```bash
pnpm --filter mcsl-market-api test   # vitest: spins up the real registry in-process
```

The integration suite boots the **actual registry** on an ephemeral port and
drives the market through the whole lifecycle: register → login → link
publisher → publish → list → download → new version → patch → unpublish →
delete → rotate/revoke key.

## Development notes

- The web dev server proxies `/api` to the market API, so you can run
  `pnpm dev:web` against a running `pnpm dev:api`.
- Sessions are HMAC-signed tokens in an httpOnly cookie (7 days).
- Passwords are scrypt-hashed with per-user salts.
