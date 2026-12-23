/**
 * MCSL Plugin Registry — domain types.
 *
 * The registry is the *public API* of the MCSL Future extension system.
 * It stores `.mpx` extension packages, their normalized manifests and the
 * publisher/moderation metadata around them. The client (WPF / Web) and the
 * market site are consumers of this API, never the other way around.
 */

/** Registry record version for the on-disk index. */
export const INDEX_SCHEMA_VERSION = 1;

export type PublisherStatus = "active" | "banned";
export type PublisherRole = "publisher" | "admin";

export interface PublisherKeyRecord {
  readonly id: string;
  readonly name: string;
  /** SHA-256 hex of the raw API key. The raw key is only shown once. */
  readonly sha256: string;
  readonly createdAt: string;
  readonly lastUsedAt?: string;
  readonly revoked: boolean;
}

export interface PublisherRecord {
  readonly id: string;
  /** Unique human-readable handle, e.g. `mcsl-team`. */
  readonly slug: string;
  readonly name: string;
  readonly email?: string;
  readonly homepage?: string;
  readonly status: PublisherStatus;
  readonly roles: readonly PublisherRole[];
  readonly createdAt: string;
  readonly keys: Readonly<Record<string, PublisherKeyRecord>>;
}

export type PluginStatus = "draft" | "published" | "unpublished" | "archived";

export type VersionStatus = "published" | "unpublished" | "rejected";

export type ModerationState = "pending" | "approved" | "rejected";

export interface ModerationRecord {
  readonly state: ModerationState;
  readonly requestedAt: string;
  readonly reviewedAt?: string;
  readonly reviewedBy?: string;
  readonly reason?: string;
}

export interface VersionReviewRecord {
  readonly state: ModerationState;
  readonly requestedAt: string;
  readonly reviewedAt?: string;
  readonly reviewedBy?: string;
  readonly reason?: string;
}

/** Normalized manifest, persisted as-is (validated JSON). */
export type ManifestJson = Record<string, unknown>;

export interface PluginVersionRecord {
  readonly version: string;
  readonly status: VersionStatus;
  readonly changelog?: string;
  /** SHA-256 hex of the whole `.mpx` archive. */
  readonly sha256: string;
  readonly sizeBytes: number;
  readonly manifest: ManifestJson;
  readonly targets: { readonly client: boolean; readonly daemon: boolean };
  readonly releasedAt: string;
  readonly downloadCount: number;
  readonly review?: VersionReviewRecord;
  /** Declared image resource path (first image resource), extracted for serving. */
  readonly iconPath?: string;
}

export interface PluginTargets {
  readonly client: boolean;
  readonly daemon: boolean;
}

export interface PluginRecord {
  /** Package id from the manifest (also the map key), e.g. `community.foo.status`. */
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
  readonly status: PluginStatus;
  readonly moderation?: ModerationRecord;
  readonly targets: PluginTargets;
  readonly versions: Readonly<Record<string, PluginVersionRecord>>;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface CategoryRecord {
  readonly id: string;
  readonly name: string;
  readonly description: string;
}

export interface RegistryIndex {
  readonly schemaVersion: typeof INDEX_SCHEMA_VERSION;
  categories: readonly CategoryRecord[];
  publishers: Record<string, PublisherRecord>;
  plugins: Record<string, PluginRecord>;
}

export interface RegistryConfig {
  readonly dataDir: string;
  /** Absolute path to the directory holding the public JSON schemas. */
  readonly schemasDir?: string;
  readonly publicBaseUrl: string;
  /** When true, new plugins need moderator approval before going public. */
  readonly moderation: boolean;
  /** Optional bootstrap admin API key (`mcsr_admin_...`). */
  readonly bootstrapAdminKey?: string;
  readonly maxPackageBytes: number;
  readonly allowPublicRegistration: boolean;
  /** CORS allowed origins; empty disables cross-origin requests. */
  readonly corsOrigins?: readonly string[];
  /** Rate limit: max requests per IP per window. 0 disables. */
  readonly rateLimitMax?: number;
  /** Rate limit window in minutes. */
  readonly rateLimitWindowMs?: number;
}

export const DEFAULT_CATEGORIES: readonly CategoryRecord[] = [
  { id: "server-utility", name: "Server Utility", description: "Console helpers, managers and instance utilities." },
  { id: "server-core", name: "Server Core", description: "Server cores, template providers and runtime resolvers." },
  { id: "monitoring", name: "Monitoring", description: "Status panels, metrics, health and reporting." },
  { id: "backup", name: "Backup", description: "Backup providers and snapshot tooling." },
  { id: "network", name: "Network", description: "Tunnels, proxies, ports and network tooling." },
  { id: "automation", name: "Automation", description: "Pipelines, hooks and workflow automation." },
  { id: "theming", name: "Theming", description: "Themes, design tokens and icon packs." },
  { id: "language", name: "Language", description: "Language packs and localization." },
  { id: "other", name: "Other", description: "Anything that does not fit elsewhere." },
];
