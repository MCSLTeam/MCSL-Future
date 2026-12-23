/**
 * Typed client for the MCSL Plugin Registry public API.
 *
 * The market backend is the only component that talks to the registry with
 * publisher credentials; the browser never sees registry API keys.
 */

export interface RegistryPluginSummary {
  readonly id: string;
  readonly displayName: string;
  readonly summary: string;
  readonly publisher: { readonly id: string; readonly slug: string };
  readonly categories: readonly string[];
  readonly keywords: readonly string[];
  readonly targets: { readonly client: boolean; readonly daemon: boolean };
  readonly license: string | null;
  readonly latestVersion: string | null;
  readonly publishedAt: string;
  readonly updatedAt: string;
  readonly downloads: number;
}

export interface RegistryVersionSummary {
  readonly version: string;
  readonly releasedAt: string;
  readonly changelog: string | null;
  readonly sha256: string;
  readonly sizeBytes: number;
  readonly downloadCount: number;
  readonly targets: { readonly client: boolean; readonly daemon: boolean };
  readonly runtime: { ui?: string; daemonApi?: string; javascript?: string } | null;
  readonly signed: boolean;
  readonly downloadUrl: string;
  readonly status?: string;
}

export interface RegistryPluginDetail extends RegistryPluginSummary {
  readonly description: string;
  readonly homepage: string | null;
  readonly repository: string | null;
  readonly versions: readonly RegistryVersionSummary[];
  readonly status?: string;
  readonly moderation?: { state: string; reason?: string } | null;
}

export interface RegistryListResult {
  readonly total: number;
  readonly page: number;
  readonly pageSize: number;
  readonly sort: string;
  readonly order: string;
  readonly plugins: readonly RegistryPluginSummary[];
}

export interface RegistryListQuery {
  readonly q?: string;
  readonly category?: string;
  readonly target?: "client" | "daemon";
  readonly publisher?: string;
  readonly sort?: string;
  readonly order?: "asc" | "desc";
  readonly page?: number;
  readonly pageSize?: number;
}

export interface RegistryValidationReport {
  readonly ok: boolean;
  readonly packageId?: string;
  readonly version?: string;
  readonly sha256?: string;
  readonly sizeBytes?: number;
  readonly targets?: { client: boolean; daemon: boolean };
  readonly diagnostics: readonly { code: string; path: string; message: string }[];
}

export class RegistryClientError extends Error {
  readonly statusCode: number;
  readonly code: string;
  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.name = "RegistryClientError";
    this.statusCode = statusCode;
    this.code = code;
  }
}

export interface RegistryPublisherInfo {
  readonly id: string;
  readonly slug: string;
  readonly name: string;
  readonly roles: readonly string[];
  readonly createdAt: string;
}

export interface RegistryCreatePublisherResult {
  readonly publisher: RegistryPublisherInfo;
  readonly apiKey: { readonly id: string; readonly secret: string };
}

export class RegistryClient {
  constructor(
    readonly baseUrl: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  private async request(
    method: string,
    path: string,
    options: { auth?: string; json?: unknown; formData?: FormData } = {},
  ): Promise<Response> {
    const headers: Record<string, string> = {};
    if (options.auth) headers.authorization = `Bearer ${options.auth}`;
    let body: string | FormData | undefined;
    if (options.json !== undefined) {
      headers["content-type"] = "application/json";
      body = JSON.stringify(options.json);
    }
    if (options.formData) {
      body = options.formData;
    }
    const response = await this.fetchImpl(`${this.baseUrl}${path}`, {
      method,
      headers,
      body,
      redirect: "follow",
    });
    if (response.status >= 400) {
      let code = "registry_error";
      let message = `Registry request failed with HTTP ${response.status}.`;
      try {
        const bodyJson = (await response.json()) as { error?: string; message?: string };
        code = bodyJson.error ?? code;
        message = bodyJson.message ?? message;
      } catch {
        // non-JSON error body
      }
      throw new RegistryClientError(response.status, code, message);
    }
    return response;
  }

  async health(): Promise<{ status: string; plugins: number }> {
    const response = await this.request("GET", "/api/v1/health");
    return (await response.json()) as { status: string; plugins: number };
  }

  async categories(): Promise<{ id: string; name: string; description: string }[]> {
    const response = await this.request("GET", "/api/v1/categories");
    const body = (await response.json()) as { categories: { id: string; name: string; description: string }[] };
    return body.categories;
  }

  async listPlugins(query: RegistryListQuery = {}): Promise<RegistryListResult> {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && value !== "") params.set(key, String(value));
    }
    const response = await this.request("GET", `/api/v1/plugins?${params.toString()}`);
    return (await response.json()) as RegistryListResult;
  }

  async getPlugin(id: string): Promise<RegistryPluginDetail> {
    const response = await this.request("GET", `/api/v1/plugins/${encodeURIComponent(id)}`);
    return (await response.json()) as RegistryPluginDetail;
  }

  async validatePackage(bytes: Uint8Array, filename: string): Promise<RegistryValidationReport> {
    const form = new FormData();
    form.append("package", new Blob([bytes], { type: "application/zip" }), filename);
    const response = await this.request("POST", "/api/v1/validate", { formData: form });
    return (await response.json()) as RegistryValidationReport;
  }

  async downloadPackage(versionDownloadUrl: string): Promise<{ bytes: Uint8Array; sha256: string }> {
    const url = versionDownloadUrl.startsWith("http")
      ? versionDownloadUrl
      : `${this.baseUrl}${versionDownloadUrl}`;
    const response = await this.fetchImpl(url, { redirect: "follow" });
    if (response.status >= 400) {
      throw new RegistryClientError(response.status, "registry_download_failed", "Failed to download package.");
    }
    const sha256 = response.headers.get("x-mcsl-sha256") ?? "";
    return { bytes: new Uint8Array(await response.arrayBuffer()), sha256 };
  }

  /** Download a version straight from the registry base URL (host-agnostic). */
  async downloadVersion(pluginId: string, version: string): Promise<{ bytes: Uint8Array; sha256: string }> {
    return this.downloadPackage(`/api/v1/plugins/${encodeURIComponent(pluginId)}/versions/${encodeURIComponent(version)}/download`);
  }

  // ------------------------------------------------------------ publisher

  async registerPublisher(
    slug: string,
    name: string,
    email?: string,
    homepage?: string,
  ): Promise<RegistryCreatePublisherResult> {
    const response = await this.request("POST", "/api/v1/publishers", {
      json: { slug, name, email, homepage },
    });
    return (await response.json()) as RegistryCreatePublisherResult;
  }

  async me(auth: string): Promise<Record<string, unknown>> {
    const response = await this.request("GET", "/api/v1/me", { auth });
    return (await response.json()) as Record<string, unknown>;
  }

  async rotateKey(auth: string, keyId: string): Promise<{ apiKey: { id: string; secret: string } }> {
    const response = await this.request("POST", `/api/v1/me/keys/${encodeURIComponent(keyId)}/rotate`, { auth });
    return (await response.json()) as { apiKey: { id: string; secret: string } };
  }

  async revokeKey(auth: string, keyId: string): Promise<void> {
    await this.request("DELETE", `/api/v1/me/keys/${encodeURIComponent(keyId)}`, { auth });
  }

  async myPlugins(auth: string): Promise<{ plugins: RegistryPluginDetail[] }> {
    const response = await this.request("GET", "/api/v1/me/plugins", { auth });
    return (await response.json()) as { plugins: RegistryPluginDetail[] };
  }

  async publishPlugin(
    auth: string,
    bytes: Uint8Array,
    filename: string,
    fields: Record<string, string>,
  ): Promise<RegistryPluginDetail> {
    const form = new FormData();
    for (const [key, value] of Object.entries(fields)) {
      if (value !== undefined && value !== "") form.append(key, value);
    }
    form.append("package", new Blob([bytes], { type: "application/zip" }), filename);
    const response = await this.request("POST", "/api/v1/plugins", { auth, formData: form });
    return (await response.json()) as RegistryPluginDetail;
  }

  async publishVersion(
    auth: string,
    pluginId: string,
    bytes: Uint8Array,
    filename: string,
    changelog?: string,
  ): Promise<RegistryPluginDetail> {
    const form = new FormData();
    if (changelog) form.append("changelog", changelog);
    form.append("package", new Blob([bytes], { type: "application/zip" }), filename);
    const response = await this.request("POST", `/api/v1/plugins/${encodeURIComponent(pluginId)}/versions`, {
      auth,
      formData: form,
    });
    return (await response.json()) as RegistryPluginDetail;
  }

  async patchPlugin(
    auth: string,
    pluginId: string,
    patch: Record<string, unknown>,
  ): Promise<RegistryPluginDetail> {
    const response = await this.request("PATCH", `/api/v1/plugins/${encodeURIComponent(pluginId)}`, {
      auth,
      json: patch,
    });
    return (await response.json()) as RegistryPluginDetail;
  }

  async setPluginStatus(auth: string, pluginId: string, publish: boolean): Promise<RegistryPluginDetail> {
    const response = await this.request(
      "POST",
      `/api/v1/plugins/${encodeURIComponent(pluginId)}/${publish ? "publish" : "unpublish"}`,
      { auth },
    );
    return (await response.json()) as RegistryPluginDetail;
  }

  async setVersionStatus(
    auth: string,
    pluginId: string,
    version: string,
    publish: boolean,
  ): Promise<RegistryPluginDetail> {
    const response = await this.request(
      "POST",
      `/api/v1/plugins/${encodeURIComponent(pluginId)}/versions/${encodeURIComponent(version)}/${publish ? "publish" : "unpublish"}`,
      { auth },
    );
    return (await response.json()) as RegistryPluginDetail;
  }

  async deleteVersion(auth: string, pluginId: string, version: string): Promise<void> {
    await this.request(
      "DELETE",
      `/api/v1/plugins/${encodeURIComponent(pluginId)}/versions/${encodeURIComponent(version)}`,
      { auth },
    );
  }

  async archivePlugin(auth: string, pluginId: string): Promise<void> {
    await this.request("DELETE", `/api/v1/plugins/${encodeURIComponent(pluginId)}`, { auth });
  }

  // -------------------------------------------------------------- admin

  async moderationQueue(auth: string): Promise<{ queue: RegistryPluginDetail[] }> {
    const response = await this.request("GET", "/api/v1/admin/moderation/queue", { auth });
    return (await response.json()) as { queue: RegistryPluginDetail[] };
  }

  async approvePlugin(auth: string, pluginId: string): Promise<RegistryPluginDetail> {
    const response = await this.request("POST", `/api/v1/admin/plugins/${encodeURIComponent(pluginId)}/approve`, { auth });
    return (await response.json()) as RegistryPluginDetail;
  }

  async rejectPlugin(auth: string, pluginId: string, reason: string): Promise<RegistryPluginDetail> {
    const response = await this.request("POST", `/api/v1/admin/plugins/${encodeURIComponent(pluginId)}/reject`, {
      auth,
      json: { reason },
    });
    return (await response.json()) as RegistryPluginDetail;
  }

  async listAdminPublishers(auth: string): Promise<{ publishers: { id: string; slug: string; name: string; status: string; createdAt: string }[] }> {
    const response = await this.request("GET", "/api/v1/admin/publishers", { auth });
    return (await response.json()) as { publishers: { id: string; slug: string; name: string; status: string; createdAt: string }[] };
  }

  async setPublisherStatus(auth: string, publisherId: string, ban: boolean): Promise<void> {
    await this.request("POST", `/api/v1/admin/publishers/${encodeURIComponent(publisherId)}/${ban ? "ban" : "unban"}`, { auth });
  }

  async exportBackup(auth: string): Promise<{ exportedAt: string; index: unknown; packages: Record<string, string> }> {
    const response = await this.request("GET", "/api/v1/admin/export", { auth });
    return (await response.json()) as { exportedAt: string; index: unknown; packages: Record<string, string> };
  }
}
