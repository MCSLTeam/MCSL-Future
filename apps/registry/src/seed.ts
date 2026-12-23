/**
 * Demo seed for the registry.
 *
 * Creates/ensures the `mcsl-demo` publisher and publishes a tiny valid
 * client-only `.mpx` so the registry is not empty on first run.
 *
 * Usage:  REGISTRY_ADMIN_KEY=... pnpm seed
 */

import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { createHash } from "node:crypto";

import { buildRegistryApp } from "./app.ts";
import { RegistryStore } from "./store.ts";
import { SchemaValidator } from "./validate.ts";
import type { RegistryConfig } from "./types.ts";

const rootDir = join(dirname(fileURLToPath(import.meta.url)), "..");
const port = Number(process.env.REGISTRY_PORT ?? 8741);
const dataDir = process.env.REGISTRY_DATA_DIR ?? join(rootDir, "data");
const moderation = (process.env.REGISTRY_MODERATION ?? "off") === "on";
const config: RegistryConfig = {
  dataDir,
  publicBaseUrl: process.env.REGISTRY_PUBLIC_BASE_URL ?? `http://127.0.0.1:${port}`,
  moderation,
  bootstrapAdminKey: process.env.REGISTRY_ADMIN_KEY,
  maxPackageBytes: 10 * 1024 * 1024,
  allowPublicRegistration: true,
};

const store = new RegistryStore(dataDir);
if (config.bootstrapAdminKey) await store.ensureAdminPublisher(config.bootstrapAdminKey);
const schemaJson = readFileSync(join(rootDir, "schemas", "mcsl-extension-1.0.schema.json"), "utf8");
const { app } = await buildRegistryApp({ config, store, schema: new SchemaValidator(schemaJson) });
await app.ready();

const boundary = "----mcsl-seed-boundary";
const fixture = buildSeedPackage();

interface SeedRequest {
  method: "GET" | "POST" | "PATCH" | "DELETE";
  url: string;
  headers?: Record<string, string>;
  payload?: unknown;
}

async function request(options: SeedRequest): Promise<Awaited<ReturnType<typeof app.inject>>> {
  return app.inject(options as Parameters<typeof app.inject>[number]);
}

// Ensure demo publisher (or reuse an existing key we cannot recover — then
// report that the publisher already exists).
const existing = store.listPublishers().find((p) => p.slug === "mcsl-demo");
if (existing) {
  console.log(`[seed] publisher 'mcsl-demo' already exists (${existing.id}); skipping registration.`);
} else {
  const registered = await request({
    method: "POST",
    url: "/api/v1/publishers",
    payload: { slug: "mcsl-demo", name: "MCSL Demo Publisher", email: "demo@mcsl.com.cn" },
  });
  if (registered.statusCode !== 201) {
    console.error(`[seed] failed to register demo publisher: ${registered.body}`);
    process.exit(1);
  }
  const key = (registered.json() as { apiKey: { secret: string } }).apiKey.secret;
  console.log(`[seed] demo publisher created. API key: ${key}`);

  const headers = { "content-type": `multipart/form-data; boundary=${boundary}`, authorization: `Bearer ${key}` };
  const publish = await request({
    method: "POST",
    url: "/api/v1/plugins",
    headers,
    payload: buildSeedMultipart(boundary, fixture),
  });
  if (publish.statusCode !== 201) {
    console.error(`[seed] failed to publish demo plugin: ${publish.statusCode} ${publish.body}`);
    process.exit(1);
  }
  console.log(`[seed] demo plugin '${fixture.packageId}@${fixture.version}' published.`);
}

await app.close();
console.log("[seed] done. Registry index at", join(dataDir, "index.json"));

// ---------------------------------------------------------------- helpers

interface SeedPackage {
  packageId: string;
  version: string;
  bytes: Uint8Array;
}

function buildSeedPackage(): SeedPackage {
  const packageId = "mcsl.demo.status-panel";
  const version = "0.1.0";
  const uiBytes = new TextEncoder().encode(
    JSON.stringify({
      schema: "mcsl.ui.v1",
      root: {
        type: "Card",
        props: { Title: "Demo Status Panel", Description: "Seeded by the registry demo." },
        children: [
          {
            type: "View",
            props: { Direction: "Vertical", Gap: "Spacing.Sm" },
            children: [
              { type: "Text", props: { Text: "This panel was published through the MCSL Plugin Registry API." } },
              { type: "Text", props: { Text: "{state.message}", Variant: "Subtitle" } },
            ],
          },
        ],
      },
    }),
  );
  const manifest = {
    schema: "https://mcsl-team.github.io/schemas/mcsl-extension-1.0.schema.json",
    package: { id: packageId, version, publisher: "mcsl.demo", displayName: "Demo Status Panel" },
    targets: {
      client: { ui: { path: "client/ui.json", sha256: sha256Hex(uiBytes) } },
    },
    permissions: { host: ["ui.state"], events: [], network: [] },
    extensionPoints: [],
    commands: [],
    integrity: { algorithm: "sha256", signed: false },
  };
  const files = new Map<string, Uint8Array>([
    ["manifest.json", utf8(JSON.stringify(manifest, null, 2))],
    ["client/ui.json", uiBytes],
  ]);
  return { packageId, version, bytes: buildStoredZip(files) };
}

function buildSeedMultipart(boundary: string, fixture: SeedPackage): Buffer {
  const head = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="summary"\r\n\r\n` +
      `A demo status panel published by the seed script.\r\n` +
      `--${boundary}\r\nContent-Disposition: form-data; name="description"\r\n\r\n` +
      `Seeded demo package. Edit me!\r\n` +
      `--${boundary}\r\nContent-Disposition: form-data; name="categories"\r\n\r\n["monitoring"]\r\n` +
      `--${boundary}\r\nContent-Disposition: form-data; name="package"; filename="status-panel.mpx"\r\nContent-Type: application/zip\r\n\r\n`,
    "utf8",
  );
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`, "utf8");
  return Buffer.concat([head, Buffer.from(fixture.bytes), tail]);
}

function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function utf8(value: string): Uint8Array {
  return new TextEncoder().encode(value);
}

/** Minimal stored-entry ZIP writer (same layout as the test helper). */
function buildStoredZip(files: Map<string, Uint8Array>): Uint8Array {
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crcTable[n] = c >>> 0;
  }
  const crc32 = (bytes: Uint8Array): number => {
    let crc = 0xffffffff;
    for (let i = 0; i < bytes.byteLength; i += 1) crc = crcTable[(crc ^ bytes[i]!) & 0xff]! ^ (crc >>> 8);
    return (crc ^ 0xffffffff) >>> 0;
  };

  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;
  for (const [path, bytes] of files) {
    const name = utf8(path);
    const crc = crc32(bytes);
    const local = new Uint8Array(30 + name.byteLength + bytes.byteLength);
    const view = new DataView(local.buffer);
    view.setUint32(0, 0x04034b50, true);
    view.setUint16(4, 20, true);
    view.setUint16(6, 0x0800, true);
    view.setUint16(8, 0, true);
    view.setUint32(14, crc, true);
    view.setUint32(18, bytes.byteLength, true);
    view.setUint32(22, bytes.byteLength, true);
    view.setUint16(26, name.byteLength, true);
    local.set(name, 30);
    local.set(bytes, 30 + name.byteLength);
    localParts.push(local);

    const central = new Uint8Array(46 + name.byteLength);
    const cview = new DataView(central.buffer);
    cview.setUint32(0, 0x02014b50, true);
    cview.setUint16(4, 20, true);
    cview.setUint16(6, 20, true);
    cview.setUint16(8, 0x0800, true);
    cview.setUint32(16, crc, true);
    cview.setUint32(20, bytes.byteLength, true);
    cview.setUint32(24, bytes.byteLength, true);
    cview.setUint16(28, name.byteLength, true);
    cview.setUint32(42, offset, true);
    central.set(name, 46);
    centralParts.push(central);
    offset += local.byteLength;
  }

  const concat = (parts: Uint8Array[]): Uint8Array => {
    const total = parts.reduce((sum, part) => sum + part.byteLength, 0);
    const out = new Uint8Array(total);
    let at = 0;
    for (const part of parts) {
      out.set(part, at);
      at += part.byteLength;
    }
    return out;
  };
  const localBlob = concat(localParts);
  const centralBlob = concat(centralParts);
  const eocd = new Uint8Array(22);
  const eview = new DataView(eocd.buffer);
  eview.setUint32(0, 0x06054b50, true);
  eview.setUint16(8, files.size, true);
  eview.setUint16(10, files.size, true);
  eview.setUint32(12, centralBlob.byteLength, true);
  eview.setUint32(16, localBlob.byteLength, true);
  return concat([localBlob, centralBlob, eocd]);
}

void mkdtempSync;
void rmSync;
void tmpdir;
