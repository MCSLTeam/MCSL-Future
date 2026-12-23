export interface RegistryPluginSummary {
  id: string;
  displayName: string;
  summary: string;
  publisher: { id: string; slug: string };
  categories: string[];
  keywords: string[];
  targets: { client: boolean; daemon: boolean };
  license: string | null;
  latestVersion: string | null;
  publishedAt: string;
  updatedAt: string;
  downloads: number;
}

export interface RegistryVersionSummary {
  version: string;
  releasedAt: string;
  changelog: string | null;
  sha256: string;
  sizeBytes: number;
  downloadCount: number;
  targets: { client: boolean; daemon: boolean };
  runtime: { ui?: string; daemonApi?: string; javascript?: string } | null;
  signed: boolean;
  downloadUrl: string;
  status?: string;
}

export interface RegistryPluginDetail extends RegistryPluginSummary {
  description: string;
  homepage: string | null;
  repository: string | null;
  versions: RegistryVersionSummary[];
  status?: string;
  moderation?: { state: string; reason?: string } | null;
}

export interface ListResult {
  total: number;
  page: number;
  pageSize: number;
  sort: string;
  order: string;
  plugins: RegistryPluginSummary[];
}

export interface ListQuery {
  q?: string;
  category?: string;
  target?: "client" | "daemon";
  sort?: string;
  page?: number;
  pageSize?: number;
}

export interface Category {
  id: string;
  name: string;
  description: string;
}

export interface ValidationReport {
  ok: boolean;
  packageId?: string;
  version?: string;
  sha256?: string;
  sizeBytes?: number;
  targets?: { client: boolean; daemon: boolean };
  diagnostics: { code: string; path: string; message: string }[];
}

export interface MarketUser {
  id: string;
  username: string;
  email: string | null;
  createdAt: string;
  publisher: { slug: string; name: string; keyId: string; createdAt: string } | null;
  admin?: boolean;
}

export interface ApiError {
  error: string;
  message: string;
}

export class MarketApiError extends Error {
  readonly code: string;
  readonly status: number;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "MarketApiError";
    this.status = status;
    this.code = code;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    headers: {
      ...(init?.body instanceof FormData ? {} : { "content-type": "application/json" }),
      ...init?.headers,
    },
  });
  if (response.status === 204) return undefined as T;
  const text = await response.text();
  let body: unknown;
  try {
    body = text ? JSON.parse(text) : undefined;
  } catch {
    body = text;
  }
  if (!response.ok) {
    const err = (body ?? {}) as Partial<ApiError>;
    throw new MarketApiError(response.status, err.error ?? "request_failed", err.message ?? `HTTP ${response.status}`);
  }
  return body as T;
}

export const api = {
  // ---- public
  health: () => request<{ status: string; registry: string; registryPlugins: number }>("/api/health"),
  categories: () => request<{ categories: Category[] }>("/api/categories"),
  listPlugins: (query: ListQuery) => {
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(query)) {
      if (v !== undefined && v !== "") params.set(k, String(v));
    }
    return request<ListResult>(`/api/plugins?${params.toString()}`);
  },
  getPlugin: (id: string) => request<RegistryPluginDetail>(`/api/plugins/${encodeURIComponent(id)}`),
  validate: (bytes: Uint8Array, filename: string) => {
    const form = new FormData();
    form.append("package", new Blob([new Uint8Array(bytes)], { type: "application/zip" }), filename);
    return request<ValidationReport>("/api/validate", { method: "POST", body: form });
  },
  downloadUrl: (id: string, version: string) =>
    `/api/plugins/${encodeURIComponent(id)}/versions/${encodeURIComponent(version)}/download`,

  // ---- auth
  me: () => request<{ user: MarketUser | null }>("/api/auth/me"),
  register: (username: string, password: string, email?: string) =>
    request<{ user: MarketUser }>("/api/auth/register", {
      method: "POST",
      body: JSON.stringify({ username, password, email }),
    }),
  login: (username: string, password: string) =>
    request<{ user: MarketUser }>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ username, password }),
    }),
  logout: () => request<{ ok: boolean }>("/api/auth/logout", { method: "POST" }),
  forgotPassword: (username: string) =>
    request<{ ok: boolean; token?: string }>("/api/auth/forgot-password", {
      method: "POST",
      body: JSON.stringify({ username }),
    }),
  resetPassword: (token: string, password: string) =>
    request<{ ok: boolean }>("/api/auth/reset-password", {
      method: "POST",
      body: JSON.stringify({ token, password }),
    }),
  verifyEmail: (token: string) =>
    request<{ user: MarketUser }>("/api/auth/verify-email", {
      method: "POST",
      body: JSON.stringify({ token }),
    }),

  // ---- publisher
  getPublisher: () => request<{ publisher: MarketUser["publisher"] }>("/api/publisher"),
  registerPublisher: (slug: string, name: string, email?: string) =>
    request<{ publisher: MarketUser["publisher"]; apiKey: { id: string; secret: string; note: string } }>(
      "/api/publisher/register",
      { method: "POST", body: JSON.stringify({ slug, name, email }) },
    ),
  rotateKey: () =>
    request<{ apiKey: { id: string; secret: string }; note: string }>("/api/publisher/keys/rotate", {
      method: "POST",
    }),
  unlinkPublisher: () => request<{ unlinked: boolean }>("/api/publisher/keys", { method: "DELETE" }),

  // ---- my plugins
  myPlugins: () => request<{ plugins: RegistryPluginDetail[] }>("/api/publisher/plugins"),
  publish: (bytes: Uint8Array, filename: string, fields: Record<string, string>) => {
    const form = new FormData();
    for (const [k, v] of Object.entries(fields)) {
      if (v) form.append(k, v);
    }
    form.append("package", new Blob([new Uint8Array(bytes)], { type: "application/zip" }), filename);
    return request<RegistryPluginDetail>("/api/publisher/plugins", { method: "POST", body: form });
  },
  publishVersion: (id: string, bytes: Uint8Array, filename: string, changelog?: string) => {
    const form = new FormData();
    if (changelog) form.append("changelog", changelog);
    form.append("package", new Blob([new Uint8Array(bytes)], { type: "application/zip" }), filename);
    return request<RegistryPluginDetail>(`/api/publisher/plugins/${encodeURIComponent(id)}/versions`, {
      method: "POST",
      body: form,
    });
  },
  patchPlugin: (id: string, patch: Record<string, unknown>) =>
    request<RegistryPluginDetail>(`/api/publisher/plugins/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    }),
  setPluginStatus: (id: string, publish: boolean) =>
    request<RegistryPluginDetail>(`/api/publisher/plugins/${encodeURIComponent(id)}/${publish ? "publish" : "unpublish"}`, {
      method: "POST",
    }),
  setVersionStatus: (id: string, version: string, publish: boolean) =>
    request<RegistryPluginDetail>(
      `/api/publisher/plugins/${encodeURIComponent(id)}/versions/${encodeURIComponent(version)}/${publish ? "publish" : "unpublish"}`,
      { method: "POST" },
    ),
  deleteVersion: (id: string, version: string) =>
    request<{ deleted: { id: string; version: string } }>(
      `/api/publisher/plugins/${encodeURIComponent(id)}/versions/${encodeURIComponent(version)}`,
      { method: "DELETE" },
    ),
  archivePlugin: (id: string) =>
    request<{ archived: string }>(`/api/publisher/plugins/${encodeURIComponent(id)}`, { method: "DELETE" }),

  // ---- admin
  adminQueue: () => request<{ queue: RegistryPluginDetail[] }>("/api/admin/queue"),
  approvePlugin: (id: string) =>
    request<RegistryPluginDetail>(`/api/admin/plugins/${encodeURIComponent(id)}/approve`, { method: "POST" }),
  rejectPlugin: (id: string, reason: string) =>
    request<RegistryPluginDetail>(`/api/admin/plugins/${encodeURIComponent(id)}/reject`, {
      method: "POST",
      body: JSON.stringify({ reason }),
    }),
  adminPublishers: () =>
    request<{ publishers: { id: string; slug: string; name: string; status: string; createdAt: string }[] }>(
      "/api/admin/publishers",
    ),
  setPublisherBan: (id: string, ban: boolean) =>
    request<{ banned?: string; unbanned?: string }>(`/api/admin/publishers/${encodeURIComponent(id)}/${ban ? "ban" : "unban"}`, {
      method: "POST",
    }),
  adminExportUrl: () => "/api/admin/export",
};
