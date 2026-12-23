# Market e2e smoke test

Drives the whole market vertical slice in a real browser (Chromium):

home → search → detail → register → link publisher → publish (upload .mpx,
validate, publish) → my plugins → public browse.

## Run

```bash
# 1. start the registry (with a seeded plugin for the browse checks)
cd ../../MCSL-Plugin-Registry && pnpm seed && pnpm start   # or: REGISTRY_PORT=8741 npx tsx src/index.ts

# 2. start the market with the built frontend
cd ../../MCSL-Plugin-Market
pnpm --filter mcsl-market-web build
MARKET_REGISTRY_URL=http://127.0.0.1:8741 MARKET_WEB_DIST=apps/web/dist npx tsx apps/api/src/index.ts

# 3. run the smoke (requires python3 + playwright: pip install playwright && python -m playwright install chromium)
python3 market_smoke.py
```

The script uses unique usernames/package ids per run, so it can be re-run
against a live registry.
