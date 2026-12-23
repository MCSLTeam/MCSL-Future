/**
 * Market API — Fastify app.
 *
 * The market is the user-facing front *and* backend: the backend owns user
 * accounts, the per-account registry key vault and proxies every registry
 * call, so browser clients only ever talk to the market.
 */

import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify";
import cookie from "@fastify/cookie";
import multipart from "@fastify/multipart";
import staticPlugin from "@fastify/static";
import { existsSync } from "node:fs";
import { join } from "node:path";

import { MarketAuthError, UserStore, type MarketUser } from "./users.ts";
import { RegistryClient, RegistryClientError } from "./registry.ts";

export interface MarketConfig {
  readonly dataDir: string;
  readonly cookieSecret: string;
  readonly registryBaseUrl: string;
  readonly webDistDir?: string;
  readonly sessionTtlMs?: number;
  readonly maxPackageBytes?: number;
  /** Usernames granted the market admin role (comma-separated). */
  readonly adminUsers?: readonly string[];
  /** Registry admin API key used to proxy moderation/backup endpoints. */
  readonly registryAdminKey?: string;
}

export interface MarketDeps {
  readonly config: MarketConfig;
  readonly users: UserStore;
  readonly registry: RegistryClient;
}

const SESSION_COOKIE = "mcsl_market_session";

export interface MarketApp {
  readonly app: FastifyInstance;
  readonly close: () => Promise<void>;
}

export async function buildMarketApp(deps: MarketDeps): Promise<MarketApp> {
  const { config, users, registry } = deps;
  const app = Fastify({ logger: false, bodyLimit: (config.maxPackageBytes ?? 12 * 1024 * 1024) + 64 * 1024 });

  await app.register(cookie);
  await app.register(multipart, {
    limits: {
      fileSize: config.maxPackageBytes ?? 10 * 1024 * 1024,
      files: 1,
      fields: 20,
      parts: 30,
    },
    throwFileSizeLimit: false,
  });

  if (config.webDistDir && existsSync(config.webDistDir)) {
    await app.register(staticPlugin, {
      root: config.webDistDir,
      prefix: "/",
      index: ["index.html"],
    });
    app.setNotFoundHandler((request, reply) => {
      if (request.raw.method === "GET" && !request.url.startsWith("/api/")) {
        return reply.sendFile("index.html");
      }
      return reply.code(404).send({ error: "not_found", message: "Not found." });
    });
  }

  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof MarketAuthError) {
      const status = error.code === "admin_required" ? 403 : 401;
      return reply.code(status).send({ error: error.code, message: error.message });
    }
    if (error instanceof RegistryClientError) {
      return reply
        .code(error.statusCode === 422 ? 422 : error.statusCode)
        .send({ error: error.code, message: error.message });
    }
    const status =
      error && typeof error === "object" && "statusCode" in error
        ? Number((error as { statusCode: unknown }).statusCode)
        : undefined;
    if (status !== undefined && status < 500) {
      return reply.code(status).send({ error: "bad_request", message: error instanceof Error ? error.message : "Bad request." });
    }
    app.log.error(error);
    return reply.code(500).send({ error: "internal_error", message: "Internal market error." });
  });

  // ------------------------------------------------------------ auth utils

  function sessionUser(request: FastifyRequest): MarketUser | undefined {
    const token = request.cookies[SESSION_COOKIE];
    return users.verifySession(token);
  }

  function requireUser(request: FastifyRequest): MarketUser {
    const user = sessionUser(request);
    if (!user) throw new MarketAuthError("login_required", "Please sign in.");
    return user;
  }

  function publisherAuth(user: MarketUser): string {
    if (!user.publisher) {
      throw new MarketAuthError(
        "publisher_not_linked",
        "Link a registry publisher to this account first.",
      );
    }
    return users.decryptKey(user.publisher.keyEncrypted);
  }

  function requireAdmin(request: FastifyRequest): MarketUser {
    const user = requireUser(request);
    if (!(config.adminUsers ?? []).includes(user.username)) {
      throw new MarketAuthError("admin_required", "Market admin role required.");
    }
    return user;
  }

  function registryAdminAuth(): string {
    if (!config.registryAdminKey) {
      throw new MarketAuthError(
        "admin_not_configured",
        "The market is not configured with a registry admin key.",
      );
    }
    return config.registryAdminKey;
  }

  function setSessionCookie(reply: FastifyReply, token: string): void {
    reply.setCookie(SESSION_COOKIE, token, {
      path: "/",
      httpOnly: true,
      sameSite: "lax",
      secure: false,
      maxAge: Math.floor((config.sessionTtlMs ?? 7 * 24 * 60 * 60 * 1000) / 1000),
    });
  }

  function publicUser(user: MarketUser): Record<string, unknown> {
    return {
      id: user.id,
      username: user.username,
      email: user.email ?? null,
      emailVerified: user.emailVerified,
      createdAt: user.createdAt,
      publisher: user.publisher
        ? {
            slug: user.publisher.slug,
            name: user.publisher.name,
            keyId: user.publisher.keyId,
            createdAt: user.publisher.createdAt,
          }
        : null,
    };
  }

  // ------------------------------------------------------------ public

  app.get("/api/health", async () => {
    let registryOk = false;
    let registryPlugins = 0;
    try {
      const health = await registry.health();
      registryOk = health.status === "ok";
      registryPlugins = health.plugins;
    } catch {
      // registry unreachable — market itself is still up
    }
    return {
      status: "ok",
      service: "mcsl-plugin-market",
      registry: registryOk ? "ok" : "unreachable",
      registryPlugins,
      users: users.countUsers(),
    };
  });

  app.get("/api/categories", async () => {
    const categories = await registry.categories();
    return { categories };
  });

  app.get("/api/plugins", async (request) => {
    const query = request.query as Record<string, string | undefined>;
    const result = await registry.listPlugins({
      q: query.q,
      category: query.category,
      target: query.target === "client" || query.target === "daemon" ? query.target : undefined,
      publisher: query.publisher,
      sort: query.sort,
      order: query.order === "asc" ? "asc" : query.order === "desc" ? "desc" : undefined,
      page: query.page ? Number(query.page) : undefined,
      pageSize: query.pageSize ? Number(query.pageSize) : undefined,
    });
    return result;
  });

  app.get("/api/plugins/:id", async (request) => {
    const id = String((request.params as { id: string }).id);
    return registry.getPlugin(id);
  });

  /** Validate an `.mpx` client-side before publishing (proxies registry). */
  app.post("/api/validate", async (request) => {
    const { bytes, filename } = await readUpload(request, config.maxPackageBytes ?? 10 * 1024 * 1024);
    return registry.validatePackage(bytes, filename);
  });

  app.get("/api/plugins/:id/versions/:version/download", async (request, reply) => {
    const id = String((request.params as { id: string }).id);
    const version = String((request.params as { version: string }).version);
    const detail = await registry.getPlugin(id);
    const target = detail.versions.find((v) => v.version === version);
    if (!target) {
      return reply.code(404).send({ error: "version_not_found", message: "Version not found." });
    }
    const { bytes, sha256 } = await registry.downloadVersion(id, version);
    reply
      .header("Content-Type", "application/zip")
      .header("Content-Disposition", `attachment; filename="${id}-${version}.mpx"`)
      .header("X-MCSL-SHA256", sha256);
    return reply.send(Buffer.from(bytes));
  });

  // ------------------------------------------------------------ auth

  app.post("/api/auth/register", async (request, reply) => {
    const body = request.body as Record<string, unknown> | undefined;
    const username = typeof body?.username === "string" ? body.username : "";
    const password = typeof body?.password === "string" ? body.password : "";
    const email = typeof body?.email === "string" ? body.email : undefined;
    try {
      const user = await users.register(username, password, email);
      setSessionCookie(reply, users.createSession(user.username, config.sessionTtlMs));
      const verificationToken = email ? users.createOneTimeToken(user.username, "verify") : undefined;
      return reply.code(201).send({ user: publicUser(user), verificationToken });
    } catch (error) {
      if (error instanceof MarketAuthError && error.code !== "password_weak") {
        return reply.code(409).send({ error: error.code, message: error.message });
      }
      throw error;
    }
  });

  app.post("/api/auth/login", async (request, reply) => {
    const body = request.body as Record<string, unknown> | undefined;
    const username = typeof body?.username === "string" ? body.username : "";
    const password = typeof body?.password === "string" ? body.password : "";
    const user = await users.authenticate(username, password);
    setSessionCookie(reply, users.createSession(user.username, config.sessionTtlMs));
    return { user: publicUser(user) };
  });

  /**
   * Password reset + email verification.
   *
   * This build has no SMTP transport wired in, so one-time tokens are
   * returned in the response for self-hosted deployments (the same tokens
   * are what an email transport would deliver). Wire SMTP and drop the
   * `token` field from responses for production.
   */
  app.post("/api/auth/forgot-password", async (request, reply) => {
    const body = request.body as Record<string, unknown> | undefined;
    const username = typeof body?.username === "string" ? body.username : "";
    if (!username.trim()) {
      return reply.code(400).send({ error: "username_required", message: "Username is required." });
    }
    try {
      const token = users.createOneTimeToken(username, "reset");
      return { ok: true, token };
    } catch (error) {
      if (error instanceof MarketAuthError && error.code === "user_not_found") {
        // Do not reveal whether the account exists.
        return { ok: true, token: undefined };
      }
      throw error;
    }
  });

  app.post("/api/auth/reset-password", async (request) => {
    const body = request.body as Record<string, unknown> | undefined;
    const token = typeof body?.token === "string" ? body.token : "";
    const password = typeof body?.password === "string" ? body.password : "";
    const username = users.verifyOneTimeToken(token, "reset");
    if (!username) throw new MarketAuthError("token_invalid", "Reset token is invalid or expired.");
    await users.setPassword(username, password);
    return { ok: true };
  });

  app.post("/api/auth/verify-email", async (request) => {
    const body = request.body as Record<string, unknown> | undefined;
    const token = typeof body?.token === "string" ? body.token : "";
    const username = users.verifyOneTimeToken(token, "verify");
    if (!username) throw new MarketAuthError("token_invalid", "Verification token is invalid or expired.");
    const user = await users.markEmailVerified(username);
    return { user: publicUser(user) };
  });

  app.post("/api/auth/logout", async (_request, reply) => {
    reply.clearCookie(SESSION_COOKIE, { path: "/" });
    return { ok: true };
  });

  app.get("/api/auth/me", async (request) => {
    const user = sessionUser(request);
    if (!user) return { user: null };
    const view = publicUser(user) as Record<string, unknown>;
    view.admin = (config.adminUsers ?? []).includes(user.username);
    return { user: view };
  });

  // ------------------------------------------------------------ admin

  app.get("/api/admin/queue", async (request) => {
    requireAdmin(request);
    return registry.moderationQueue(registryAdminAuth());
  });

  app.post("/api/admin/plugins/:id/approve", async (request) => {
    requireAdmin(request);
    const id = String((request.params as { id: string }).id);
    return registry.approvePlugin(registryAdminAuth(), id);
  });

  app.post("/api/admin/plugins/:id/reject", async (request) => {
    requireAdmin(request);
    const id = String((request.params as { id: string }).id);
    const body = request.body as Record<string, unknown> | undefined;
    const reason = typeof body?.reason === "string" ? body.reason : "Rejected by moderator.";
    return registry.rejectPlugin(registryAdminAuth(), id, reason);
  });

  app.get("/api/admin/publishers", async (request) => {
    requireAdmin(request);
    return registry.listAdminPublishers(registryAdminAuth());
  });

  app.post("/api/admin/publishers/:id/ban", async (request) => {
    requireAdmin(request);
    const id = String((request.params as { id: string }).id);
    await registry.setPublisherStatus(registryAdminAuth(), id, true);
    return { banned: id };
  });

  app.post("/api/admin/publishers/:id/unban", async (request) => {
    requireAdmin(request);
    const id = String((request.params as { id: string }).id);
    await registry.setPublisherStatus(registryAdminAuth(), id, false);
    return { unbanned: id };
  });

  app.get("/api/admin/export", async (request, reply) => {
    requireAdmin(request);
    const backup = await registry.exportBackup(registryAdminAuth());
    reply.header(
      "Content-Disposition",
      `attachment; filename="mcsl-registry-backup-${backup.exportedAt.slice(0, 10)}.json"`,
    );
    return backup;
  });

  // ------------------------------------------------------------ publisher

  app.get("/api/publisher", async (request) => {
    const user = requireUser(request);
    return { publisher: publicUser(user).publisher };
  });

  app.post("/api/publisher/register", async (request, reply) => {
    const user = requireUser(request);
    const body = request.body as Record<string, unknown> | undefined;
    const slug = typeof body?.slug === "string" ? body.slug : "";
    const name = typeof body?.name === "string" ? body.name : "";
    const email = typeof body?.email === "string" ? body.email : undefined;
    if (!slug || !name) {
      return reply.code(400).send({ error: "fields_missing", message: "Publisher slug and name are required." });
    }
    if (user.publisher) {
      return reply.code(409).send({ error: "publisher_linked", message: "A publisher is already linked." });
    }
    const created = await registry.registerPublisher(slug, name, email);
    const updated = await users.linkPublisher(user.username, {
      slug: created.publisher.slug,
      name: created.publisher.name,
      keyId: created.apiKey.id,
      keyEncrypted: users.encryptKey(created.apiKey.secret),
    });
    return reply.code(201).send({
      publisher: publicUser(updated).publisher,
      apiKey: {
        id: created.apiKey.id,
        secret: created.apiKey.secret,
        note: "Store this secret now; the market keeps it encrypted but you cannot view it again.",
      },
    });
  });

  app.post("/api/publisher/keys/rotate", async (request) => {
    const user = requireUser(request);
    if (!user.publisher) throw new MarketAuthError("publisher_not_linked", "No linked publisher.");
    const rotated = await registry.rotateKey(publisherAuth(user), user.publisher.keyId);
    await users.updatePublisherKey(user.username, rotated.apiKey.id, users.encryptKey(rotated.apiKey.secret));
    return {
      apiKey: { id: rotated.apiKey.id, secret: rotated.apiKey.secret },
      note: "The previous key was revoked. Store the new secret now.",
    };
  });

  app.delete("/api/publisher/keys", async (request) => {
    const user = requireUser(request);
    if (!user.publisher) throw new MarketAuthError("publisher_not_linked", "No linked publisher.");
    await registry.revokeKey(publisherAuth(user), user.publisher.keyId);
    await users.unlinkPublisher(user.username);
    return { unlinked: true };
  });

  app.get("/api/publisher/plugins", async (request) => {
    const user = requireUser(request);
    const { plugins } = await registry.myPlugins(publisherAuth(user));
    return { plugins };
  });

  app.post("/api/publisher/plugins", async (request, reply) => {
    const user = requireUser(request);
    const { bytes, filename, fields } = await readUpload(request, config.maxPackageBytes ?? 10 * 1024 * 1024);
    const plugin = await registry.publishPlugin(publisherAuth(user), bytes, filename, fields);
    return reply.code(201).send(plugin);
  });

  app.post("/api/publisher/plugins/:id/versions", async (request, reply) => {
    const user = requireUser(request);
    const id = String((request.params as { id: string }).id);
    const { bytes, filename, fields } = await readUpload(request, config.maxPackageBytes ?? 10 * 1024 * 1024);
    const plugin = await registry.publishVersion(publisherAuth(user), id, bytes, filename, fields.changelog);
    return reply.code(201).send(plugin);
  });

  app.patch("/api/publisher/plugins/:id", async (request) => {
    const user = requireUser(request);
    const id = String((request.params as { id: string }).id);
    const body = request.body as Record<string, unknown> | undefined;
    return registry.patchPlugin(publisherAuth(user), id, {
      displayName: body?.displayName,
      summary: body?.summary,
      description: body?.description,
      categories: typeof body?.categories === "string" ? body.categories : undefined,
      keywords: typeof body?.keywords === "string" ? body.keywords : undefined,
      homepage: body?.homepage,
      repository: body?.repository,
      license: body?.license,
    });
  });

  app.post("/api/publisher/plugins/:id/publish", async (request) => {
    const user = requireUser(request);
    const id = String((request.params as { id: string }).id);
    return registry.setPluginStatus(publisherAuth(user), id, true);
  });

  app.post("/api/publisher/plugins/:id/unpublish", async (request) => {
    const user = requireUser(request);
    const id = String((request.params as { id: string }).id);
    return registry.setPluginStatus(publisherAuth(user), id, false);
  });

  app.post("/api/publisher/plugins/:id/versions/:version/publish", async (request) => {
    const user = requireUser(request);
    const id = String((request.params as { id: string }).id);
    const version = String((request.params as { version: string }).version);
    return registry.setVersionStatus(publisherAuth(user), id, version, true);
  });

  app.post("/api/publisher/plugins/:id/versions/:version/unpublish", async (request) => {
    const user = requireUser(request);
    const id = String((request.params as { id: string }).id);
    const version = String((request.params as { version: string }).version);
    return registry.setVersionStatus(publisherAuth(user), id, version, false);
  });

  app.delete("/api/publisher/plugins/:id/versions/:version", async (request) => {
    const user = requireUser(request);
    const id = String((request.params as { id: string }).id);
    const version = String((request.params as { version: string }).version);
    await registry.deleteVersion(publisherAuth(user), id, version);
    return { deleted: { id, version } };
  });

  app.delete("/api/publisher/plugins/:id", async (request) => {
    const user = requireUser(request);
    const id = String((request.params as { id: string }).id);
    await registry.archivePlugin(publisherAuth(user), id);
    return { archived: id };
  });

  return { app, close: () => app.close() };
}

// ------------------------------------------------------------------ helpers

interface UploadParts {
  bytes: Uint8Array;
  filename: string;
  fields: Record<string, string>;
}

async function readUpload(request: FastifyRequest, maxBytes: number): Promise<UploadParts> {
  const parts = request.parts() as AsyncIterable<{
    type: "file" | "field";
    fieldname?: string;
    filename?: string;
    value?: string;
    toBuffer?: () => Promise<Buffer>;
  }>;
  const fields: Record<string, string> = {};
  let bytes: Uint8Array | undefined;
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
        const error = new Error("Upload exceeds the package limit.") as Error & {
          statusCode: number;
          code: string;
        };
        error.statusCode = 413;
        error.code = "package_too_large";
        throw error;
      }
      bytes = new Uint8Array(buffer);
      filename = String(part.filename ?? "");
    }
  }
  if (!bytes) {
    const error = new Error("Multipart field 'package' with the .mpx file is required.") as Error & {
      statusCode: number;
      code: string;
    };
    error.statusCode = 400;
    error.code = "package_missing";
    throw error;
  }
  return { bytes, filename, fields };
}

export { SESSION_COOKIE };
