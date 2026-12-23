/**
 * File-backed registry index store.
 *
 * `data/index.json` holds the whole metadata index (publishers, plugins,
 * categories); `.mpx` blobs live under `data/blobs/<packageId>/<version>.mpx`.
 * All mutations run under an in-process mutex and are written atomically
 * (temp file + rename) so a crash cannot corrupt the index.
 */

import {
  mkdirSync,
  readFileSync,
  writeFileSync,
  renameSync,
  existsSync,
} from "node:fs";
import { join } from "node:path";
import { randomBytes, createHash } from "node:crypto";

import {
  DEFAULT_CATEGORIES,
  INDEX_SCHEMA_VERSION,
  type CategoryRecord,
  type ManifestJson,
  type ModerationRecord,
  type PluginRecord,
  type PluginStatus,
  type PluginVersionRecord,
  type PublisherKeyRecord,
  type PublisherRecord,
  type RegistryIndex,
  type VersionStatus,
  type VersionReviewRecord,
} from "./types.ts";

export interface NewPublisherInput {
  readonly slug: string;
  readonly name: string;
  readonly email?: string;
  readonly homepage?: string;
}

export interface NewVersionInput {
  readonly version: string;
  readonly changelog?: string;
  readonly sha256: string;
  readonly sizeBytes: number;
  readonly manifest: ManifestJson;
  readonly targets: { readonly client: boolean; readonly daemon: boolean };
  readonly review?: VersionReviewRecord;
  readonly iconPath?: string;
}

export interface NewPluginInput {
  readonly id: string;
  readonly publisherId: string;
  readonly displayName: string;
  readonly summary: string;
  readonly description: string;
  readonly categories: readonly string[];
  readonly keywords: readonly string[];
  readonly homepage?: string;
  readonly repository?: string;
  readonly license?: string;
  readonly targets: { readonly client: boolean; readonly daemon: boolean };
  readonly moderation: boolean;
  readonly version: NewVersionInput;
}

export interface PluginMetaPatch {
  readonly displayName?: string;
  readonly summary?: string;
  readonly description?: string;
  readonly categories?: readonly string[];
  readonly keywords?: readonly string[];
  readonly homepage?: string | null;
  readonly repository?: string | null;
  readonly license?: string | null;
}

export class RegistryStoreError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "RegistryStoreError";
    this.code = code;
  }
}

export class RegistryStore {
  private readonly dataDir: string;
  private readonly indexPath: string;
  private readonly blobsDir: string;
  private index: RegistryIndex;
  private mutex: Promise<unknown> = Promise.resolve();

  constructor(dataDir: string) {
    this.dataDir = dataDir;
    this.indexPath = join(dataDir, "index.json");
    this.blobsDir = join(dataDir, "blobs");
    mkdirSync(this.blobsDir, { recursive: true });
    this.index = this.loadIndex();
  }

  // ------------------------------------------------------------------ lock

  private async withLock<T>(action: () => T | Promise<T>): Promise<T> {
    let release!: () => void;
    const previous = this.mutex;
    this.mutex = new Promise<void>((resolve) => {
      release = resolve;
    });
    await previous;
    try {
      return await action();
    } finally {
      release();
    }
  }

  // ------------------------------------------------------------ persistence

  private loadIndex(): RegistryIndex {
    if (!existsSync(this.indexPath)) {
      return {
        schemaVersion: INDEX_SCHEMA_VERSION,
        categories: DEFAULT_CATEGORIES,
        publishers: {},
        plugins: {},
      };
    }
    try {
      const raw = JSON.parse(readFileSync(this.indexPath, "utf8")) as RegistryIndex;
      if (raw.schemaVersion !== INDEX_SCHEMA_VERSION) {
        throw new Error(`Unsupported index schema version ${raw.schemaVersion}.`);
      }
      return raw;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new RegistryStoreError(
        "index_unreadable",
        `Cannot read registry index at ${this.indexPath}: ${message}`,
      );
    }
  }

  private saveIndex(): void {
    const tmpPath = `${this.indexPath}.tmp`;
    writeFileSync(tmpPath, JSON.stringify(this.index, null, 2), "utf8");
    renameSync(tmpPath, this.indexPath);
  }

  private blobPath(packageId: string, version: string): string {
    return join(this.blobsDir, safeFileName(packageId), `${safeFileName(version)}.mpx`);
  }

  // ------------------------------------------------------------ lifecycle

  get categories(): readonly CategoryRecord[] {
    return this.index.categories;
  }

  getPublisherSlug(publisherId: string): string | undefined {
    return this.index.publishers[publisherId]?.slug;
  }

  listPublishers(): readonly PublisherRecord[] {
    return Object.values(this.index.publishers);
  }

  getPublisher(publisherId: string): PublisherRecord | undefined {
    return this.index.publishers[publisherId];
  }

  async createPublisher(input: NewPublisherInput): Promise<{
    publisher: PublisherRecord;
    keyId: string;
    keySecret: string;
  }> {
    return this.withLock(() => {
      const slug = input.slug.trim().toLowerCase();
      if (!/^[a-z0-9][a-z0-9._-]{1,63}$/.test(slug)) {
        throw new RegistryStoreError(
          "publisher_slug_invalid",
          "Publisher slug must be 2-64 chars of [a-z0-9._-].",
        );
      }
      const existing = Object.values(this.index.publishers).find(
        (p) => p.slug === slug,
      );
      if (existing) {
        throw new RegistryStoreError(
          "publisher_slug_taken",
          `Publisher slug '${slug}' is already taken.`,
        );
      }

      const id = `p_${randomId()}`;
      const keyId = `k_${randomId()}`;
      const keySecret = `mcsr_${randomBytes(24).toString("hex")}`;
      const now = new Date().toISOString();
      const key: PublisherKeyRecord = {
        id: keyId,
        name: "default",
        sha256: sha256HexUtf8(keySecret),
        createdAt: now,
        revoked: false,
      };
      const publisher: PublisherRecord = {
        id,
        slug,
        name: input.name.trim(),
        email: input.email?.trim() || undefined,
        homepage: input.homepage?.trim() || undefined,
        status: "active",
        roles: ["publisher"],
        createdAt: now,
        keys: { [keyId]: key },
      };
      this.index.publishers = {
        ...this.index.publishers,
        [id]: publisher,
      };
      this.saveIndex();
      return { publisher, keyId, keySecret };
    });
  }

  async ensureAdminPublisher(bootstrapKey: string): Promise<void> {
    await this.withLock(() => {
      const keyHash = sha256HexUtf8(bootstrapKey);
      const existing = Object.values(this.index.publishers).find((p) =>
        Object.values(p.keys).some((k) => k.sha256 === keyHash),
      );
      if (existing) return;

      const id = `p_${randomId()}`;
      const keyId = `k_${randomId()}`;
      const now = new Date().toISOString();
      const publisher: PublisherRecord = {
        id,
        slug: "registry-admin",
        name: "Registry Admin",
        status: "active",
        roles: ["admin", "publisher"],
        createdAt: now,
        keys: {
          [keyId]: {
            id: keyId,
            name: "bootstrap admin key",
            sha256: keyHash,
            createdAt: now,
            revoked: false,
          },
        },
      };
      this.index.publishers = { ...this.index.publishers, [id]: publisher };
      this.saveIndex();
    });
  }

  async findPublisherByKeySecret(
    keySecret: string,
  ): Promise<PublisherRecord | undefined> {
    const hash = sha256HexUtf8(keySecret);
    for (const publisher of Object.values(this.index.publishers)) {
      for (const key of Object.values(publisher.keys)) {
        if (key.sha256 === hash && !key.revoked) {
          if (publisher.status === "banned") return undefined;
          await this.touchKey(publisher.id, key.id);
          return publisher;
        }
      }
    }
    return undefined;
  }

  private async touchKey(publisherId: string, keyId: string): Promise<void> {
    await this.withLock(() => {
      const publisher = this.index.publishers[publisherId];
      const key = publisher?.keys[keyId];
      if (!key) return;
      this.index.publishers = {
        ...this.index.publishers,
        [publisherId]: {
          ...publisher,
          keys: {
            ...publisher.keys,
            [keyId]: { ...key, lastUsedAt: new Date().toISOString() },
          },
        },
      };
      this.saveIndex();
    });
  }

  /** Add a new API key without revoking existing ones. */
  async createPublisherKey(
    publisherId: string,
    name: string,
  ): Promise<{ keyId: string; keySecret: string }> {
    return this.withLock(() => {
      const publisher = this.index.publishers[publisherId];
      if (!publisher) {
        throw new RegistryStoreError("publisher_not_found", "Publisher not found.");
      }
      const keyId = `k_${randomId()}`;
      const keySecret = `mcsr_${randomBytes(24).toString("hex")}`;
      const now = new Date().toISOString();
      this.index.publishers = {
        ...this.index.publishers,
        [publisherId]: {
          ...publisher,
          keys: {
            ...publisher.keys,
            [keyId]: {
              id: keyId,
              name: name.trim() || "api key",
              sha256: sha256HexUtf8(keySecret),
              createdAt: now,
              revoked: false,
            },
          },
        },
      };
      this.saveIndex();
      return { keyId, keySecret };
    });
  }

  async rotatePublisherKey(
    publisherId: string,
    keyId: string,
  ): Promise<{ keyId: string; keySecret: string }> {
    return this.withLock(() => {
      const publisher = this.index.publishers[publisherId];
      if (!publisher) {
        throw new RegistryStoreError("publisher_not_found", "Publisher not found.");
      }
      const key = publisher.keys[keyId];
      if (!key) {
        throw new RegistryStoreError("key_not_found", "API key not found.");
      }
      const nextKeyId = `k_${randomId()}`;
      const nextSecret = `mcsr_${randomBytes(24).toString("hex")}`;
      const now = new Date().toISOString();
      this.index.publishers = {
        ...this.index.publishers,
        [publisherId]: {
          ...publisher,
          keys: {
            ...publisher.keys,
            [keyId]: { ...key, revoked: true },
            [nextKeyId]: {
              id: nextKeyId,
              name: key.name,
              sha256: sha256HexUtf8(nextSecret),
              createdAt: now,
              revoked: false,
            },
          },
        },
      };
      this.saveIndex();
      return { keyId: nextKeyId, keySecret: nextSecret };
    });
  }

  async revokePublisherKey(publisherId: string, keyId: string): Promise<void> {
    await this.withLock(() => {
      const publisher = this.index.publishers[publisherId];
      const key = publisher?.keys[keyId];
      if (!publisher || !key) {
        throw new RegistryStoreError("key_not_found", "API key not found.");
      }
      this.index.publishers = {
        ...this.index.publishers,
        [publisherId]: {
          ...publisher,
          keys: {
            ...publisher.keys,
            [keyId]: { ...key, revoked: true },
          },
        },
      };
      this.saveIndex();
    });
  }

  async setPublisherStatus(
    publisherId: string,
    status: "active" | "banned",
  ): Promise<void> {
    await this.withLock(() => {
      const publisher = this.index.publishers[publisherId];
      if (!publisher) {
        throw new RegistryStoreError("publisher_not_found", "Publisher not found.");
      }
      this.index.publishers = {
        ...this.index.publishers,
        [publisherId]: { ...publisher, status },
      };
      this.saveIndex();
    });
  }

  // ----------------------------------------------------------------- plugins

  listPlugins(): readonly PluginRecord[] {
    return Object.values(this.index.plugins);
  }

  /** Deep-copy snapshot of the metadata index (for admin export). */
  exportIndex(): RegistryIndex {
    return structuredClone(this.index);
  }

  getPlugin(packageId: string): PluginRecord | undefined {
    return this.index.plugins[packageId];
  }

  async createPlugin(input: NewPluginInput): Promise<PluginRecord> {
    return this.withLock(() => {
      if (this.index.plugins[input.id]) {
        throw new RegistryStoreError(
          "plugin_exists",
          `Package '${input.id}' is already registered.`,
        );
      }
      const now = new Date().toISOString();
      const plugin: PluginRecord = {
        id: input.id,
        publisherId: input.publisherId,
        displayName: input.displayName,
        summary: input.summary,
        description: input.description,
        categories: input.categories,
        keywords: input.keywords,
        homepage: input.homepage || undefined,
        repository: input.repository || undefined,
        license: input.license || undefined,
        status: input.moderation ? "draft" : "published",
        moderation: input.moderation
          ? { state: "pending", requestedAt: now }
          : undefined,
        targets: input.targets,
        versions: { [input.version.version]: toVersionRecord(input.version, now, "published") },
        createdAt: now,
        updatedAt: now,
      };
      this.index.plugins = { ...this.index.plugins, [input.id]: plugin };
      this.saveIndex();
      return plugin;
    });
  }

  async addVersion(
    packageId: string,
    publisherId: string,
    input: NewVersionInput,
  ): Promise<PluginRecord> {
    return this.withLock(() => {
      const plugin = this.index.plugins[packageId];
      if (!plugin) {
        throw new RegistryStoreError("plugin_not_found", "Plugin not found.");
      }
      if (plugin.publisherId !== publisherId) {
        throw new RegistryStoreError(
          "plugin_not_owned",
          "Plugin is not owned by this publisher.",
        );
      }
      if (plugin.versions[input.version]) {
        throw new RegistryStoreError(
          "version_exists",
          `Version '${input.version}' already exists.`,
        );
      }
      const now = new Date().toISOString();
      const version: PluginVersionRecord = toVersionRecord(
        input,
        now,
        this.effectiveVersionStatus(plugin.status),
      );
      const next: PluginRecord = {
        ...plugin,
        targets: {
          client: plugin.targets.client || input.targets.client,
          daemon: plugin.targets.daemon || input.targets.daemon,
        },
        versions: { ...plugin.versions, [input.version]: version },
        updatedAt: now,
      };
      this.index.plugins = { ...this.index.plugins, [packageId]: next };
      this.saveIndex();
      return next;
    });
  }

  async updatePluginMeta(
    packageId: string,
    publisherId: string,
    patch: PluginMetaPatch,
  ): Promise<PluginRecord> {
    return this.withLock(() => {
      const plugin = this.index.plugins[packageId];
      if (!plugin) {
        throw new RegistryStoreError("plugin_not_found", "Plugin not found.");
      }
      if (plugin.publisherId !== publisherId) {
        throw new RegistryStoreError(
          "plugin_not_owned",
          "Plugin is not owned by this publisher.",
        );
      }
      const next: PluginRecord = {
        ...plugin,
        displayName: patch.displayName?.trim() || plugin.displayName,
        summary: patch.summary?.trim() || plugin.summary,
        description: patch.description?.trim() || plugin.description,
        categories: patch.categories ?? plugin.categories,
        keywords: patch.keywords ?? plugin.keywords,
        homepage: patch.homepage === null ? undefined : (patch.homepage?.trim() || plugin.homepage),
        repository: patch.repository === null ? undefined : (patch.repository?.trim() || plugin.repository),
        license: patch.license === null ? undefined : (patch.license?.trim() || plugin.license),
        updatedAt: new Date().toISOString(),
      };
      this.index.plugins = { ...this.index.plugins, [packageId]: next };
      this.saveIndex();
      return next;
    });
  }

  async setVersionStatus(
    packageId: string,
    publisherId: string,
    version: string,
    status: VersionStatus,
  ): Promise<PluginRecord> {
    return this.withLock(() => {
      const plugin = this.index.plugins[packageId];
      const record = plugin?.versions[version];
      if (!plugin || !record) {
        throw new RegistryStoreError("version_not_found", "Version not found.");
      }
      if (plugin.publisherId !== publisherId) {
        throw new RegistryStoreError(
          "plugin_not_owned",
          "Plugin is not owned by this publisher.",
        );
      }
      const next: PluginRecord = {
        ...plugin,
        versions: {
          ...plugin.versions,
          [version]: { ...record, status },
        },
        updatedAt: new Date().toISOString(),
      };
      this.index.plugins = { ...this.index.plugins, [packageId]: next };
      this.saveIndex();
      return next;
    });
  }

  async setPluginStatus(
    packageId: string,
    publisherId: string | undefined,
    status: PluginStatus,
  ): Promise<PluginRecord> {
    return this.withLock(() => {
      const plugin = this.index.plugins[packageId];
      if (!plugin) {
        throw new RegistryStoreError("plugin_not_found", "Plugin not found.");
      }
      if (publisherId !== undefined && plugin.publisherId !== publisherId) {
        throw new RegistryStoreError(
          "plugin_not_owned",
          "Plugin is not owned by this publisher.",
        );
      }
      const next: PluginRecord = {
        ...plugin,
        status,
        updatedAt: new Date().toISOString(),
      };
      this.index.plugins = { ...this.index.plugins, [packageId]: next };
      this.saveIndex();
      return next;
    });
  }

  async moderatePlugin(
    packageId: string,
    review: ModerationRecord,
    reviewerId: string,
  ): Promise<PluginRecord> {
    return this.withLock(() => {
      const plugin = this.index.plugins[packageId];
      if (!plugin) {
        throw new RegistryStoreError("plugin_not_found", "Plugin not found.");
      }
      const next: PluginRecord = {
        ...plugin,
        moderation: {
          state: review.state,
          requestedAt: plugin.moderation?.requestedAt ?? plugin.createdAt,
          reviewedAt: review.reviewedAt ?? new Date().toISOString(),
          reviewedBy: reviewerId,
          reason: review.reason,
        },
        status: review.state === "approved" ? "published" : "draft",
        updatedAt: new Date().toISOString(),
      };
      this.index.plugins = { ...this.index.plugins, [packageId]: next };
      this.saveIndex();
      return next;
    });
  }

  async deleteVersion(packageId: string, publisherId: string, version: string): Promise<void> {
    await this.withLock(() => {
      const plugin = this.index.plugins[packageId];
      if (!plugin || !plugin.versions[version]) {
        throw new RegistryStoreError("version_not_found", "Version not found.");
      }
      if (plugin.publisherId !== publisherId) {
        throw new RegistryStoreError("plugin_not_owned", "Plugin is not owned by this publisher.");
      }
      const versions = { ...plugin.versions };
      delete versions[version];
      if (Object.keys(versions).length === 0) {
        throw new RegistryStoreError(
          "version_delete_last",
          "Cannot delete the last version; archive the plugin instead.",
        );
      }
      const next: PluginRecord = { ...plugin, versions, updatedAt: new Date().toISOString() };
      this.index.plugins = { ...this.index.plugins, [packageId]: next };
      this.saveIndex();
    });
    try {
      const { rmSync } = await import("node:fs");
      rmSync(this.blobPath(packageId, version), { force: true });
    } catch {
      // blob cleanup is best-effort
    }
  }

  async archivePlugin(packageId: string, publisherId: string): Promise<void> {
    await this.withLock(() => {
      const plugin = this.index.plugins[packageId];
      if (!plugin) {
        throw new RegistryStoreError("plugin_not_found", "Plugin not found.");
      }
      if (plugin.publisherId !== publisherId) {
        throw new RegistryStoreError("plugin_not_owned", "Plugin is not owned by this publisher.");
      }
      this.index.plugins = {
        ...this.index.plugins,
        [packageId]: { ...plugin, status: "archived", updatedAt: new Date().toISOString() },
      };
      this.saveIndex();
    });
  }

  async storeBlob(packageId: string, version: string, bytes: Uint8Array): Promise<void> {
    const { writeFileSync, mkdirSync } = await import("node:fs");
    const dir = join(this.blobsDir, safeFileName(packageId));
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `${safeFileName(version)}.mpx`), bytes);
  }

  readBlob(packageId: string, version: string): Uint8Array | undefined {
    const path = this.blobPath(packageId, version);
    if (!existsSync(path)) return undefined;
    return new Uint8Array(readFileSync(path));
  }

  /** Store an extracted payload (e.g. a package icon/resource) for serving. */
  async storeResourceBlob(packageId: string, version: string, path: string, bytes: Uint8Array): Promise<void> {
    const { writeFileSync, mkdirSync } = await import("node:fs");
    const dir = join(this.blobsDir, safeFileName(packageId), safeFileName(version), "resources");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, safeFileName(path)), bytes);
  }

  readResourceBlob(packageId: string, version: string, path: string): Uint8Array | undefined {
    const file = join(this.blobsDir, safeFileName(packageId), safeFileName(version), "resources", safeFileName(path));
    if (!existsSync(file)) return undefined;
    return new Uint8Array(readFileSync(file));
  }

  async incrementDownload(packageId: string, version: string): Promise<void> {
    await this.withLock(() => {
      const plugin = this.index.plugins[packageId];
      const record = plugin?.versions[version];
      if (!plugin || !record) return;
      this.index.plugins = {
        ...this.index.plugins,
        [packageId]: {
          ...plugin,
          versions: {
            ...plugin.versions,
            [version]: { ...record, downloadCount: record.downloadCount + 1 },
          },
        },
      };
      this.saveIndex();
    });
  }

  private effectiveVersionStatus(pluginStatus: PluginStatus): VersionStatus {
    return pluginStatus === "published" ? "published" : "unpublished";
  }
}

function randomId(): string {
  return randomBytes(12).toString("hex");
}

function toVersionRecord(
  input: NewVersionInput,
  now: string,
  status: VersionStatus,
): PluginVersionRecord {
  return {
    version: input.version,
    status,
    changelog: input.changelog,
    sha256: input.sha256,
    sizeBytes: input.sizeBytes,
    manifest: input.manifest,
    targets: input.targets,
    releasedAt: now,
    downloadCount: 0,
    review: input.review,
    iconPath: input.iconPath,
  };
}

export function sha256HexUtf8(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function safeFileName(value: string): string {
  return value.replace(/[^a-zA-Z0-9._-]/g, "_");
}
