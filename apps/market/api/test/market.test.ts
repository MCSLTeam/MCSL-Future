import { existsSync, mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

// Real registry, in-process, as the market's upstream.
import { buildRegistryApp as buildRegistry, type RegistryApp } from "../../../registry/src/app.ts";
import { RegistryStore } from "../../../registry/src/store.ts";
import { SchemaValidator } from "../../../registry/src/validate.ts";
import { buildMpxFixture, utf8 } from "../../../registry/test/helpers.ts";

import { buildMarketApp, type MarketApp } from "../src/app.ts";
import { UserStore } from "../src/users.ts";
import { RegistryClient } from "../src/registry.ts";

let registryService: RegistryApp;
let market: MarketApp;
let registryStore: RegistryStore;
let registryPort: number;
let dir: string;
let marketDir: string;

const REGISTRY_SOURCE = fileURLToPath(new URL("../../../registry", import.meta.url));
const registrySourcePresent = existsSync(join(REGISTRY_SOURCE, "src", "app.ts"));

const schemaJson = readFileSync(
  fileURLToPath(new URL("../../../registry/schemas/mcsl-extension-1.0.schema.json", import.meta.url)),
  "utf8",
);

beforeAll(async () => {
  if (!registrySourcePresent) return;
  dir = mkdtempSync(join(tmpdir(), "mcsl-market-test-registry-"));
  marketDir = mkdtempSync(join(tmpdir(), "mcsl-market-test-data-"));

  registryStore = new RegistryStore(dir);
  await registryStore.ensureAdminPublisher("mcsr_admin_test_secret");
  registryService = await buildRegistry({
    config: {
      dataDir: dir,
      schemasDir: fileURLToPath(new URL("../../../registry/schemas", import.meta.url)),
      publicBaseUrl: "http://registry.internal",
      moderation: false,
      maxPackageBytes: 10 * 1024 * 1024,
      allowPublicRegistration: true,
    },
    store: registryStore,
    schema: new SchemaValidator(schemaJson),
  });
  await registryService.app.listen({ port: 0, host: "127.0.0.1" });
  registryPort = (registryService.app.server.address() as { port: number }).port;

  const users = new UserStore(marketDir, "test-secret");
  const registry = new RegistryClient(`http://127.0.0.1:${registryPort}`);
  market = await buildMarketApp({
    config: {
      dataDir: marketDir,
      cookieSecret: "test-secret",
      registryBaseUrl: `http://127.0.0.1:${registryPort}`,
      webDistDir: join(marketDir, "does-not-exist"),
      adminUsers: ["adminuser"],
      registryAdminKey: "mcsr_admin_test_secret",
    },
    users,
    registry,
  });
  await market.app.ready();
});

afterAll(async () => {
  if (!registrySourcePresent) return;
  await market.close();
  await registryService.close();
  rmSync(dir, { recursive: true, force: true });
  rmSync(marketDir, { recursive: true, force: true });
});

function multipart(fields: Record<string, string>, file: { name: string; bytes: Uint8Array }): {
  headers: Record<string, string>;
  payload: Buffer;
} {
  const boundary = "----mcsl-market-test";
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

function extractSession(setCookie: string | string[] | undefined): string {
  const value = Array.isArray(setCookie) ? setCookie[0] : setCookie;
  const match = value?.match(/mcsl_market_session=([^;]+)/);
  if (!match) throw new Error("No session cookie set");
  return match[1]!;
}

describe.skipIf(!registrySourcePresent)("market API", () => {
  it("reports health and proxies categories", async () => {
    const health = await market.app.inject({ method: "GET", url: "/api/health" });
    const body = health.json() as { registry: string };
    expect(body.registry).toBe("ok");

    const categories = await market.app.inject({ method: "GET", url: "/api/categories" });
    expect((categories.json() as { categories: unknown[] }).categories.length).toBeGreaterThan(0);
  });

  it("registers + logs in users with a session cookie", async () => {
    const register = await market.app.inject({
      method: "POST",
      url: "/api/auth/register",
      payload: { username: "alice", password: "password123", email: "alice@example.com" },
    });
    expect(register.statusCode).toBe(201);

    // duplicate rejected
    const duplicate = await market.app.inject({
      method: "POST",
      url: "/api/auth/register",
      payload: { username: "alice", password: "password123" },
    });
    expect(duplicate.statusCode).toBe(409);

    // wrong password
    const badLogin = await market.app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { username: "alice", password: "nope" },
    });
    expect(badLogin.statusCode).toBe(401);

    const login = await market.app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { username: "alice", password: "password123" },
    });
    expect(login.statusCode).toBe(200);
    const cookie = extractSession(login.headers["set-cookie"]);

    const me = await market.app.inject({
      method: "GET",
      url: "/api/auth/me",
      headers: { cookie: `mcsl_market_session=${cookie}` },
    });
    expect((me.json() as { user: { username: string } }).user.username).toBe("alice");

    // no cookie -> anonymous
    const anonymous = await market.app.inject({ method: "GET", url: "/api/auth/me" });
    expect((anonymous.json() as { user: unknown }).user).toBeNull();
  });

  it("links a registry publisher and stores the key in the vault", async () => {
    const login = await market.app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { username: "alice", password: "password123" },
    });
    const cookie = extractSession(login.headers["set-cookie"]);
    const auth = { cookie: `mcsl_market_session=${cookie}` };

    const link = await market.app.inject({
      method: "POST",
      url: "/api/publisher/register",
      headers: auth,
      payload: { slug: "alice-team", name: "Alice Team", email: "alice@example.com" },
    });
    expect(link.statusCode).toBe(201);
    const body = link.json() as { apiKey: { secret: string }; publisher: { slug: string } };
    expect(body.publisher.slug).toBe("alice-team");
    expect(body.apiKey.secret).toMatch(/^mcsr_/);

    // double-link rejected
    const again = await market.app.inject({
      method: "POST",
      url: "/api/publisher/register",
      headers: auth,
      payload: { slug: "other", name: "Other" },
    });
    expect(again.statusCode).toBe(409);

    // raw secret must not be readable again
    const publisher = await market.app.inject({ method: "GET", url: "/api/publisher", headers: auth });
    const pubBody = publisher.json() as { publisher: { slug: string; keyId: string; keyEncrypted?: unknown } };
    expect(pubBody.publisher.slug).toBe("alice-team");
    expect(pubBody.publisher.keyEncrypted).toBeUndefined();
  });

  it("publishes, lists, downloads and manages a plugin end to end", async () => {
    const login = await market.app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { username: "alice", password: "password123" },
    });
    const cookie = extractSession(login.headers["set-cookie"]);
    const auth = { cookie: `mcsl_market_session=${cookie}` };

    const fixture = buildMpxFixture({ packageId: "alice-team.status", displayName: "Alice Status" });
    const form = multipart(
      {
        summary: "Alice's status panel",
        description: "Longer description",
        categories: '["monitoring"]',
        keywords: '["status"]',
      },
      { name: "status.mpx", bytes: fixture.bytes },
    );
    const publish = await market.app.inject({
      method: "POST",
      url: "/api/publisher/plugins",
      headers: { ...auth, ...form.headers },
      payload: form.payload,
    });
    expect(publish.statusCode).toBe(201);
    const created = publish.json() as { id: string; latestVersion: string };
    expect(created.id).toBe("alice-team.status");
    expect(created.latestVersion).toBe("1.0.0");

    // anonymous listing through the market
    const list = await market.app.inject({ method: "GET", url: "/api/plugins?q=alice" });
    expect((list.json() as { total: number }).total).toBe(1);

    // anonymous detail + download
    const detail = await market.app.inject({ method: "GET", url: "/api/plugins/alice-team.status" });
    const detailBody = detail.json() as { versions: { version: string; downloadUrl: string }[] };
    const download = await market.app.inject({
      method: "GET",
      url: `/api/plugins/alice-team.status/versions/1.0.0/download`,
    });
    expect(download.statusCode).toBe(200);
    expect(download.rawPayload.length).toBe(fixture.bytes.byteLength);

    // my plugins shows ownership
    const mine = await market.app.inject({ method: "GET", url: "/api/publisher/plugins", headers: auth });
    expect((mine.json() as { plugins: { id: string }[] }).plugins[0]?.id).toBe("alice-team.status");

    // add a version
    const v2 = buildMpxFixture({ packageId: "alice-team.status", version: "1.1.0" });
    const v2form = multipart({ changelog: "fixed things" }, { name: "status-v2.mpx", bytes: v2.bytes });
    const addVersion = await market.app.inject({
      method: "POST",
      url: "/api/publisher/plugins/alice-team.status/versions",
      headers: { ...auth, ...v2form.headers },
      payload: v2form.payload,
    });
    expect(addVersion.statusCode).toBe(201);

    // patch metadata
    const patch = await market.app.inject({
      method: "PATCH",
      url: "/api/publisher/plugins/alice-team.status",
      headers: auth,
      payload: { summary: "Updated summary" },
    });
    expect((patch.json() as { summary: string }).summary).toBe("Updated summary");

    // unpublish then re-publish
    const unpublish = await market.app.inject({
      method: "POST",
      url: "/api/publisher/plugins/alice-team.status/unpublish",
      headers: auth,
    });
    expect(unpublish.statusCode).toBe(200);
    const hidden = await market.app.inject({ method: "GET", url: "/api/plugins/alice-team.status" });
    expect(hidden.statusCode).toBe(404);
    const republish = await market.app.inject({
      method: "POST",
      url: "/api/publisher/plugins/alice-team.status/publish",
      headers: auth,
    });
    expect(republish.statusCode).toBe(200);

    // version-level unpublish
    const vUnpub = await market.app.inject({
      method: "POST",
      url: "/api/publisher/plugins/alice-team.status/versions/1.1.0/unpublish",
      headers: auth,
    });
    expect(vUnpub.statusCode).toBe(200);

    // delete version, then archive
    const del = await market.app.inject({
      method: "DELETE",
      url: "/api/publisher/plugins/alice-team.status/versions/1.1.0",
      headers: auth,
    });
    expect(del.statusCode).toBe(200);
    const archive = await market.app.inject({
      method: "DELETE",
      url: "/api/publisher/plugins/alice-team.status",
      headers: auth,
    });
    expect(archive.statusCode).toBe(200);
    expect((archive.json() as { archived: string }).archived).toBe("alice-team.status");
  });

  it("rejects publishing without a linked publisher or login", async () => {
    const noAuth = await market.app.inject({
      method: "POST",
      url: "/api/publisher/plugins",
      ...multipart({}, { name: "x.mpx", bytes: utf8("{}") }),
    });
    expect(noAuth.statusCode).toBe(401);

    // fresh user without linked publisher
    const register = await market.app.inject({
      method: "POST",
      url: "/api/auth/register",
      payload: { username: "bob", password: "password123" },
    });
    const cookie = extractSession(register.headers["set-cookie"]);
    const noLinkForm = multipart({}, { name: "x.mpx", bytes: utf8("{}") });
    const noLink = await market.app.inject({
      method: "POST",
      url: "/api/publisher/plugins",
      headers: { ...noLinkForm.headers, cookie: `mcsl_market_session=${cookie}` },
      payload: noLinkForm.payload,
    });
    expect(noLink.statusCode).toBe(401);
    expect((noLink.json() as { error: string }).error).toBe("publisher_not_linked");
  });

  it("rotates and revokes the publisher key through the vault", async () => {
    const login = await market.app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { username: "alice", password: "password123" },
    });
    const cookie = extractSession(login.headers["set-cookie"]);
    const auth = { cookie: `mcsl_market_session=${cookie}` };

    const rotate = await market.app.inject({ method: "POST", url: "/api/publisher/keys/rotate", headers: auth });
    expect(rotate.statusCode).toBe(200);
    expect((rotate.json() as { apiKey: { secret: string } }).apiKey.secret).toMatch(/^mcsr_/);

    // old key is revoked -> market can still act because vault holds the new key
    const mine = await market.app.inject({ method: "GET", url: "/api/publisher/plugins", headers: auth });
    expect(mine.statusCode).toBe(200);

    // revoke + unlink
    const revoke = await market.app.inject({ method: "DELETE", url: "/api/publisher/keys", headers: auth });
    expect((revoke.json() as { unlinked: boolean }).unlinked).toBe(true);
    const publisher = await market.app.inject({ method: "GET", url: "/api/publisher", headers: auth });
    expect((publisher.json() as { publisher: unknown }).publisher).toBeNull();
  });
});

describe.skipIf(!registrySourcePresent)("market admin", () => {
  it("gates admin endpoints by role and proxies moderation", async () => {
    // admin users configured via MARKET_ADMIN_USERS; the registry admin key
    // is wired in this suite's deps
    const users = new UserStore(marketDir, "test-secret");
    const registry = new RegistryClient(`http://127.0.0.1:${registryPort}`);
    const adminApp = await buildMarketApp({
      config: {
        dataDir: marketDir,
        cookieSecret: "test-secret",
        registryBaseUrl: `http://127.0.0.1:${registryPort}`,
        webDistDir: join(marketDir, "does-not-exist"),
        adminUsers: ["adminuser"],
        registryAdminKey: "mcsr_admin_test_secret",
      },
      users,
      registry,
    });
    await adminApp.app.ready();
    try {
      // sanity: registry admin key works directly against the registry
      const direct = await registryService.app.inject({
        method: "GET",
        url: "/api/v1/admin/publishers",
        headers: { authorization: "Bearer mcsr_admin_test_secret" },
      });
      console.log("DIRECT REGISTRY ADMIN:", direct.statusCode, direct.body.slice(0, 80));
      const register = await adminApp.app.inject({
        method: "POST",
        url: "/api/auth/register",
        payload: { username: "adminuser", password: "password123" },
      });
      const cookie = extractSession(register.headers["set-cookie"]);
      const auth = { cookie: `mcsl_market_session=${cookie}` };

      // me() flags admin
      const me = await adminApp.app.inject({ method: "GET", url: "/api/auth/me", headers: auth });
      expect((me.json() as { user: { admin?: boolean } }).user.admin).toBe(true);

      // non-admin user gets 403
      const plain = await adminApp.app.inject({
        method: "POST",
        url: "/api/auth/register",
        payload: { username: "plainuser", password: "password123" },
      });
      const plainCookie = extractSession(plain.headers["set-cookie"]);
      const forbidden = await adminApp.app.inject({
        method: "GET",
        url: "/api/admin/queue",
        headers: { cookie: `mcsl_market_session=${plainCookie}` },
      });
      expect(forbidden.statusCode).toBe(403);

      // admin can read the queue, publishers and export
      const queue = await adminApp.app.inject({ method: "GET", url: "/api/admin/queue", headers: auth });
      if (queue.statusCode !== 200) console.log("QUEUE RESP:", queue.statusCode, queue.body);
      expect(queue.statusCode).toBe(200);
      const publishers = await adminApp.app.inject({ method: "GET", url: "/api/admin/publishers", headers: auth });
      expect(publishers.statusCode).toBe(200);
      expect((publishers.json() as { publishers: { slug: string }[] }).publishers.map((p) => p.slug)).toContain(
        "registry-admin",
      );
      const backup = await adminApp.app.inject({ method: "GET", url: "/api/admin/export", headers: auth });
      expect(backup.statusCode).toBe(200);
      expect((backup.json() as { exportedAt: string }).exportedAt).toBeTruthy();
    } finally {
      await adminApp.close();
    }
  });
});

describe("market account recovery", () => {
  it("verifies email and resets passwords with one-time tokens", async () => {
    const register = await market.app.inject({
      method: "POST",
      url: "/api/auth/register",
      payload: { username: "recovery", password: "password123", email: "recovery@example.com" },
    });
    expect(register.statusCode).toBe(201);
    const body = register.json() as { user: { emailVerified: boolean }; verificationToken?: string };
    expect(body.user.emailVerified).toBe(false);
    expect(body.verificationToken).toBeTruthy();

    const verify = await market.app.inject({
      method: "POST",
      url: "/api/auth/verify-email",
      payload: { token: body.verificationToken },
    });
    expect(verify.statusCode).toBe(200);
    expect((verify.json() as { user: { emailVerified: boolean } }).user.emailVerified).toBe(true);

    // bad token rejected
    const bad = await market.app.inject({
      method: "POST",
      url: "/api/auth/verify-email",
      payload: { token: "forged.token.1234.5678" },
    });
    expect(bad.statusCode).toBe(401);

    // forgot-password returns a reset token (self-hosted transport)
    const forgot = await market.app.inject({
      method: "POST",
      url: "/api/auth/forgot-password",
      payload: { username: "recovery" },
    });
    expect(forgot.statusCode).toBe(200);
    const resetToken = (forgot.json() as { token?: string }).token;
    expect(resetToken).toBeTruthy();

    // reset + login with the new password
    const reset = await market.app.inject({
      method: "POST",
      url: "/api/auth/reset-password",
      payload: { token: resetToken, password: "newpassword456" },
    });
    expect(reset.statusCode).toBe(200);

    const oldLogin = await market.app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { username: "recovery", password: "password123" },
    });
    expect(oldLogin.statusCode).toBe(401);

    const newLogin = await market.app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { username: "recovery", password: "newpassword456" },
    });
    expect(newLogin.statusCode).toBe(200);

    // unknown username does not reveal existence
    const ghost = await market.app.inject({
      method: "POST",
      url: "/api/auth/forgot-password",
      payload: { username: "nobody-here" },
    });
    expect((ghost.json() as { token?: string }).token).toBeUndefined();
  });
});
