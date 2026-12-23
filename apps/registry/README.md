# MCSL Plugin Registry

The **public API** of the MCSL Future extension system. It hosts `.mpx`
extension packages (the unified client/daemon extension format), their
normalized manifests, and the publisher/moderation metadata around them.

It is one of three sibling products in this workspace:

| Product | Role |
| --- | --- |
| `MCSL-Plugin-Registry` | **Public API** — hosts, validates, lists and serves `.mpx` packages; publisher auth; moderation. |
| `MCSL-Plugin-Market` | User-facing site — browse, search, detail, install/download, and a publisher portal that uploads/updates/deletes plugins through the registry API. |
| `MCSL-Plugin-Designer` | Developer tooling — author `manifest.json` / UI schema / theme, build a valid `.mpx` in the browser, validate and preview it. |

The WPF and Web clients install directly from this API
(`GET /api/v1/plugins/:id/versions/:version/download`); the market and
designer are thin consumers.

## Quickstart

```bash
pnpm install
pnpm dev            # tsx watch, listens on http://127.0.0.1:8741
# or
pnpm start
pnpm test           # vitest (31 tests)
pnpm lint           # tsc --noEmit
```

The registry stores everything under `./data`:

```text
data/
├── index.json        # publishers, plugins, versions, categories (atomic writes)
└── blobs/<packageId>/<version>.mpx
```

## Configuration (env)

| Variable | Default | Meaning |
| --- | --- | --- |
| `REGISTRY_PORT` | `8741` | HTTP port |
| `REGISTRY_HOST` | `127.0.0.1` | Bind host |
| `REGISTRY_DATA_DIR` | `./data` | Index + blob directory |
| `REGISTRY_PUBLIC_BASE_URL` | `http://127.0.0.1:8741` | Used for `downloadUrl` links in API responses |
| `REGISTRY_MODERATION` | `off` | `on` → new plugins start `draft` and wait for moderator approval |
| `REGISTRY_ADMIN_KEY` | – | Bootstrap admin API key (`mcsr_admin_...`); creates/ensures the `registry-admin` publisher |
| `REGISTRY_ALLOW_PUBLIC_REGISTRATION` | `on` | `off` → only admins can create publishers |
| `REGISTRY_MAX_PACKAGE_BYTES` | `10485760` | Upload limit (default matches the client validator) |
| `REGISTRY_RATE_LIMIT_MAX` | `300` | Per-IP requests per window; `0` disables |
| `REGISTRY_RATE_LIMIT_WINDOW_MS` | `60000` | Rate limit window |
| `REGISTRY_CORS_ORIGINS` | – | Comma-separated allowed origins; empty allows all (public read API, browser clients need cross-origin reads) |

## API overview

See [`docs/API.md`](docs/API.md) for the full contract (paths, shapes, examples).

```text
Public
  GET  /api/v1/health
  GET  /api/v1/categories
  GET  /api/v1/plugins?q=&category=&target=&publisher=&sort=&order=&page=&pageSize=
  GET  /api/v1/plugins/:id
  GET  /api/v1/plugins/:id/versions
  GET  /api/v1/plugins/:id/versions/:version
  GET  /api/v1/plugins/:id/versions/:version/download
  GET  /api/v1/plugins/:id/versions/:version/manifest
  GET  /api/v1/plugins/:id/icon               (first image resource, latest version)
  GET  /api/v1/plugins/:id/updates?from=<v>   (update discovery)
  POST /api/v1/validate                        (validate .mpx, nothing stored)
  GET  /schemas/mcsl-extension-1.0.schema.json (public schema mirror)

Publisher (Authorization: Bearer <key>)
  POST   /api/v1/publishers                    (register; returns API key once)
  GET    /api/v1/me
  POST   /api/v1/me/keys/:keyId/rotate
  DELETE /api/v1/me/keys/:keyId
  GET    /api/v1/me/plugins
  POST   /api/v1/plugins                       (multipart: package + metadata)
  POST   /api/v1/plugins/:id/versions          (multipart: new version)
  PATCH  /api/v1/plugins/:id                   (metadata)
  POST   /api/v1/plugins/:id/publish | unpublish
  POST   /api/v1/plugins/:id/versions/:version/publish | unpublish
  DELETE /api/v1/plugins/:id/versions/:version
  DELETE /api/v1/plugins/:id                   (archive)

Admin (admin role key)
  GET  /api/v1/admin/moderation/queue
  POST /api/v1/admin/plugins/:id/approve | reject
  GET  /api/v1/admin/plugins
  GET  /api/v1/admin/publishers
  POST /api/v1/admin/publishers/:id/ban | unban
  GET  /api/v1/admin/export                    (index + all package blobs, for backups)
```

## Publishing workflow

```bash
# 1. register a publisher (get the API key — shown once)
curl -X POST http://127.0.0.1:8741/api/v1/publishers \
  -H 'content-type: application/json' \
  -d '{"slug":"my-team","name":"My Team","email":"ops@example.com"}'

# 2. publish a validated .mpx
curl -X POST http://127.0.0.1:8741/api/v1/plugins \
  -H "authorization: Bearer mcsr_..." \
  -F 'summary=Status panel for my server' \
  -F 'description=Longer markdown description' \
  -F 'categories=["monitoring"]' \
  -F 'keywords=["status","metrics"]' \
  -F 'package=@dist/my-plugin.mpx'

# 3. later: publish a new version, update metadata, unpublish, archive
curl -X POST  http://127.0.0.1:8741/api/v1/plugins/community.example.status/versions \
  -H "authorization: Bearer mcsr_..." -F 'changelog=Fixed X' -F 'package=@dist/my-plugin-2.mpx'
```

## Validation model

Every upload is validated before storage:

1. ZIP structure safety — UTF-8 names, stored/deflate only, no encryption,
   no multi-disk, no zip-slip, duplicate/oversized entries rejected.
2. `manifest.json` must conform to the public
   `mcsl-extension-1.0.schema.json` (compiled with Ajv 2020-12).
3. Focused structural rules shared with the client validators — every
   declared payload must exist with a matching SHA-256; every entry (except
   `signatures/`) must be declared in the manifest; `signatures/` is only
   allowed when `integrity.signed === true`; versions must be semver.

Trust/signature verification remains a *client* concern (clients verify
against their local trust roots). The registry stores `integrity` metadata
and re-serves the original bytes, so clients can verify unchanged.

## Development notes

- `pnpm seed` registers the `mcsl-demo` publisher and publishes a demo
  package (run with `REGISTRY_ADMIN_KEY` if moderation is on).
- All mutations are serialized by an in-process mutex and written
  atomically (temp file + rename); a crash cannot corrupt the index.
- API keys are stored as SHA-256 digests; the raw secret is only shown once
  at creation/rotation.
