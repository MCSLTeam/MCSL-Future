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
import { buildMpxFixture, utf8 } from "./helpers.ts";

let dir: string;
let service: RegistryApp;

const schemaJson = readFileSync(
  fileURLToPath(new URL("../schemas/mcsl-extension-1.0.schema.json", import.meta.url)),
  "utf8",
);

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mcsl-registry-api-"));
  const config: RegistryConfig = {
    dataDir: dir,
    schemasDir: fileURLToPath(new URL("../schemas", import.meta.url)),
    publicBaseUrl: "http://registry.test",
    moderation: false,
    bootstrapAdminKey: "mcsr_admin_test_secret",
    maxPackageBytes: 10 * 1024 * 1024,
    allowPublicRegistration: true,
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

interface ApiKey {
  id: string;
  secret: string;
}

async function registerPublisher(slug: string): Promise<ApiKey> {
  const response = await service.app.inject({
    method: "POST",
    url: "/api/v1/publishers",
    payload: { slug, name: slug.replace(/-/g, " ").toUpperCase() },
  });
  expect(response.statusCode).toBe(201);
  const body = response.json() as { apiKey: ApiKey };
  return body.apiKey;
}

interface UploadForm {
  headers: Record<string, string>;
  payload: Buffer;
}

function multipart(fields: Record<string, string>, file: { name: string; bytes: Uint8Array }): UploadForm {
  const boundary = "----mcsl-test-boundary";
  const chunks: string[] = [];
  for (const [key, value] of Object.entries(fields)) {
    chunks.push(`--${boundary}\r\nContent-Disposition: form-data; name="${key}"\r\n\r\n${value}\r\n`);
  }
  chunks.push(
    `--${boundary}\r\nContent-Disposition: form-data; name="package"; filename="${file.name}"\r\nContent-Type: application/zip\r\n\r\n`,
  );
  const head = Buffer.from(chunks.join(""), "utf8");
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`, "utf8");
  return {
    headers: { "content-type": `multipart/form-data; boundary=${boundary}` },
    payload: Buffer.concat([head, Buffer.from(file.bytes), tail]),
  };
}

async function upload(
  method: "POST",
  url: string,
  form: UploadForm,
  auth?: string,
): Promise<ReturnType<RegistryApp["app"]["inject"]> extends Promise<infer T> ? T : never> {
  return service.app.inject({
    method,
    url,
    headers: { ...form.headers, ...(auth ? { authorization: auth } : {}) },
    payload: form.payload,
  });
}

describe("registry API", () => {
  it("reports health and categories", async () => {
    const health = await service.app.inject({ method: "GET", url: "/api/v1/health" });
    expect(health.json()).toMatchObject({ status: "ok", service: "mcsl-plugin-registry" });

    const categories = await service.app.inject({ method: "GET", url: "/api/v1/categories" });
    expect((categories.json() as { categories: unknown[] }).categories.length).toBeGreaterThan(0);
  });

  it("serves the public extension schema mirror", async () => {
    const response = await service.app.inject({
      method: "GET",
      url: "/schemas/mcsl-extension-1.0.schema.json",
    });
    expect(response.statusCode).toBe(200);
    expect((response.json() as { $id: string }).$id).toContain("mcsl-extension-1.0");
  });

  it("validates an uploaded package without storing it", async () => {
    const fixture = buildMpxFixture();
    const form = multipart({}, { name: "hello.mpx", bytes: fixture.bytes });
    const response = await upload("POST", "/api/v1/validate", form);
    expect(response.statusCode).toBe(200);
    const report = response.json() as { ok: boolean; packageId: string };
    expect(report.ok).toBe(true);
    expect(report.packageId).toBe("test.hello-world");
  });

  it("rejects invalid packages in validate", async () => {
    const form = multipart({}, { name: "bad.mpx", bytes: utf8("not a zip") });
    const response = await upload("POST", "/api/v1/validate", form);
    expect(response.statusCode).toBe(422);
  });

  it("publishes a plugin, lists it, downloads it and counts downloads", async () => {
    const key = await registerPublisher("acme");
    const fixture = buildMpxFixture({ packageId: "acme.hello", displayName: "ACME Hello" });

    const form = multipart(
      {
        summary: "A hello world extension",
        description: "Longer description",
        categories: '["server-utility"]',
        keywords: '["hello"]',
      },
      { name: "hello.mpx", bytes: fixture.bytes },
    );
    const publish = await upload("POST", "/api/v1/plugins", form, `Bearer ${key.secret}`);
    expect(publish.statusCode).toBe(201);
    const created = publish.json() as { id: string; status: string; versions: unknown[] };
    expect(created.id).toBe("acme.hello");
    expect(created.status).toBe("published");
    expect(created.versions).toHaveLength(1);

    const list = await service.app.inject({ method: "GET", url: "/api/v1/plugins" });
    const listBody = list.json() as { total: number; plugins: { id: string }[] };
    expect(listBody.total).toBe(1);
    expect(listBody.plugins[0]?.id).toBe("acme.hello");

    const search = await service.app.inject({
      method: "GET",
      url: "/api/v1/plugins?q=hello&category=server-utility",
    });
    expect((search.json() as { total: number }).total).toBe(1);

    const detail = await service.app.inject({ method: "GET", url: "/api/v1/plugins/acme.hello" });
    const detailBody = detail.json() as { versions: { version: string; downloadUrl: string }[] };
    expect(detailBody.versions[0]?.version).toBe("1.0.0");

    const download = await service.app.inject({
      method: "GET",
      url: detailBody.versions[0]?.downloadUrl.replace("http://registry.test", ""),
    });
    expect(download.statusCode).toBe(200);
    expect(download.rawPayload.length).toBe(fixture.bytes.byteLength);

    const after = await service.app.inject({ method: "GET", url: "/api/v1/plugins/acme.hello" });
    expect((after.json() as { downloads: number }).downloads).toBe(1);
  });

  it("requires auth for publishing and rejects cross-publisher access", async () => {
    const anonymous = await upload(
      "POST",
      "/api/v1/plugins",
      multipart({}, { name: "x.mpx", bytes: buildMpxFixture().bytes }),
    );
    expect(anonymous.statusCode).toBe(401);

    const key = await registerPublisher("acme2");
    const key2 = await registerPublisher("beta");
    const fixture = buildMpxFixture({ packageId: "acme2.hello" });

    const publish = await upload("POST", "/api/v1/plugins", multipart({}, { name: "hello.mpx", bytes: fixture.bytes }), `Bearer ${key.secret}`);
    expect(publish.statusCode).toBe(201);

    // beta cannot add a version to acme2's plugin
    const takeover = await upload(
      "POST",
      "/api/v1/plugins/acme2.hello/versions",
      multipart({}, { name: "v2.mpx", bytes: buildMpxFixture({ version: "2.0.0" }).bytes }),
      `Bearer ${key2.secret}`,
    );
    expect(takeover.statusCode).toBe(403);

    // beta cannot delete acme2's plugin
    const deleteAttempt = await service.app.inject({
      method: "DELETE",
      url: "/api/v1/plugins/acme2.hello",
      headers: { authorization: `Bearer ${key2.secret}` },
    });
    expect(deleteAttempt.statusCode).toBe(403);
  });

  it("adds versions, unpublishes them and deletes them", async () => {
    const key = await registerPublisher("gamma");
    const v1 = buildMpxFixture({ packageId: "gamma.tool", version: "1.0.0" });
    const created = await upload("POST", "/api/v1/plugins", multipart({}, { name: "tool.mpx", bytes: v1.bytes }), `Bearer ${key.secret}`);
    expect(created.statusCode).toBe(201);

    const v2 = buildMpxFixture({ packageId: "gamma.tool", version: "2.0.0" });
    const addVersion = await upload(
      "POST",
      "/api/v1/plugins/gamma.tool/versions",
      multipart({ changelog: "big update" }, { name: "tool-v2.mpx", bytes: v2.bytes }),
      `Bearer ${key.secret}`,
    );
    expect(addVersion.statusCode).toBe(201);

    // duplicate version rejected
    const dup = await upload(
      "POST",
      "/api/v1/plugins/gamma.tool/versions",
      multipart({}, { name: "tool-v2.mpx", bytes: v2.bytes }),
      `Bearer ${key.secret}`,
    );
    expect(dup.statusCode).toBe(409);

    const unpublish = await service.app.inject({
      method: "POST",
      url: "/api/v1/plugins/gamma.tool/versions/2.0.0/unpublish",
      headers: { authorization: `Bearer ${key.secret}` },
    });
    expect(unpublish.statusCode).toBe(200);

    // unpublished version is hidden from anonymous detail
    const detail = await service.app.inject({ method: "GET", url: "/api/v1/plugins/gamma.tool" });
    const detailBody = detail.json() as { versions: { version: string }[] };
    expect(detailBody.versions).toHaveLength(1);
    expect(detailBody.versions[0]?.version).toBe("1.0.0");

    const deleteVersion = await service.app.inject({
      method: "DELETE",
      url: "/api/v1/plugins/gamma.tool/versions/1.0.0",
      headers: { authorization: `Bearer ${key.secret}` },
    });
    expect(deleteVersion.statusCode).toBe(200);
  });

  it("rejects a package whose id collides with an existing plugin", async () => {
    const key = await registerPublisher("delta");
    const v1 = buildMpxFixture({ packageId: "delta.collide" });
    const first = await upload("POST", "/api/v1/plugins", multipart({}, { name: "a.mpx", bytes: v1.bytes }), `Bearer ${key.secret}`);
    expect(first.statusCode).toBe(201);

    const again = buildMpxFixture({ packageId: "delta.collide", version: "9.9.9" });
    const second = await upload("POST", "/api/v1/plugins", multipart({}, { name: "b.mpx", bytes: again.bytes }), `Bearer ${key.secret}`);
    expect(second.statusCode).toBe(409);
  });

  it("rejects package id mismatches when adding a version", async () => {
    const key = await registerPublisher("epsilon");
    const v1 = buildMpxFixture({ packageId: "epsilon.right" });
    const first = await upload("POST", "/api/v1/plugins", multipart({}, { name: "a.mpx", bytes: v1.bytes }), `Bearer ${key.secret}`);
    expect(first.statusCode).toBe(201);

    const wrong = buildMpxFixture({ packageId: "epsilon.wrong", version: "2.0.0" });
    const add = await upload(
      "POST",
      "/api/v1/plugins/epsilon.right/versions",
      multipart({}, { name: "b.mpx", bytes: wrong.bytes }),
      `Bearer ${key.secret}`,
    );
    expect(add.statusCode).toBe(422);
  });

  it("runs the moderation flow with an admin key", async () => {
    const adminKey = "mcsr_admin_test_secret";
    const key = await registerPublisher("zeta");
    const fixture = buildMpxFixture({ packageId: "zeta.mod" });

    const publish = await upload("POST", "/api/v1/plugins", multipart({}, { name: "mod.mpx", bytes: fixture.bytes }), `Bearer ${key.secret}`);
    expect((publish.json() as { status: string }).status).toBe("published");

    // admin endpoints require admin role
    const nonAdmin = await service.app.inject({
      method: "GET",
      url: "/api/v1/admin/moderation/queue",
      headers: { authorization: `Bearer ${key.secret}` },
    });
    expect(nonAdmin.statusCode).toBe(403);

    const queue = await service.app.inject({
      method: "GET",
      url: "/api/v1/admin/moderation/queue",
      headers: { authorization: `Bearer ${adminKey}` },
    });
    expect(queue.statusCode).toBe(200);

    const publishers = await service.app.inject({
      method: "GET",
      url: "/api/v1/admin/publishers",
      headers: { authorization: `Bearer ${adminKey}` },
    });
    const body = publishers.json() as { publishers: { slug: string }[] };
    expect(body.publishers.map((p) => p.slug)).toContain("registry-admin");
  });

  it("updates plugin metadata", async () => {
    const key = await registerPublisher("eta");
    const fixture = buildMpxFixture({ packageId: "eta.meta" });
    const created = await upload("POST", "/api/v1/plugins", multipart({}, { name: "meta.mpx", bytes: fixture.bytes }), `Bearer ${key.secret}`);
    expect(created.statusCode).toBe(201);

    const patch = await service.app.inject({
      method: "PATCH",
      url: "/api/v1/plugins/eta.meta",
      headers: { authorization: `Bearer ${key.secret}` },
      payload: { summary: "New summary", categories: '["automation"]' },
    });
    expect(patch.statusCode).toBe(200);
    const body = patch.json() as { summary: string; categories: string[] };
    expect(body.summary).toBe("New summary");
    expect(body.categories).toEqual(["automation"]);
  });
});
