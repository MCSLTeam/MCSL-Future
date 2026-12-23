import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import { buildMarketApp } from "./app.ts";
import { UserStore } from "./users.ts";
import { RegistryClient } from "./registry.ts";

const rootDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const port = Number(process.env.MARKET_PORT ?? 8742);
const host = process.env.MARKET_HOST ?? "127.0.0.1";
const dataDir = process.env.MARKET_DATA_DIR ?? join(rootDir, "data");
const cookieSecret = process.env.MARKET_SECRET ?? "mcsl-market-dev-secret-change-me";
const registryBaseUrl = process.env.MARKET_REGISTRY_URL ?? "http://127.0.0.1:8741";
const webDistDir = (() => {
  const raw = process.env.MARKET_WEB_DIST ?? join(rootDir, "apps", "web", "dist");
  return raw.startsWith("/") || /^[A-Za-z]:\\/.test(raw) ? raw : join(rootDir, raw);
})();
const adminUsers = (process.env.MARKET_ADMIN_USERS ?? "")
  .split(",")
  .map((username) => username.trim().toLowerCase())
  .filter((username) => username.length > 0);
const registryAdminKey = process.env.MARKET_REGISTRY_ADMIN_KEY;

const users = new UserStore(dataDir, cookieSecret);
const registry = new RegistryClient(registryBaseUrl);
const { app } = await buildMarketApp({
  config: {
    dataDir,
    cookieSecret,
    registryBaseUrl,
    webDistDir,
    adminUsers,
    registryAdminKey,
  },
  users,
  registry,
});

try {
  await app.listen({ port, host });
  console.log(
    `[market] MCSL Plugin Market listening on http://${host}:${port} (registry: ${registryBaseUrl}, data: ${dataDir})`,
  );
} catch (error) {
  console.error("[market] failed to start:", error);
  process.exit(1);
}
