# MCSL Plugin Registry — API Contract

Base URL: `http://127.0.0.1:8741` (configurable via `REGISTRY_PORT` /
`REGISTRY_PUBLIC_BASE_URL`).

All JSON responses use the error shape `{ "error": "<code>", "message": "..." }`
for failures. Errors: `400 bad_request`, `401 unauthorized`, `403 forbidden`,
`404 not_found`, `409 conflict`, `410 gone`, `413 payload_too_large`,
`422 validation_failed`.

## Public endpoints

### `GET /api/v1/health`

```json
{ "status": "ok", "service": "mcsl-plugin-registry", "version": "0.1.0", "plugins": 3, "publishers": 2 }
```

### `GET /api/v1/categories`

```json
{ "categories": [ { "id": "monitoring", "name": "Monitoring", "description": "..." } ] }
```

### `GET /api/v1/plugins`

Query: `q` (full-text), `category`, `target` (`client`|`daemon`),
`publisher` (slug), `sort` (`updated`|`downloads`|`name`|`created`),
`order` (`asc`|`desc`), `page`, `pageSize` (≤100).

Only published plugins with at least one published version are listed.

```json
{
  "total": 1, "page": 1, "pageSize": 20, "sort": "updated", "order": "desc",
  "plugins": [{
    "id": "community.example.status",
    "displayName": "Status Panel",
    "summary": "Live server status panel",
    "publisher": { "id": "p_...", "slug": "community.example" },
    "categories": ["monitoring"], "keywords": ["status"],
    "targets": { "client": true, "daemon": false },
    "license": null,
    "latestVersion": "1.2.0",
    "publishedAt": "2026-08-30T12:00:00.000Z",
    "updatedAt": "2026-08-30T12:00:00.000Z",
    "downloads": 42
  }]
}
```

### `GET /api/v1/plugins/:id`

Same fields as the list item plus `description`, `homepage`, `repository`
and the ordered `versions` array:

```json
{
  "versions": [{
    "version": "1.2.0",
    "releasedAt": "2026-08-30T12:00:00.000Z",
    "changelog": "Fixed refresh",
    "sha256": "<64 hex>",
    "sizeBytes": 4096,
    "downloadCount": 40,
    "targets": { "client": true, "daemon": false },
    "runtime": { "ui": "[1.0.0,2.0.0)", "daemonApi": "[1.0.0,2.0.0)" },
    "signed": false,
    "downloadUrl": "http://127.0.0.1:8741/api/v1/plugins/community.example.status/versions/1.2.0/download"
  }]
}
```

When the request carries a valid owner API key, `status` and `moderation`
are also returned and unpublished versions are included.

### `GET /api/v1/plugins/:id/versions/:version`

Version summary for one version (404 unless published, or owned).

### `GET /api/v1/plugins/:id/versions/:version/download`

The original `.mpx` bytes (`application/zip`). Headers:
`Content-Disposition: attachment`, `X-MCSL-SHA256`, `X-MCSL-Size`.
Download counters are incremented here. 404 when unpublished, 410 when the
blob is missing on disk.

### `GET /api/v1/plugins/:id/versions/:version/manifest`

The normalized manifest JSON that shipped in the package.

### `POST /api/v1/validate`

Multipart body with a `package` file part (`.mpx`). Returns the validation
report without storing anything:

```json
{
  "ok": true,
  "packageId": "community.example.status",
  "version": "1.2.0",
  "sha256": "<64 hex>",
  "sizeBytes": 4096,
  "targets": { "client": true, "daemon": false },
  "manifest": { "...": "..." },
  "diagnostics": []
}
```

On failure: HTTP 422 with `ok: false` and structured `diagnostics`
(`code`, `path`, `message`).

### `GET /schemas/:file`

Public mirror of the schemas in `schemas/` (e.g.
`/schemas/mcsl-extension-1.0.schema.json`).

## Publisher endpoints

All require `Authorization: Bearer <api key>`.

### `POST /api/v1/publishers`

Body: `{ "slug", "name", "email"?, "homepage"? }`. Creates the publisher and
returns a brand-new API key:

```json
{ "publisher": { "id": "p_...", "slug": "acme", "name": "ACME", "roles": ["publisher"], "createdAt": "..." },
  "apiKey": { "id": "k_...", "secret": "mcsr_...", "note": "Store this secret now; it will not be shown again." } }
```

`slug` must match `^[a-z0-9][a-z0-9._-]{1,63}$` and be unique. Disabled when
`REGISTRY_ALLOW_PUBLIC_REGISTRATION=off`.

### `GET /api/v1/me`

Publisher profile + active keys (id, name, createdAt, lastUsedAt).

### `POST /api/v1/me/keys/:keyId/rotate`

Revokes the old key, returns a new secret. `DELETE /api/v1/me/keys/:keyId`
revokes without replacement.

### `GET /api/v1/me/plugins`

All plugins owned by the caller, including drafts/unpublished and
per-version status.

### `POST /api/v1/plugins` — publish a new plugin

Multipart parts: `package` (file, required), `summary`, `description`,
`changelog`, `categories` (JSON string array), `keywords` (JSON string
array), `homepage`, `repository`, `license`.

Flow: validate `.mpx` → 422 on failure; 409 if `package.id` is already
registered (use the versions endpoint); otherwise create the plugin (status
`published`, or `draft` + `moderation.pending` when
`REGISTRY_MODERATION=on`) and store the blob. Returns the full detail.

### `POST /api/v1/plugins/:id/versions` — publish a new version

Multipart parts: `package` (required), `changelog`. The uploaded
`package.id` must match `:id` (422 `package_id_mismatch` otherwise); the
version must be new (409 `version_exists`). The new version inherits the
plugin's current visibility.

### `PATCH /api/v1/plugins/:id`

JSON body with any of `displayName`, `summary`, `description`, `categories`
(JSON string array), `keywords` (JSON string array), `homepage`,
`repository`, `license` (null clears a field).

### `POST /api/v1/plugins/:id/publish` | `unpublish`

Flip plugin visibility. `POST
/api/v1/plugins/:id/versions/:version/publish` | `unpublish` flips a single
version.

### `DELETE /api/v1/plugins/:id/versions/:version`

Hard-deletes a version and its blob. Refused for the last remaining
version (archive the plugin instead).

### `DELETE /api/v1/plugins/:id`

Archives the plugin (kept in the index with status `archived`).

## Admin endpoints

Admin role keys (created via `REGISTRY_ADMIN_KEY`) only.

### `GET /api/v1/admin/moderation/queue`

Plugins with `moderation.state === "pending"`.

### `POST /api/v1/admin/plugins/:id/approve`

Sets moderation `approved` and status `published`.

### `POST /api/v1/admin/plugins/:id/reject`

Body `{ "reason": "..." }`; sets moderation `rejected` and keeps the plugin
in `draft`.

### `GET /api/v1/admin/plugins`, `GET /api/v1/admin/publishers`

Full inventory.

### `POST /api/v1/admin/publishers/:id/ban` | `unban`

Bans instantly invalidate every key of that publisher.

## Notes

- Semver ordering uses `semver` (prerelease-aware).
- `latestVersion` is the newest *published* version; `downloads` sums all
  version counters.
- Unpublished/archived/draft plugins are invisible to anonymous clients
  (404), but visible to their owner with the API key.
