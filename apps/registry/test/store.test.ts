import { mkdtempSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { RegistryStore, RegistryStoreError } from "../src/store.ts";
import { buildMpxFixture, utf8 } from "./helpers.ts";

let dir: string;
let store: RegistryStore;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "mcsl-registry-store-"));
  store = new RegistryStore(dir);
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const versionInput = (version = "1.0.0", overrides: Record<string, unknown> = {}) => ({
  version,
  changelog: "initial",
  sha256: "a".repeat(64),
  sizeBytes: 123,
  manifest: { package: { id: "test.hello-world", version } } as Record<string, unknown>,
  targets: { client: true, daemon: false } as const,
  ...overrides,
});

describe("RegistryStore", () => {
  it("persists publisher + key and authenticates by key secret", async () => {
    const { publisher, keySecret } = await store.createPublisher({
      slug: "acme",
      name: "ACME",
    });
    expect(publisher.roles).toContain("publisher");

    const found = await store.findPublisherByKeySecret(keySecret);
    expect(found?.id).toBe(publisher.id);

    // wrong key
    expect(await store.findPublisherByKeySecret("mcsr_bogus")).toBeUndefined();

    // ban blocks auth
    await store.setPublisherStatus(publisher.id, "banned");
    expect(await store.findPublisherByKeySecret(keySecret)).toBeUndefined();
  });

  it("rejects duplicate publisher slugs", async () => {
    await store.createPublisher({ slug: "acme", name: "ACME" });
    await expect(store.createPublisher({ slug: "acme", name: "Other" })).rejects.toThrow(
      RegistryStoreError,
    );
  });

  it("rotates and revokes keys", async () => {
    const { publisher, keySecret } = await store.createPublisher({ slug: "acme", name: "ACME" });
    const keyId = Object.keys(publisher.keys)[0]!;
    const rotated = await store.rotatePublisherKey(publisher.id, keyId);
    expect(rotated.keySecret).not.toBe(keySecret);
    expect(await store.findPublisherByKeySecret(keySecret)).toBeUndefined();
    expect((await store.findPublisherByKeySecret(rotated.keySecret))?.id).toBe(publisher.id);

    await store.revokePublisherKey(publisher.id, rotated.keyId);
    expect(await store.findPublisherByKeySecret(rotated.keySecret)).toBeUndefined();
  });

  it("creates a plugin, rejects duplicates and missing ownership", async () => {
    const { publisher } = await store.createPublisher({ slug: "acme", name: "ACME" });
    const other = await store.createPublisher({ slug: "other", name: "Other" });

    await store.createPlugin({
      id: "test.hello-world",
      publisherId: publisher.id,
      displayName: "Hello",
      summary: "s",
      description: "d",
      categories: ["other"],
      keywords: [],
      targets: { client: true, daemon: false },
      moderation: false,
      version: versionInput(),
    });

    await expect(
      store.createPlugin({
        id: "test.hello-world",
        publisherId: publisher.id,
        displayName: "Hello",
        summary: "s",
        description: "d",
        categories: [],
        keywords: [],
        targets: { client: true, daemon: false },
        moderation: false,
        version: versionInput(),
      }),
    ).rejects.toThrow(RegistryStoreError);

    await expect(store.addVersion("test.hello-world", other.publisher.id, versionInput("1.1.0"))).rejects.toThrow(
      /owned/,
    );
  });

  it("tracks version lifecycle and download counts", async () => {
    const { publisher } = await store.createPublisher({ slug: "acme", name: "ACME" });
    await store.createPlugin({
      id: "test.hello-world",
      publisherId: publisher.id,
      displayName: "Hello",
      summary: "s",
      description: "d",
      categories: ["other"],
      keywords: [],
      targets: { client: true, daemon: false },
      moderation: false,
      version: versionInput(),
    });
    await store.addVersion("test.hello-world", publisher.id, versionInput("1.1.0"));

    await store.setVersionStatus("test.hello-world", publisher.id, "1.1.0", "unpublished");
    await store.incrementDownload("test.hello-world", "1.0.0");
    await store.incrementDownload("test.hello-world", "1.0.0");
    const plugin = store.getPlugin("test.hello-world")!;
    expect(plugin.versions["1.0.0"]?.downloadCount).toBe(2);
  });

  it("moderates plugins (pending -> approved)", async () => {
    const { publisher } = await store.createPublisher({ slug: "acme", name: "ACME" });
    const admin = await store.createPublisher({ slug: "admin", name: "Admin" });

    await store.createPlugin({
      id: "test.hello-world",
      publisherId: publisher.id,
      displayName: "Hello",
      summary: "s",
      description: "d",
      categories: ["other"],
      keywords: [],
      targets: { client: true, daemon: false },
      moderation: true,
      version: versionInput(),
    });

    let plugin = store.getPlugin("test.hello-world")!;
    expect(plugin.status).toBe("draft");
    expect(plugin.moderation?.state).toBe("pending");

    plugin = await store.moderatePlugin(
      "test.hello-world",
      { state: "approved", requestedAt: plugin.createdAt },
      admin.publisher.id,
    );
    expect(plugin.status).toBe("published");
    expect(plugin.moderation?.reviewedBy).toBe(admin.publisher.id);
  });

  it("persists blobs and index across restarts", async () => {
    const { publisher } = await store.createPublisher({ slug: "acme", name: "ACME" });
    await store.createPlugin({
      id: "test.hello-world",
      publisherId: publisher.id,
      displayName: "Hello",
      summary: "s",
      description: "d",
      categories: ["other"],
      keywords: [],
      targets: { client: true, daemon: false },
      moderation: false,
      version: versionInput(),
    });
    await store.storeBlob("test.hello-world", "1.0.0", utf8("payload"));

    const reopened = new RegistryStore(dir);
    const plugin = reopened.getPlugin("test.hello-world");
    expect(plugin?.displayName).toBe("Hello");
    expect(reopened.readBlob("test.hello-world", "1.0.0")).toEqual(utf8("payload"));
    expect(existsSync(join(dir, "index.json"))).toBe(true);
  });

  it("deletes versions and archives plugins", async () => {
    const { publisher } = await store.createPublisher({ slug: "acme", name: "ACME" });
    await store.createPlugin({
      id: "test.hello-world",
      publisherId: publisher.id,
      displayName: "Hello",
      summary: "s",
      description: "d",
      categories: ["other"],
      keywords: [],
      targets: { client: true, daemon: false },
      moderation: false,
      version: versionInput(),
    });
    await store.addVersion("test.hello-world", publisher.id, versionInput("1.1.0"));
    await store.storeBlob("test.hello-world", "1.0.0", utf8("payload"));

    await store.deleteVersion("test.hello-world", publisher.id, "1.0.0");
    expect(store.getPlugin("test.hello-world")?.versions["1.0.0"]).toBeUndefined();
    expect(existsSync(join(dir, "blobs", "test.hello-world", "1.0.0.mpx"))).toBe(false);

    await expect(store.deleteVersion("test.hello-world", publisher.id, "1.1.0")).rejects.toThrow(
      /last version/,
    );

    await store.archivePlugin("test.hello-world", publisher.id);
    expect(store.getPlugin("test.hello-world")?.status).toBe("archived");
  });
});

describe("publisher keys", () => {
  it("creates additional keys without revoking existing ones", async () => {
    const { publisher, keySecret } = await store.createPublisher({ slug: "multikey", name: "Multi Key" });
    const first = keySecret;
    const created = await store.createPublisherKey(publisher.id, "backup");
    expect(created.keySecret).not.toBe(first);
    // both keys still work
    expect((await store.findPublisherByKeySecret(first))?.id).toBe(publisher.id);
    expect((await store.findPublisherByKeySecret(created.keySecret))?.id).toBe(publisher.id);
    // only the new key is named
    const refreshed = store.getPublisher(publisher.id)!;
    const names = Object.values(refreshed.keys).map((k) => k.name);
    expect(names).toContain("backup");
  });
});
