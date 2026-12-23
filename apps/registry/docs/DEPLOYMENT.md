# Deployment guide

The registry is a single stateless-ish Node process; all state lives under
`REGISTRY_DATA_DIR` (index + blobs). Deploy it behind TLS, limit access to
the admin endpoints, and back up the data directory regularly.

## Environment (production)

| Variable | Recommended |
| --- | --- |
| `REGISTRY_HOST` | `0.0.0.0` (behind a proxy) |
| `REGISTRY_PUBLIC_BASE_URL` | `https://plugins.example.com` — used in `downloadUrl` / `iconUrl` links |
| `REGISTRY_ADMIN_KEY` | a long random `mcsr_admin_...` secret (see below) |
| `REGISTRY_MODERATION` | `on` for a public instance |
| `REGISTRY_ALLOW_PUBLIC_REGISTRATION` | `off` if publishers are invited only |
| `REGISTRY_RATE_LIMIT_MAX` | `300` (per IP / minute) |
| `REGISTRY_CORS_ORIGINS` | comma-separated allowed origins (e.g. the market site); empty allows all origins — recommended to set for public deployments |

Generate an admin key:

```bash
printf 'mcsr_admin_%s\n' "$(openssl rand -hex 32)"
```

## Docker

```bash
docker build -t mcsl-plugin-registry .
docker run -d --name mcsl-registry \
  -p 8741:8741 \
  -e REGISTRY_ADMIN_KEY='mcsr_admin_...' \
  -e REGISTRY_PUBLIC_BASE_URL='https://plugins.example.com' \
  -v mcsl-registry-data:/data \
  mcsl-plugin-registry
```

## systemd (bare Node)

```ini
# /etc/systemd/system/mcsl-registry.service
[Unit]
Description=MCSL Plugin Registry
After=network-online.target

[Service]
User=registry
WorkingDirectory=/opt/mcsl-plugin-registry
Environment=REGISTRY_ADMIN_KEY=mcsr_admin_...
Environment=REGISTRY_PUBLIC_BASE_URL=https://plugins.example.com
Environment=REGISTRY_HOST=127.0.0.1
Environment=REGISTRY_PORT=8741
ExecStart=/usr/bin/env node /opt/mcsl-plugin-registry/node_modules/.bin/tsx /opt/mcsl-plugin-registry/src/index.ts
Restart=on-failure
RestartSec=3

[Install]
WantedBy=multi-user.target
```

## Reverse proxy with TLS (nginx)

```nginx
server {
    listen 443 ssl http2;
    server_name plugins.example.com;

    ssl_certificate     /etc/letsencrypt/live/plugins.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/plugins.example.com/privkey.pem;

    client_max_body_size 12m;   # REGISTRY_MAX_PACKAGE_BYTES + slack

    location / {
        proxy_pass http://127.0.0.1:8741;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}

server {
    listen 80;
    server_name plugins.example.com;
    return 301 https://$host$request_uri;
}
```

> Trusting the proxy's `X-Forwarded-For` matters for rate limiting to see
> real client IPs. If you are not behind such a proxy, the registry uses
> the socket IP directly.

## Backups

`GET /api/v1/admin/export` (admin key) returns a JSON backup with the full
index plus every package blob base64-encoded:

```bash
curl -H "authorization: Bearer $ADMIN_KEY" \
  https://plugins.example.com/api/v1/admin/export \
  -o backup-$(date +%F).json
```

Keep the whole `REGISTRY_DATA_DIR` in your backup strategy as well — it is
the source of truth; the export is a portable snapshot.

## Security notes

- Registry API keys are stored as SHA-256 digests only; the raw key is
  shown once at creation/rotation.
- Signature *verification* is intentionally a client concern (clients
  verify against their local trust roots). The registry stores the
  original bytes and the `integrity` metadata unchanged.
- The admin endpoints are the only write surfaces beyond publisher-owned
  routes; keep `REGISTRY_ADMIN_KEY` out of version control and rotate it
  periodically (restart to apply).
- Enable `REGISTRY_MODERATION=on` on public instances so new plugins are
  reviewed before they go live.
