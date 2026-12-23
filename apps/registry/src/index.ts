import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { readFileSync } from "node:fs";

import { buildRegistryApp } from "./app.ts";
import { RegistryStore } from "./store.ts";
import { SchemaValidator } from "./validate.ts";
import type { RegistryConfig } from "./types.ts";

const rootDir = join(dirname(fileURLToPath(import.meta.url)), "..");

const port = Number(process.env.REGISTRY_PORT ?? 8741);
const host = process.env.REGISTRY_HOST ?? "127.0.0.1";
const dataDir = process.env.REGISTRY_DATA_DIR ?? join(rootDir, "data");
const publicBaseUrl =
  process.env.REGISTRY_PUBLIC_BASE_URL ?? `http://127.0.0.1:${port}`;
const moderation = (process.env.REGISTRY_MODERATION ?? "off") === "on";
const bootstrapAdminKey = process.env.REGISTRY_ADMIN_KEY;
const maxPackageBytes = Number(process.env.REGISTRY_MAX_PACKAGE_BYTES ?? 10 * 1024 * 1024);
const allowPublicRegistration =
  (process.env.REGISTRY_ALLOW_PUBLIC_REGISTRATION ?? "on") === "on";
const corsOrigins = (process.env.REGISTRY_CORS_ORIGINS ?? "")
  .split(",")
  .map((origin) => origin.trim())
  .filter((origin) => origin.length > 0);
const rateLimitMax = Number(process.env.REGISTRY_RATE_LIMIT_MAX ?? 300);
const rateLimitWindowMs = Number(process.env.REGISTRY_RATE_LIMIT_WINDOW_MS ?? 60_000);

const config: RegistryConfig = {
  dataDir,
  publicBaseUrl,
  moderation,
  bootstrapAdminKey,
  maxPackageBytes,
  allowPublicRegistration,
  corsOrigins,
  rateLimitMax: Number.isFinite(rateLimitMax) ? rateLimitMax : 0,
  rateLimitWindowMs: Number.isFinite(rateLimitWindowMs) ? rateLimitWindowMs : 60_000,
};

const store = new RegistryStore(dataDir);
if (bootstrapAdminKey) {
  await store.ensureAdminPublisher(bootstrapAdminKey);
}

const schemaJson = readFileSync(join(rootDir, "schemas", "mcsl-extension-1.0.schema.json"), "utf8");
const schema = new SchemaValidator(schemaJson);

const { app } = await buildRegistryApp({ config, store, schema });

try {
  await app.listen({ port, host });
  console.log(
    `[registry] MCSL Plugin Registry listening on http://${host}:${port} (data: ${dataDir}, moderation: ${moderation ? "on" : "off"})`,
  );
} catch (error) {
  console.error("[registry] failed to start:", error);
  process.exit(1);
}
