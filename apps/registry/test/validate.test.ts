import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { SchemaValidator, validateMpxPackage } from "../src/validate.ts";
import { buildMpxFixture, utf8, jsonBytes, sha256Hex } from "./helpers.ts";

const schemaJson = readFileSync(
  fileURLToPath(new URL("../schemas/mcsl-extension-1.0.schema.json", import.meta.url)),
  "utf8",
);
const schema = new SchemaValidator(schemaJson);

function codes(report: { diagnostics: readonly { code: string }[] }): string[] {
  return report.diagnostics.map((d) => d.code);
}

describe("validateMpxPackage", () => {
  it("accepts a valid client UI package", async () => {
    const fixture = buildMpxFixture();
    const report = await validateMpxPackage(fixture.bytes, schema);
    expect(report.ok).toBe(true);
    expect(report.packageId).toBe("test.hello-world");
    expect(report.version).toBe("1.0.0");
    expect(report.targets).toEqual({ client: true, daemon: false });
    expect(report.sha256).toMatch(/^[a-f0-9]{64}$/);
  });

  it("rejects an empty package", async () => {
    const report = await validateMpxPackage(new Uint8Array(0), schema);
    expect(report.ok).toBe(false);
    expect(codes(report)).toContain("package_empty");
  });

  it("rejects a package without manifest.json", async () => {
    const fixture = buildMpxFixture({ skipUi: true });
    // strip manifest.json by rebuilding with only extra files
    const { buildStoredZip } = await import("./helpers.ts");
    const bytes = buildStoredZip([
      { path: "client/ui.json", bytes: utf8("{}") },
    ]);
    void fixture;
    const report = await validateMpxPackage(bytes, schema);
    expect(report.ok).toBe(false);
    expect(codes(report)).toContain("manifest_missing");
  });

  it("rejects a manifest that violates the schema", async () => {
    const fixture = buildMpxFixture({
      manifestOverride: {
        package: { id: "test.hello-world", version: "not-a-version" },
      },
    });
    const report = await validateMpxPackage(fixture.bytes, schema);
    expect(report.ok).toBe(false);
    expect(codes(report)).toContain("manifest_schema");
  });

  it("rejects a manifest with unknown targets", async () => {
    const fixture = buildMpxFixture({
      manifestOverride: {
        targets: { client: { video: { path: "x.json", sha256: "a".repeat(64) } } },
      },
    });
    const report = await validateMpxPackage(fixture.bytes, schema);
    expect(report.ok).toBe(false);
    expect(codes(report)).toContain("manifest_schema");
  });

  it("rejects a payload hash mismatch", async () => {
    const uiBytes = utf8("{}");
    const fixture = buildMpxFixture({
      extraFiles: {
        "client/ui.json": uiBytes,
        "extra.txt": utf8("x"),
      },
    });
    // tamper the declared sha256 for client/ui.json
    const manifest = JSON.parse(JSON.stringify(fixture.manifest)) as Record<string, unknown>;
    (manifest.targets as Record<string, unknown>).client = {
      ui: { path: "client/ui.json", sha256: "f".repeat(64) },
    };
    const bytes = await buildStoredZipFromManifest(manifest, fixture);
    const report = await validateMpxPackage(bytes, schema);
    expect(report.ok).toBe(false);
    expect(codes(report)).toContain("payload_hash_mismatch");
  });

  it("rejects undeclared payload files", async () => {
    const fixture = buildMpxFixture({ extraFiles: { "sneaky.txt": utf8("x") } });
    const report = await validateMpxPackage(fixture.bytes, schema);
    expect(report.ok).toBe(false);
    expect(codes(report)).toContain("undeclared_payload");
  });

  it("rejects zip-slip paths", async () => {
    const { buildStoredZip } = await import("./helpers.ts");
    const bytes = buildStoredZip([{ path: "../escape.txt", bytes: utf8("x") }]);
    const report = await validateMpxPackage(bytes, schema);
    expect(report.ok).toBe(false);
  });

  it("rejects signature sidecars when integrity.signed is not true", async () => {
    const { buildStoredZip } = await import("./helpers.ts");
    const uiBytes = utf8("{}");
    const manifest = {
      schema: "https://mcsl-team.github.io/schemas/mcsl-extension-1.0.schema.json",
      package: { id: "test.hello-world", version: "1.0.0", publisher: "test" },
      targets: { client: { ui: { path: "client/ui.json", sha256: sha256Hex(uiBytes) } } },
      permissions: { host: [], events: [], network: [] },
      integrity: { algorithm: "sha256", signed: false },
    };
    const bytes = buildStoredZip([
      { path: "manifest.json", bytes: jsonBytes(manifest) },
      { path: "client/ui.json", bytes: uiBytes },
      { path: "signatures/manifest.json", bytes: utf8("{}") },
    ]);
    const report = await validateMpxPackage(bytes, schema);
    expect(report.ok).toBe(false);
    expect(codes(report)).toContain("signature_sidecar_without_signed");
  });

  it("accepts signed packages that declare signature sidecars", async () => {
    const { buildStoredZip } = await import("./helpers.ts");
    const uiBytes = utf8("{}");
    const manifest = {
      schema: "https://mcsl-team.github.io/schemas/mcsl-extension-1.0.schema.json",
      package: { id: "test.hello-world", version: "1.0.0", publisher: "test" },
      targets: { client: { ui: { path: "client/ui.json", sha256: sha256Hex(uiBytes) } } },
      permissions: { host: [], events: [], network: [] },
      integrity: { algorithm: "sha256", signed: true },
    };
    const bytes = buildStoredZip([
      { path: "manifest.json", bytes: jsonBytes(manifest) },
      { path: "client/ui.json", bytes: uiBytes },
      { path: "signatures/manifest.json", bytes: utf8("{}") },
    ]);
    const report = await validateMpxPackage(bytes, schema);
    expect(report.ok).toBe(true);
  });

  it("rejects a package that exceeds the upload limit", async () => {
    const fixture = buildMpxFixture();
    const report = await validateMpxPackage(fixture.bytes, schema, {
      maxPackageBytes: 8,
    });
    expect(report.ok).toBe(false);
    expect(codes(report)).toContain("package_too_large");
  });

  it("accepts daemon bundle zip payloads and rejects standalone dll payloads", async () => {
    const { buildStoredZip } = await import("./helpers.ts");
    const bundleBytes = utf8("bundle zip placeholder");
    const bundleManifest = {
      schema: "https://mcsl-team.github.io/schemas/mcsl-extension-1.0.schema.json",
      package: { id: "test.daemon-thing", version: "1.0.0", publisher: "test" },
      targets: {
        daemon: { plugin: { path: "daemon/plugin-bundle.zip", sha256: sha256Hex(bundleBytes) } },
      },
      permissions: { host: [], events: [], network: [] },
      integrity: { algorithm: "sha256", signed: false },
    };
    const bundleBytes2 = buildStoredZip([
      { path: "manifest.json", bytes: jsonBytes(bundleManifest) },
      { path: "daemon/plugin-bundle.zip", bytes: bundleBytes },
    ]);
    const accepted = await validateMpxPackage(bundleBytes2, schema);
    expect(accepted.ok).toBe(true);

    const dllManifest = {
      ...bundleManifest,
      targets: {
        daemon: { plugin: { path: "daemon/plugin.dll", sha256: sha256Hex(bundleBytes) } },
      },
    };
    const rejectedBytes = buildStoredZip([
      { path: "manifest.json", bytes: jsonBytes(dllManifest) },
      { path: "daemon/plugin.dll", bytes: bundleBytes },
    ]);
    const rejected = await validateMpxPackage(rejectedBytes, schema);
    expect(rejected.ok).toBe(false);
    expect(codes(rejected)).toContain("manifest_schema");
  });
});

async function buildStoredZipFromManifest(
  manifest: Record<string, unknown>,
  fixture: { bytes: Uint8Array },
): Promise<Uint8Array> {
  const { readZipEntries } = await import("../src/zip.ts");
  const zip = await readZipEntries(fixture.bytes);
  if (!zip.ok) throw new Error("fixture zip unreadable");
  const files = Array.from(zip.entries.entries()).map(([path, entry]) => ({
    path,
    bytes: entry.bytes,
  }));
  const { buildStoredZip } = await import("./helpers.ts");
  const withManifest = files
    .filter((f) => f.path !== "manifest.json")
    .concat([{ path: "manifest.json", bytes: jsonBytes(manifest) }]);
  return buildStoredZip(withManifest);
}
