/**
 * MCSL Plugin Registry — HTTP API.
 *
 * Public API surface:
 *   GET    /api/v1/health
 *   GET    /api/v1/categories
 *   GET    /api/v1/plugins                        (search / list / filter)
 *   GET    /api/v1/plugins/:id
 *   GET    /api/v1/plugins/:id/versions
 *   GET    /api/v1/plugins/:id/versions/:version
 *   GET    /api/v1/plugins/:id/versions/:version/download
 *   GET    /api/v1/plugins/:id/versions/:version/manifest
 *   POST   /api/v1/validate                       (validate .mpx, no storage)
 *
 * Publisher (Bearer API key):
 *   POST   /api/v1/publishers                     (register, returns key once)
 *   GET    /api/v1/me
 *   POST   /api/v1/me/keys                        (create key)
 *   POST   /api/v1/me/keys/:keyId/rotate
 *   DELETE /api/v1/me/keys/:keyId
 *   GET    /api/v1/me/plugins
 *   POST   /api/v1/plugins                        (publish new plugin)
 *   POST   /api/v1/plugins/:id/versions           (publish new version)
 *   PATCH  /api/v1/plugins/:id                    (update metadata)
 *   DELETE /api/v1/plugins/:id/versions/:version
 *   POST   /api/v1/plugins/:id/versions/:version/unpublish | publish
 *   POST   /api/v1/plugins/:id/unpublish | publish
 *   DELETE /api/v1/plugins/:id                    (archive)
 *
 * Admin (admin role key):
 *   GET    /api/v1/admin/moderation/queue
 *   POST   /api/v1/admin/plugins/:id/approve | reject
 *   GET    /api/v1/admin/plugins
 *   GET    /api/v1/admin/publishers
 *   POST   /api/v1/admin/publishers/:id/ban | unban
 *
 * Schema mirror:
 *   GET    /schemas/mcsl-extension-1.0.schema.json (and friends)
 */

import multipart from "@fastify/multipart";
import cors from "@fastify/cors";
import rateLimit from "@fastify/rate-limit";
import Fastify, {
  type FastifyInstance,
  type FastifyReply,
  type FastifyRequest,
} from "fastify";
import semver from "semver";

import { RegistryStore, RegistryStoreError } from "./store.ts";
import { readZipEntries } from "./zip.ts";
import { SchemaValidator, validateMpxPackage } from "./validate.ts";
import {
  type PluginRecord,
  type PluginVersionRecord,
  type PublisherRecord,
  type RegistryConfig,
} from "./types.ts";

export interface RegistryAppDeps {
  readonly config: RegistryConfig;
  readonly store: RegistryStore;
  readonly schema: SchemaValidator;
}

export interface RegistryApp {
  readonly app: FastifyInstance;
  readonly close: () => Promise<void>;
}

export async function buildRegistryApp(deps: RegistryAppDeps): Promise<RegistryApp> {
  const { config, store, schema } = deps;
  keyLookupStore = store;
  const app = Fastify({ logger: false, bodyLimit: config.maxPackageBytes + 64 * 1024 });

  if (config.rateLimitMax && config.rateLimitMax > 0) {
    await app.register(rateLimit, {
      max: config.rateLimitMax,
      timeWindow: config.rateLimitWindowMs ?? 60_000,
      keyGenerator: (request) => request.ip,
    });
  }

  const corsOrigins = config.corsOrigins ?? [];
  await app.register(cors, {
    // The registry is a public read API: Web/Tauri clients fetch it directly
    // from the browser, so cross-origin reads must work by default. Write
    // operations are protected by API keys. Set REGISTRY_CORS_ORIGINS to
    // restrict which origins are allowed.
    origin: corsOrigins.length > 0 ? [...corsOrigins] : true,
  });
  await app.register(multipart, {
    limits: {
      fileSize: config.maxPackageBytes,
      files: 1,
      fields: 20,
      parts: 30,
    },
    throwFileSizeLimit: false,
  });

  // ------------------------------------------------------------ error shape

  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof RegistryStoreError) {
      return reply.code(409).send({ error: error.code, message: error.message });
    }
    const status =
      error && typeof error === "object" && "statusCode" in error
        ? Number((error as { statusCode: unknown }).statusCode)
        : undefined;
    if (status !== undefined && status < 500) {
      return reply.code(status).send({
        error:
          error && typeof error === "object" && "code" in error
            ? String((error as { code: unknown }).code)
            : "bad_request",
        message: error instanceof Error ? error.message : "Bad request.",
      });
    }
    app.log.error(error);
    return reply.code(500).send({ error: "internal_error", message: "Internal registry error." });
  });

  // ------------------------------------------------------------------ auth

  async function authenticate(request: FastifyRequest): Promise<PublisherRecord> {
    const header = request.headers.authorization;
    if (!header?.startsWith("Bearer ")) {
      throw httpError(401, "unauthorized", "Missing Bearer API key.");
    }
    const key = header.slice("Bearer ".length).trim();
    const publisher = await store.findPublisherByKeySecret(key);
    if (!publisher) {
      throw httpError(401, "unauthorized", "API key is invalid or revoked.");
    }
    return publisher;
  }

  async function authenticateAdmin(request: FastifyRequest): Promise<PublisherRecord> {
    const publisher = await authenticate(request);
    if (!publisher.roles.includes("admin")) {
      throw httpError(403, "forbidden", "Admin role required.");
    }
    return publisher;
  }

  function requireOwnership(plugin: PluginRecord, publisher: PublisherRecord): void {
    if (plugin.publisherId !== publisher.id) {
      throw httpError(403, "plugin_not_owned", "Plugin is not owned by this publisher.");
    }
  }

  // ------------------------------------------------------------ public data

  function publicPluginSummary(plugin: PluginRecord): Record<string, unknown> {
    const latest = latestPublishedVersion(plugin);
    return {
      id: plugin.id,
      displayName: plugin.displayName,
      summary: plugin.summary,
      publisher: {
        id: plugin.publisherId,
        slug: store.getPublisherSlug(plugin.publisherId),
      },
      categories: plugin.categories,
      keywords: plugin.keywords,
      targets: plugin.targets,
      license: plugin.license ?? null,
      iconUrl: latest?.iconPath
        ? `${config.publicBaseUrl}/api/v1/plugins/${encodeURIComponent(plugin.id)}/icon`
        : null,
      latestVersion: latest?.version ?? null,
      publishedAt: latest?.releasedAt ?? plugin.createdAt,
      updatedAt: plugin.updatedAt,
      downloads: sumDownloads(plugin),
    };
  }

  function versionSummary(
    version: PluginVersionRecord,
    packageId: string,
    includeStatus: boolean,
  ): Record<string, unknown> {
    const manifest = version.manifest;
    const runtime = manifest.runtime as { ui?: string; daemonApi?: string; javascript?: string } | undefined;
    const integrity = manifest.integrity as { signed?: boolean } | undefined;
    const summary: Record<string, unknown> = {
      version: version.version,
      releasedAt: version.releasedAt,
      changelog: version.changelog ?? null,
      sha256: version.sha256,
      sizeBytes: version.sizeBytes,
      downloadCount: version.downloadCount,
      targets: version.targets,
      runtime: runtime ?? null,
      signed: integrity?.signed === true,
    };
    if (includeStatus) summary.status = version.status;
    summary.downloadUrl = `${config.publicBaseUrl}/api/v1/plugins/${encodeURIComponent(packageId)}/versions/${encodeURIComponent(version.version)}/download`;
    return summary;
  }

  function pluginDetail(
    plugin: PluginRecord,
    publisher: PublisherRecord | undefined,
  ): Record<string, unknown> {
    const includeStatus = publisher !== undefined && publisher.id === plugin.publisherId;
    const versions = Object.values(plugin.versions)
      .filter((v) => includeStatus || v.status === "published")
      .sort((a, b) => semverCompareDesc(a.version, b.version))
      .map((v) => versionSummary(v, plugin.id, includeStatus));
    const detail = {
      ...publicPluginSummary(plugin),
      description: plugin.description,
      homepage: plugin.homepage ?? null,
      repository: plugin.repository ?? null,
      versions,
    };
    if (includeStatus) {
      (detail as Record<string, unknown>).status = plugin.status;
      (detail as Record<string, unknown>).moderation = plugin.moderation ?? null;
    }
    return detail;
  }

  // ------------------------------------------------------------- route: public

  app.get("/api/v1/health", async () => ({
    status: "ok",
    service: "mcsl-plugin-registry",
    version: "0.1.0",
    plugins: store.listPlugins().filter((p) => p.status === "published").length,
    publishers: store.listPublishers().length,
  }));

  app.get("/api/v1/categories", async () => ({
    categories: store.categories,
  }));

  app.get("/api/v1/plugins", async (request) => {
    const q = stringParam(request.query, "q")?.toLowerCase();
    const category = stringParam(request.query, "category");
    const target = stringParam(request.query, "target");
    const publisher = stringParam(request.query, "publisher")?.toLowerCase();
    const sort = stringParam(request.query, "sort") ?? "updated";
    const order = stringParam(request.query, "order") ?? "desc";
    const page = Math.max(1, intParam(request.query, "page") ?? 1);
    const pageSize = Math.min(100, Math.max(1, intParam(request.query, "pageSize") ?? 20));

    let plugins = store
      .listPlugins()
      .filter((p) => p.status === "published" && latestPublishedVersion(p) !== undefined);

    if (q) {
      plugins = plugins.filter((p) => {
        const haystack = [
          p.id,
          p.displayName,
          p.summary,
          p.description,
          p.publisherId,
          store.getPublisherSlug(p.publisherId),
          ...p.keywords,
        ]
          .join(" ")
          .toLowerCase();
        return haystack.includes(q);
      });
    }
    if (category) {
      plugins = plugins.filter((p) => p.categories.includes(category));
    }
    if (target === "client") plugins = plugins.filter((p) => p.targets.client);
    if (target === "daemon") plugins = plugins.filter((p) => p.targets.daemon);
    if (publisher) {
      plugins = plugins.filter(
        (p) =>
          store.getPublisherSlug(p.publisherId)?.toLowerCase() === publisher ||
          p.publisherId.toLowerCase() === publisher,
      );
    }

    const sorted = [...plugins].sort((a, b) => {
      const left = summarySortValue(a, sort);
      const right = summarySortValue(b, sort);
      const cmp = left < right ? -1 : left > right ? 1 : 0;
      return order === "asc" ? cmp : -cmp;
    });

    const total = sorted.length;
    const slice = sorted.slice((page - 1) * pageSize, page * pageSize);
    return {
      total,
      page,
      pageSize,
      sort,
      order,
      plugins: slice.map(publicPluginSummary),
    };
  });

  app.get("/api/v1/plugins/:id", async (request, reply) => {
    const plugin = await findPublicOrOwnedPlugin(request, reply, store);
    if (!plugin) return;
    const publisher = await optionalAuthPublisher(request);
    return pluginDetail(plugin, publisher);
  });

  app.get("/api/v1/plugins/:id/versions", async (request, reply) => {
    const plugin = await findPublicOrOwnedPlugin(request, reply, store);
    if (!plugin) return;
    const publisher = await optionalAuthPublisher(request);
    const includeStatus = publisher !== undefined && publisher.id === plugin.publisherId;
    const versions = Object.values(plugin.versions)
      .filter((v) => includeStatus || v.status === "published")
      .sort((a, b) => semverCompareDesc(a.version, b.version))
      .map((v) => versionSummary(v, plugin.id, includeStatus));
    return { id: plugin.id, versions };
  });

  app.get("/api/v1/plugins/:id/versions/:version", async (request, reply) => {
    const found = await findVersion(request, reply, store);
    if (!found) return;
    const { plugin, version } = found;
    const publisher = await optionalAuthPublisher(request);
    const includeStatus = publisher !== undefined && publisher.id === plugin.publisherId;
    if (version.status !== "published" && !includeStatus) {
      return reply.code(404).send({
        error: "version_not_found",
        message: "Version is not published.",
      });
    }
    return versionSummary(version, plugin.id, includeStatus);
  });

  app.get("/api/v1/plugins/:id/versions/:version/download", async (request, reply) => {
    const found = await findVersion(request, reply, store);
    if (!found) return;
    const { plugin, version } = found;
    const publisher = await optionalAuthPublisher(request);
    const includeStatus = publisher !== undefined && publisher.id === plugin.publisherId;
    if (version.status !== "published" && !includeStatus) {
      return reply.code(404).send({
        error: "version_not_found",
        message: "Version is not published.",
      });
    }
    const bytes = store.readBlob(plugin.id, version.version);
    if (!bytes) {
      return reply.code(410).send({
        error: "blob_missing",
        message: "Package blob is missing on the registry.",
      });
    }
    await store.incrementDownload(plugin.id, version.version);
    reply
      .header("Content-Type", "application/zip")
      .header(
        "Content-Disposition",
        `attachment; filename="${safeHeader(plugin.id)}-${safeHeader(version.version)}.mpx"`,
      )
      .header("X-MCSL-SHA256", version.sha256)
      .header("X-MCSL-Size", String(version.sizeBytes));
    return reply.send(Buffer.from(bytes));
  });

  app.get("/api/v1/plugins/:id/versions/:version/manifest", async (request, reply) => {
    const found = await findVersion(request, reply, store);
    if (!found) return;
    const { version } = found;
    const publisher = await optionalAuthPublisher(request);
    return version.manifest;
  });

  app.post("/api/v1/validate", async (request, reply) => {
    const parts = await readUpload(request, config.maxPackageBytes);
    if (!parts.file) {
      return reply.code(400).send({
        error: "package_missing",
        message: "Multipart field 'package' with the .mpx file is required.",
      });
    }
    const report = await validateMpxPackage(parts.file.bytes, schema, {
      maxPackageBytes: config.maxPackageBytes,
    });
    return reply.code(report.ok ? 200 : 422).send(report);
  });

  // ------------------------------------------------- route: publisher registry

  app.post("/api/v1/publishers", async (request, reply) => {
    if (!config.allowPublicRegistration) {
      return reply.code(403).send({
        error: "registration_closed",
        message: "Public publisher registration is disabled on this registry.",
      });
    }
    const body = request.body as Record<string, unknown> | undefined;
    const slug = stringOrEmpty(body?.slug);
    const name = stringOrEmpty(body?.name);
    const email = optionalString(body?.email);
    const homepage = optionalString(body?.homepage);
    if (!slug || !name) {
      return reply.code(400).send({
        error: "publisher_fields_missing",
        message: "Publisher 'slug' and 'name' are required.",
      });
    }
    const created = await store.createPublisher({ slug, name, email, homepage });
    return reply.code(201).send({
      publisher: publicPublisher(created.publisher),
      apiKey: {
        id: created.keyId,
        secret: created.keySecret,
        note: "Store this secret now; it will not be shown again.",
      },
    });
  });

  app.get("/api/v1/me", async (request) => {
    const publisher = await authenticate(request);
    return {
      publisher: publicPublisher(publisher),
      keys: Object.values(publisher.keys)
        .filter((k) => !k.revoked)
        .map((k) => ({
          id: k.id,
          name: k.name,
          createdAt: k.createdAt,
          lastUsedAt: k.lastUsedAt ?? null,
        })),
    };
  });

  app.post("/api/v1/me/keys", async (request) => {
    const publisher = await authenticate(request);
    const body = request.body as Record<string, unknown> | undefined;
    const name = stringOrEmpty(body?.name) || "api key";
    const { keyId, keySecret } = await store.createPublisherKey(publisher.id, name);
    return { apiKey: { id: keyId, secret: keySecret } };
  });

  app.post("/api/v1/me/keys/:keyId/rotate", async (request) => {
    const publisher = await authenticate(request);
    const keyId = String((request.params as { keyId: string }).keyId);
    const rotated = await store.rotatePublisherKey(publisher.id, keyId);
    return { apiKey: { id: rotated.keyId, secret: rotated.keySecret } };
  });

  app.delete("/api/v1/me/keys/:keyId", async (request) => {
    const publisher = await authenticate(request);
    const keyId = String((request.params as { keyId: string }).keyId);
    await store.revokePublisherKey(publisher.id, keyId);
    return { revoked: keyId };
  });

  app.get("/api/v1/me/plugins", async (request) => {
    const publisher = await authenticate(request);
    const plugins = store
      .listPlugins()
      .filter((p) => p.publisherId === publisher.id)
      .map((p) => pluginDetail(p, publisher));
    return { plugins };
  });

  // ------------------------------------------------- route: publish / manage

  app.post("/api/v1/plugins", async (request, reply) => {
    const publisher = await authenticate(request);
    const parts = await readUpload(request, config.maxPackageBytes);
    if (!parts.file) {
      return reply.code(400).send({
        error: "package_missing",
        message: "Multipart field 'package' with the .mpx file is required.",
      });
    }
    const report = await validateMpxPackage(parts.file.bytes, schema, {
      maxPackageBytes: config.maxPackageBytes,
    });
    if (!report.ok || !report.packageId || !report.version || !report.manifest) {
      return reply.code(422).send(report);
    }

    if (store.getPlugin(report.packageId)) {
      return reply.code(409).send({
        error: "plugin_exists",
        message: `Package '${report.packageId}' is already registered; publish a new version instead.`,
      });
    }

    const icon = await resolveIconResource(report.manifest, parts.file.bytes);
    const plugin = await store.createPlugin({
      id: report.packageId,
      publisherId: publisher.id,
      displayName: readManifestString(report.manifest, ["package", "displayName"]) ?? report.packageId,
      summary: parts.fields.summary ?? readManifestString(report.manifest, ["package", "displayName"]) ?? report.packageId,
      description: parts.fields.description ?? "",
      categories: parseStringArray(parts.fields.categories) ?? ["other"],
      keywords: parseStringArray(parts.fields.keywords) ?? [],
      homepage: parts.fields.homepage || undefined,
      repository: parts.fields.repository || undefined,
      license: parts.fields.license || readManifestString(report.manifest, ["package", "license"]) || undefined,
      targets: report.targets ?? { client: false, daemon: false },
      moderation: config.moderation,
      version: {
        version: report.version,
        changelog: parts.fields.changelog || undefined,
        sha256: report.sha256 ?? "",
        sizeBytes: report.sizeBytes ?? 0,
        manifest: report.manifest,
        targets: report.targets ?? { client: false, daemon: false },
        iconPath: icon?.path,
      },
    });

    await store.storeBlob(report.packageId, report.version, parts.file.bytes);
    if (icon) await store.storeResourceBlob(report.packageId, report.version, icon.path, icon.bytes);
    const created = store.getPlugin(report.packageId)!;
    return reply.code(201).send(pluginDetail(created, publisher));
  });

  app.post("/api/v1/plugins/:id/versions", async (request, reply) => {
    const publisher = await authenticate(request);
    const plugin = store.getPlugin(String((request.params as { id: string }).id));
    if (!plugin) {
      return reply.code(404).send({ error: "plugin_not_found", message: "Plugin not found." });
    }
    requireOwnership(plugin, publisher);

    const parts = await readUpload(request, config.maxPackageBytes);
    if (!parts.file) {
      return reply.code(400).send({
        error: "package_missing",
        message: "Multipart field 'package' with the .mpx file is required.",
      });
    }
    const report = await validateMpxPackage(parts.file.bytes, schema, {
      maxPackageBytes: config.maxPackageBytes,
    });
    if (!report.ok || !report.packageId || !report.version || !report.manifest) {
      return reply.code(422).send(report);
    }
    if (report.packageId !== plugin.id) {
      return reply.code(422).send({
        ok: false,
        diagnostics: [
          {
            code: "package_id_mismatch",
            path: "package.id",
            message: `Package id '${report.packageId}' does not match plugin '${plugin.id}'.`,
          },
        ],
      });
    }
    if (plugin.versions[report.version]) {
      return reply.code(409).send({
        error: "version_exists",
        message: `Version '${report.version}' already exists.`,
      });
    }

    const icon = await resolveIconResource(report.manifest, parts.file.bytes);
    const updated = await store.addVersion(plugin.id, publisher.id, {
      version: report.version,
      changelog: parts.fields.changelog || undefined,
      sha256: report.sha256 ?? "",
      sizeBytes: report.sizeBytes ?? 0,
      manifest: report.manifest,
      targets: report.targets ?? { client: false, daemon: false },
      iconPath: icon?.path,
    });
    await store.storeBlob(report.packageId, report.version, parts.file.bytes);
    if (icon) await store.storeResourceBlob(report.packageId, report.version, icon.path, icon.bytes);
    return reply.code(201).send(pluginDetail(updated, publisher));
  });

  app.patch("/api/v1/plugins/:id", async (request, reply) => {
    const publisher = await authenticate(request);
    const plugin = store.getPlugin(String((request.params as { id: string }).id));
    if (!plugin) {
      return reply.code(404).send({ error: "plugin_not_found", message: "Plugin not found." });
    }
    requireOwnership(plugin, publisher);
    const body = request.body as Record<string, unknown> | undefined;
    const updated = await store.updatePluginMeta(plugin.id, publisher.id, {
      displayName: optionalString(body?.displayName),
      summary: optionalString(body?.summary),
      description: optionalString(body?.description),
      categories: parseStringArray(asString(body?.categories)) ?? undefined,
      keywords: parseStringArray(asString(body?.keywords)) ?? undefined,
      homepage: nullish(body?.homepage),
      repository: nullish(body?.repository),
      license: nullish(body?.license),
    });
    return pluginDetail(updated, publisher);
  });

  app.post("/api/v1/plugins/:id/versions/:version/unpublish", async (request, reply) => {
    const publisher = await authenticate(request);
    const plugin = store.getPlugin(String((request.params as { id: string }).id));
    if (!plugin) {
      return reply.code(404).send({ error: "plugin_not_found", message: "Plugin not found." });
    }
    requireOwnership(plugin, publisher);
    const version = String((request.params as { version: string }).version);
    const updated = await store.setVersionStatus(plugin.id, publisher.id, version, "unpublished");
    return pluginDetail(updated, publisher);
  });

  app.post("/api/v1/plugins/:id/versions/:version/publish", async (request, reply) => {
    const publisher = await authenticate(request);
    const plugin = store.getPlugin(String((request.params as { id: string }).id));
    if (!plugin) {
      return reply.code(404).send({ error: "plugin_not_found", message: "Plugin not found." });
    }
    requireOwnership(plugin, publisher);
    const version = String((request.params as { version: string }).version);
    const updated = await store.setVersionStatus(plugin.id, publisher.id, version, "published");
    return pluginDetail(updated, publisher);
  });

  app.delete("/api/v1/plugins/:id/versions/:version", async (request, reply) => {
    const publisher = await authenticate(request);
    const plugin = store.getPlugin(String((request.params as { id: string }).id));
    if (!plugin) {
      return reply.code(404).send({ error: "plugin_not_found", message: "Plugin not found." });
    }
    requireOwnership(plugin, publisher);
    const version = String((request.params as { version: string }).version);
    await store.deleteVersion(plugin.id, publisher.id, version);
    return { deleted: { id: plugin.id, version } };
  });

  app.post("/api/v1/plugins/:id/unpublish", async (request, reply) => {
    const publisher = await authenticate(request);
    const plugin = store.getPlugin(String((request.params as { id: string }).id));
    if (!plugin) {
      return reply.code(404).send({ error: "plugin_not_found", message: "Plugin not found." });
    }
    requireOwnership(plugin, publisher);
    const updated = await store.setPluginStatus(plugin.id, publisher.id, "unpublished");
    return pluginDetail(updated, publisher);
  });

  app.post("/api/v1/plugins/:id/publish", async (request, reply) => {
    const publisher = await authenticate(request);
    const plugin = store.getPlugin(String((request.params as { id: string }).id));
    if (!plugin) {
      return reply.code(404).send({ error: "plugin_not_found", message: "Plugin not found." });
    }
    requireOwnership(plugin, publisher);
    const updated = await store.setPluginStatus(plugin.id, publisher.id, "published");
    return pluginDetail(updated, publisher);
  });

  app.delete("/api/v1/plugins/:id", async (request, reply) => {
    const publisher = await authenticate(request);
    const plugin = store.getPlugin(String((request.params as { id: string }).id));
    if (!plugin) {
      return reply.code(404).send({ error: "plugin_not_found", message: "Plugin not found." });
    }
    requireOwnership(plugin, publisher);
    await store.archivePlugin(plugin.id, publisher.id);
    return { archived: plugin.id };
  });

  // ------------------------------------------------------------------ admin

  app.get("/api/v1/admin/moderation/queue", async (request) => {
    await authenticateAdmin(request);
    const queue = store
      .listPlugins()
      .filter((p) => p.moderation?.state === "pending")
      .map((p) => pluginDetail(p, undefined));
    return { queue };
  });

  app.post("/api/v1/admin/plugins/:id/approve", async (request) => {
    const admin = await authenticateAdmin(request);
    const plugin = store.getPlugin(String((request.params as { id: string }).id));
    if (!plugin) {
      throw httpError(404, "plugin_not_found", "Plugin not found.");
    }
    const updated = await store.moderatePlugin(
      plugin.id,
      { state: "approved", requestedAt: plugin.moderation?.requestedAt ?? plugin.createdAt },
      admin.id,
    );
    return pluginDetail(updated, undefined);
  });

  app.post("/api/v1/admin/plugins/:id/reject", async (request) => {
    const admin = await authenticateAdmin(request);
    const plugin = store.getPlugin(String((request.params as { id: string }).id));
    if (!plugin) {
      throw httpError(404, "plugin_not_found", "Plugin not found.");
    }
    const body = request.body as Record<string, unknown> | undefined;
    const reason = stringOrEmpty(body?.reason) || "Rejected by moderator.";
    const updated = await store.moderatePlugin(
      plugin.id,
      {
        state: "rejected",
        reason,
        requestedAt: plugin.moderation?.requestedAt ?? plugin.createdAt,
      },
      admin.id,
    );
    return pluginDetail(updated, undefined);
  });

  app.get("/api/v1/admin/plugins", async (request) => {
    await authenticateAdmin(request);
    return { plugins: store.listPlugins().map((p) => pluginDetail(p, undefined)) };
  });

  app.get("/api/v1/admin/publishers", async (request) => {
    await authenticateAdmin(request);
    return { publishers: store.listPublishers().map(publicPublisher) };
  });

  app.post("/api/v1/admin/publishers/:id/ban", async (request) => {
    await authenticateAdmin(request);
    const id = String((request.params as { id: string }).id);
    await store.setPublisherStatus(id, "banned");
    return { banned: id };
  });

  app.post("/api/v1/admin/publishers/:id/unban", async (request) => {
    await authenticateAdmin(request);
    const id = String((request.params as { id: string }).id);
    await store.setPublisherStatus(id, "active");
    return { unbanned: id };
  });

  // ------------------------------------------------------------- icon + updates

  app.get("/api/v1/plugins/:id/icon", async (request, reply) => {
    const plugin = store.getPlugin(String((request.params as { id: string }).id));
    if (!plugin || plugin.status !== "published") {
      return reply.code(404).send({ error: "plugin_not_found", message: "Plugin not found." });
    }
    const latest = latestPublishedVersion(plugin);
    if (!latest?.iconPath) {
      return reply.code(404).send({ error: "icon_missing", message: "Plugin has no icon." });
    }
    const bytes = store.readResourceBlob(plugin.id, latest.version, latest.iconPath);
    if (!bytes) {
      return reply.code(410).send({ error: "icon_missing", message: "Icon blob is missing." });
    }
    reply.header("Content-Type", mimeForPath(latest.iconPath)).header("Cache-Control", "public, max-age=3600");
    return reply.send(Buffer.from(bytes));
  });

  app.get("/api/v1/plugins/:id/versions/:version/icon", async (request, reply) => {
    const found = await findVersion(request, reply, store);
    if (!found) return;
    const { version } = found;
    if (!version.iconPath) {
      return reply.code(404).send({ error: "icon_missing", message: "Version has no icon." });
    }
    const bytes = store.readResourceBlob(found.plugin.id, version.version, version.iconPath);
    if (!bytes) {
      return reply.code(410).send({ error: "icon_missing", message: "Icon blob is missing." });
    }
    reply.header("Content-Type", mimeForPath(version.iconPath)).header("Cache-Control", "public, max-age=3600");
    return reply.send(Buffer.from(bytes));
  });

  app.get("/api/v1/plugins/:id/updates", async (request, reply) => {
    const plugin = store.getPlugin(String((request.params as { id: string }).id));
    if (!plugin || plugin.status !== "published") {
      return reply.code(404).send({ error: "plugin_not_found", message: "Plugin not found." });
    }
    const from = stringParam(request.query, "from");
    const latest = latestPublishedVersion(plugin);
    if (!latest) {
      return reply.code(404).send({ error: "version_not_found", message: "Plugin has no published versions." });
    }
    const updateAvailable = from !== undefined && semver.valid(from) !== null && semver.gt(latest.version, from);
    return {
      updateAvailable,
      currentVersion: from ?? null,
      latestVersion: latest.version,
      latestPublishedAt: latest.releasedAt,
      changelog: latest.changelog ?? null,
      downloadUrl: `${config.publicBaseUrl}/api/v1/plugins/${encodeURIComponent(plugin.id)}/versions/${encodeURIComponent(latest.version)}/download`,
      sha256: latest.sha256,
    };
  });

  // ------------------------------------------------------------- admin export

  app.get("/api/v1/admin/export", async (request, reply) => {
    await authenticateAdmin(request);
    const exportPayload: Record<string, string> = {};
    for (const plugin of store.listPlugins()) {
      for (const [version, record] of Object.entries(plugin.versions)) {
        const blob = store.readBlob(plugin.id, version);
        if (blob) exportPayload[`${plugin.id}/${version}.mpx`] = Buffer.from(blob).toString("base64");
      }
    }
    reply.header("Content-Disposition", `attachment; filename="mcsl-registry-export-${new Date().toISOString().slice(0, 10)}.json"`);
    return {
      exportedAt: new Date().toISOString(),
      schemaVersion: 1,
      index: store.exportIndex(),
      packages: exportPayload,
    };
  });

  // ------------------------------------------------------------ schema mirror

  app.get("/schemas/:file", async (request, reply) => {
    const file = String((request.params as { file: string }).file);
    if (!/^[a-z0-9._-]+\.json$/.test(file)) {
      return reply.code(400).send({ error: "bad_request", message: "Invalid schema file name." });
    }
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const schemasDir = config.schemasDir ?? join(config.dataDir, "..", "schemas");
    const path = join(schemasDir, file);
    try {
      const content = readFileSync(path, "utf8");
      reply.type("application/schema+json").header("Cache-Control", "public, max-age=300");
      return reply.send(content);
    } catch {
      return reply.code(404).send({ error: "not_found", message: "Schema not found." });
    }
  });

  return { app, close: () => app.close() };
}


async function resolveIconResource(
  manifest: Record<string, unknown>,
  bytes: Uint8Array,
): Promise<{ path: string; bytes: Uint8Array } | null> {
  const resources = manifest.resources as
    | readonly { path?: unknown; mime?: unknown }[]
    | undefined;
  const image = (resources ?? []).find(
    (resource) =>
      typeof resource.mime === "string" &&
      resource.mime.startsWith("image/") &&
      typeof resource.path === "string",
  );
  if (!image || typeof image.path !== "string") return null;
  const zip = await readZipEntries(bytes);
  if (!zip.ok) return null;
  const entry = zip.entries.get(image.path);
  return entry ? { path: image.path, bytes: entry.bytes } : null;
}

// ------------------------------------------------------------------ helpers

function httpError(statusCode: number, code: string, message: string): Error & {
  statusCode: number;
  code: string;
} {
  const error = new Error(message) as Error & { statusCode: number; code: string };
  error.statusCode = statusCode;
  error.code = code;
  return error;
}

function stringParam(query: unknown, key: string): string | undefined {
  if (query && typeof query === "object" && key in query) {
    const value = (query as Record<string, unknown>)[key];
    if (typeof value === "string" && value.length > 0) return value;
  }
  return undefined;
}

function intParam(query: unknown, key: string): number | undefined {
  const value = stringParam(query, key);
  if (value === undefined) return undefined;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function stringOrEmpty(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function optionalString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length === 0 ? undefined : trimmed;
}

function nullish(value: unknown): string | null | undefined {
  if (value === null) return null;
  return optionalString(value);
}

function asString(value: unknown): string | undefined {
  if (Array.isArray(value)) return JSON.stringify(value);
  return optionalString(value);
}

function parseStringArray(value: string | undefined): readonly string[] | undefined {
  if (value === undefined) return undefined;
  try {
    const parsed = JSON.parse(value) as unknown;
    if (Array.isArray(parsed) && parsed.every((item) => typeof item === "string")) {
      return parsed.map((item) => item.trim()).filter((item) => item.length > 0);
    }
  } catch {
    // fall through
  }
  return undefined;
}

function readManifestString(manifest: Record<string, unknown>, path: readonly string[]): string | undefined {
  let current: unknown = manifest;
  for (const segment of path) {
    if (current && typeof current === "object" && segment in (current as Record<string, unknown>)) {
      current = (current as Record<string, unknown>)[segment];
    } else {
      return undefined;
    }
  }
  return typeof current === "string" ? current : undefined;
}

function latestPublishedVersion(plugin: PluginRecord): PluginVersionRecord | undefined {
  const published = Object.values(plugin.versions).filter((v) => v.status === "published");
  if (published.length === 0) return undefined;
  published.sort((a, b) => semverCompareDesc(a.version, b.version));
  return published[0];
}

function sumDownloads(plugin: PluginRecord): number {
  return Object.values(plugin.versions).reduce((total, v) => total + v.downloadCount, 0);
}

function semverCompareDesc(a: string, b: string): number {
  const comparison = semver.rcompare(a, b, { loose: false });
  return Number.isNaN(comparison) ? b.localeCompare(a) : comparison;
}

function summarySortValue(plugin: PluginRecord, sort: string): string | number {
  switch (sort) {
    case "downloads":
      return sumDownloads(plugin);
    case "name":
      return plugin.displayName.toLowerCase();
    case "created":
      return plugin.createdAt;
    default:
      return plugin.updatedAt;
  }
}

function mimeForPath(path: string): string {
  const lower = path.toLowerCase();
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".webp")) return "image/webp";
  return "image/jpeg";
}

function safeHeader(value: string): string {
  return value.replace(/[^A-Za-z0-9._-]/g, "_");
}

function publicPublisher(publisher: PublisherRecord): Record<string, unknown> {
  return {
    id: publisher.id,
    slug: publisher.slug,
    name: publisher.name,
    email: publisher.email ?? null,
    homepage: publisher.homepage ?? null,
    roles: publisher.roles,
    createdAt: publisher.createdAt,
  };
}

async function optionalAuthPublisher(
  request: FastifyRequest,
): Promise<PublisherRecord | undefined> {
  const header = request.headers.authorization;
  if (!header?.startsWith("Bearer ")) return undefined;
  try {
    return await findPublisherByKey(header.slice("Bearer ".length).trim());
  } catch {
    return undefined;
  }
}

// Late-bound indirection so app code does not need the store reference directly.
let keyLookupStore: RegistryStore | undefined;

function findPublisherByKey(key: string): Promise<PublisherRecord | undefined> {
  if (!keyLookupStore) return Promise.resolve(undefined);
  return keyLookupStore.findPublisherByKeySecret(key);
}

async function findPublicOrOwnedPlugin(
  request: FastifyRequest,
  reply: FastifyReply,
  store: RegistryStore,
): Promise<PluginRecord | undefined> {
  const plugin = store.getPlugin(String((request.params as { id: string }).id));
  if (!plugin) {
    reply.code(404).send({ error: "plugin_not_found", message: "Plugin not found." });
    return undefined;
  }
  const publisher = await optionalAuthPublisher(request);
  if (plugin.status !== "published" && !(publisher && publisher.id === plugin.publisherId)) {
    reply.code(404).send({ error: "plugin_not_found", message: "Plugin not found." });
    return undefined;
  }
  return plugin;
}

async function findVersion(
  request: FastifyRequest,
  reply: FastifyReply,
  store: RegistryStore,
): Promise<{ plugin: PluginRecord; version: PluginVersionRecord } | undefined> {
  const plugin = await findPublicOrOwnedPlugin(request, reply, store);
  if (!plugin) return undefined;
  const version = plugin.versions[String((request.params as { version: string }).version)];
  if (!version) {
    reply.code(404).send({ error: "version_not_found", message: "Version not found." });
    return undefined;
  }
  return { plugin, version };
}

interface UploadParts {
  file?: { bytes: Uint8Array; filename: string };
  fields: Record<string, string>;
}

async function readUpload(request: FastifyRequest, maxBytes: number): Promise<UploadParts> {
  const parts = request.parts() as AsyncIterable<{
    type: "file" | "field";
    fieldname?: string;
    filename?: string;
    value?: string;
    file?: NodeJS.ReadableStream;
    toBuffer?: () => Promise<Buffer>;
  }>;

  const fields: Record<string, string> = {};
  let fileBytes: Uint8Array | undefined;
  let filename = "";
  let total = 0;

  for await (const part of parts) {
    if (part.type === "field") {
      fields[String(part.fieldname)] = String(part.value ?? "");
      continue;
    }
    if (part.type === "file" && part.toBuffer) {
      const buffer = await part.toBuffer();
      total += buffer.byteLength;
      if (total > maxBytes) {
        throw httpError(413, "package_too_large", "Package exceeds the upload limit.");
      }
      fileBytes = new Uint8Array(buffer);
      filename = String(part.filename ?? "");
    }
  }

  return { file: fileBytes ? { bytes: fileBytes, filename } : undefined, fields };
}
