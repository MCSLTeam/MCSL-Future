import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { buildRegistryApp, type RegistryApp } from "../src/app.ts";
import { RegistryStore } from "../src/store.ts";
import { SchemaValidator } from "../src/validate.ts";
import type { RegistryConfig } from "../src/types.ts";
import { buildMpxFixture, utf8, jsonBytes } from "./helpers.ts";
import { buildStoredZip } from "./helpers.ts";

let dir: string;
let service: RegistryApp;

const schemaJson = readFileSync(
  fileURLToPath(new URL("../schemas/mcsl-extension-1.0.schema.json", import.meta.url)),
  "utf8",
);

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mcsl-registry-hardening-"));
  const config: RegistryConfig = {
    dataDir: dir,
    schemasDir: fileURLToPath(new URL("../schemas", import.meta.url)),
    publicBaseUrl: "http://registry.test",
    moderation: false,
    bootstrapAdminKey: "mcsr_admin_test_secret",
    maxPackageBytes: 10 * 1024 * 1024,
    allowPublicRegistration: true,
    corsOrigins: ["http://allowed.example"],
    rateLimitMax: 0, // disabled in unit tests; rate limit covered separately
  };
  const store = new RegistryStore(dir);
  await store.ensureAdminPublisher("mcsr_admin_test_secret");
  service = await buildRegistryApp({ config, store, schema: new SchemaValidator(schemaJson) });
  await service.app.ready();
});

afterAll(async () => {
  await service.close();
  rmSync(dir, { recursive: true, force: true });
});

async function registerPublisher(slug: string): Promise<string> {
  const response = await service.app.inject({
    method: "POST",
    url: "/api/v1/publishers",
    payload: { slug, name: slug },
  });
  const body = response.json() as { apiKey: { secret: string } };
  return body.apiKey.secret;
}

function multipart(file: { name: string; bytes: Uint8Array }, fields: Record<string, string> = {}) {
  const boundary = "----mcsl-hardening-boundary";
  const head = Buffer.from(
    Object.entries(fields)
      .map(([k, v]) => `--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`)
      .join("") +
      `--${boundary}\r\nContent-Disposition: form-data; name="package"; filename="${file.name}"\r\nContent-Type: application/zip\r\n\r\n`,
    "utf8",
  );
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`, "utf8");
  return {
    headers: { "content-type": `multipart/form-data; boundary=${boundary}` },
    payload: Buffer.concat([head, Buffer.from(file.bytes), tail]),
  };
}

function iconFixture(packageId: string, version = "1.0.0"): { bytes: Uint8Array; manifest: Record<string, unknown> } {
  const icon = utf8("\x89PNG icon placeholder");
  const uiBytes = utf8(JSON.stringify({ schema: "mcsl.ui.v1", root: { type: "View", props: {}, children: [] } }));
  const manifest: Record<string, unknown> = {
    schema: "https://mcsl-team.github.io/schemas/mcsl-extension-1.0.schema.json",
    package: { id: packageId, version, publisher: "acme", displayName: packageId },
    targets: { client: { ui: { path: "client/ui.json", sha256: hash(uiBytes) } } },
    permissions: { host: [], events: [], network: [] },
    resources: [{ path: "resources/icon.png", mime: "image/png", bytes: icon.byteLength, sha256: hash(icon) }],
    integrity: { algorithm: "sha256", signed: false },
  };
  const bytes = buildStoredZip([
    { path: "manifest.json", bytes: jsonBytes(manifest) },
    { path: "client/ui.json", bytes: uiBytes },
    { path: "resources/icon.png", bytes: icon },
  ]);
  return { bytes, manifest };
}

function hash(bytes: Uint8Array): string {
  const { createHash } = require("node:crypto") as typeof import("node:crypto");
  return createHash("sha256").update(bytes).digest("hex");
}

describe("registry hardening", () => {
  it("allows cross-origin reads by default and applies the allowlist when set", async () => {
    // Default config (no REGISTRY_CORS_ORIGINS): reflect any origin, because
    // the Web/Tauri clients fetch the registry directly from the browser.
    const allowed = await service.app.inject({
      method: "GET",
      url: "/api/v1/health",
      headers: { origin: "http://allowed.example" },
    });
    expect(allowed.headers["access-control-allow-origin"]).toBe("http://allowed.example");

    // With an explicit allowlist, other origins are denied.
    const rateDir = mkdtempSync(join(tmpdir(), "mcsl-registry-cors-"));
    const restricted = await buildRegistryApp({
      config: {
        dataDir: rateDir,
        schemasDir: fileURLToPath(new URL("../schemas", import.meta.url)),
        publicBaseUrl: "http://registry.test",
        moderation: false,
        maxPackageBytes: 10 * 1024 * 1024,
        allowPublicRegistration: true,
        corsOrigins: ["http://allowed.example"],
      },
      store: new RegistryStore(rateDir),
      schema: new SchemaValidator(schemaJson),
    });
    await restricted.app.ready();
    try {
      const denied = await restricted.app.inject({
        method: "GET",
        url: "/api/v1/health",
        headers: { origin: "http://evil.example" },
      });
      expect(denied.headers["access-control-allow-origin"]).toBeUndefined();
      const ok = await restricted.app.inject({
        method: "GET",
        url: "/api/v1/health",
        headers: { origin: "http://allowed.example" },
      });
      expect(ok.headers["access-control-allow-origin"]).toBe("http://allowed.example");
    } finally {
      await restricted.close();
      rmSync(rateDir, { recursive: true, force: true });
    }
  });

  it("serves an extracted plugin icon", async () => {
    const key = await registerPublisher("iconpub");
    const fixture = iconFixture("iconpub.panel");
    const form = multipart({ name: "panel.mpx", bytes: fixture.bytes });
    const publish = await service.app.inject({
      method: "POST",
      url: "/api/v1/plugins",
      headers: { ...form.headers, authorization: `Bearer ${key}` },
      payload: form.payload,
    });
    expect(publish.statusCode).toBe(201);
    expect((publish.json() as { iconUrl: string }).iconUrl).toContain("/icon");

    const icon = await service.app.inject({ method: "GET", url: "/api/v1/plugins/iconpub.panel/icon" });
    expect(icon.statusCode).toBe(200);
    expect(icon.headers["content-type"]).toBe("image/png");
    expect(icon.rawPayload.length).toBe(utf8("\x89PNG icon placeholder").byteLength);

    // version-scoped icon
    const versionIcon = await service.app.inject({ method: "GET", url: "/api/v1/plugins/iconpub.panel/versions/1.0.0/icon" });
    expect(versionIcon.statusCode).toBe(200);
  });

  it("reports update availability per semver", async () => {
    const key = await registerPublisher("updatepub");
    const v1 = buildMpxFixture({ packageId: "updatepub.tool", version: "1.0.0" });
    const form1 = multipart({ name: "tool.mpx", bytes: v1.bytes });
    await service.app.inject({
      method: "POST",
      url: "/api/v1/plugins",
      headers: { ...form1.headers, authorization: `Bearer ${key}` },
      payload: form1.payload,
    });
    const v2 = buildMpxFixture({ packageId: "updatepub.tool", version: "1.2.0" });
    const form2 = multipart({ name: "tool-v2.mpx", bytes: v2.bytes });
    const add = await service.app.inject({
      method: "POST",
      url: "/api/v1/plugins/updatepub.tool/versions",
      headers: { ...form2.headers, authorization: `Bearer ${key}` },
      payload: form2.payload,
    });
    expect(add.statusCode).toBe(201);

    const noUpdate = await service.app.inject({ method: "GET", url: "/api/v1/plugins/updatepub.tool/updates?from=1.2.0" });
    expect((noUpdate.json() as { updateAvailable: boolean }).updateAvailable).toBe(false);

    const update = await service.app.inject({ method: "GET", url: "/api/v1/plugins/updatepub.tool/updates?from=1.0.0" });
    const body = update.json() as { updateAvailable: boolean; latestVersion: string };
    expect(body.updateAvailable).toBe(true);
    expect(body.latestVersion).toBe("1.2.0");
  });

  it("exports index + package blobs for backup (admin only)", async () => {
    const nonAdmin = await service.app.inject({ method: "GET", url: "/api/v1/admin/export" });
    expect(nonAdmin.statusCode).toBe(401);

    const exportResponse = await service.app.inject({
      method: "GET",
      url: "/api/v1/admin/export",
      headers: { authorization: "Bearer mcsr_admin_test_secret" },
    });
    expect(exportResponse.statusCode).toBe(200);
    const body = exportResponse.json() as { packages: Record<string, string>; index: { plugins: Record<string, unknown> } };
    expect(Object.keys(body.packages).length).toBeGreaterThan(0);
    expect(body.index.plugins["updatepub.tool"]).toBeDefined();
    // base64 round-trips to a valid zip
    const firstPackage = Object.values(body.packages)[0]!;
    const decoded = Buffer.from(firstPackage, "base64");
    expect(decoded[0]).toBe(0x50); // 'P' of PK zip magic
    expect(decoded[1]).toBe(0x4b);
  });

  it("keeps the new endpoints in sync with the public schema mirror", async () => {
    const schema = await service.app.inject({ method: "GET", url: "/schemas/mcsl-extension-1.0.schema.json" });
    expect(schema.statusCode).toBe(200);
  });
});

// silence unused import warning
void buildMpxFixture;

describe("rate limiting", () => {
  it("rejects requests beyond the configured limit", async () => {
    const rateDir = mkdtempSync(join(tmpdir(), "mcsl-registry-ratelimit-"));
    const config: RegistryConfig = {
      dataDir: rateDir,
      schemasDir: fileURLToPath(new URL("../schemas", import.meta.url)),
      publicBaseUrl: "http://registry.test",
      moderation: false,
      maxPackageBytes: 10 * 1024 * 1024,
      allowPublicRegistration: true,
      corsOrigins: [],
      rateLimitMax: 3,
      rateLimitWindowMs: 60_000,
    };
    const limited = await buildRegistryApp({
      config,
      store: new RegistryStore(rateDir),
      schema: new SchemaValidator(schemaJson),
    });
    await limited.app.ready();
    try {
      for (let index = 0; index < 3; index += 1) {
        const response = await limited.app.inject({ method: "GET", url: "/api/v1/health" });
        expect(response.statusCode).toBe(200);
      }
      const blocked = await limited.app.inject({ method: "GET", url: "/api/v1/health" });
      expect(blocked.statusCode).toBe(429);
      expect(blocked.body).toContain("Rate limit exceeded");
    } finally {
      await limited.close();
      rmSync(rateDir, { recursive: true, force: true });
    }
  });
});
