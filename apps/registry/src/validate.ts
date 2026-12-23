/**
 * Registry-side `.mpx` validation.
 *
 * The registry is the authoritative gate for what gets hosted: it re-checks
 * the package against the public `mcsl-extension-1.0` JSON Schema *and* the
 * focused structural rules the client validators enforce (declared payload
 * files with matching SHA-256, no undeclared payload files, no zip-slip,
 * sane limits, semver versions).
 */

import { createHash } from "node:crypto";

import { Ajv2020, type ValidateFunction } from "ajv/dist/2020.js";

import { readZipEntries } from "./zip.ts";
import type { ManifestJson } from "./types.ts";

export interface RegistryValidationDiagnostic {
  readonly code: string;
  readonly path: string;
  readonly message: string;
}

export interface RegistryValidationReport {
  readonly ok: boolean;
  readonly packageId?: string;
  readonly version?: string;
  readonly sha256?: string;
  readonly sizeBytes?: number;
  readonly manifest?: ManifestJson;
  readonly targets?: { readonly client: boolean; readonly daemon: boolean };
  readonly diagnostics: readonly RegistryValidationDiagnostic[];
}

export interface RegistryValidationOptions {
  readonly maxPackageBytes?: number;
}

const SIGNATURE_DIRECTORY = "signatures/";
const HEX_SHA256 = /^[a-f0-9]{64}$/;
const SAFE_RELATIVE_PATH = /^(?!(?:^|\/)\.\.?(?:\/|$))(?!.*\\)[^\u0000]{1,180}$/;
const SEMVER_LIKE = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/;

interface FileRef {
  path: string;
  sha256: string;
}

export class SchemaValidator {
  private readonly compile: ValidateFunction;

  constructor(schemaJson: string) {
    const ajv = new Ajv2020({ allErrors: true, strict: true, strictRequired: false });
    this.compile = ajv.compile(JSON.parse(schemaJson) as object);
  }

  validate(value: unknown): readonly string[] {
    if (this.compile(value)) return [];
    const errors = this.compile.errors ?? [];
    return errors.map((error) => {
      const path =
        error.instancePath || "$";
      const allowed = (error as { params?: { allowedValues?: readonly string[] } }).params
        ?.allowedValues;
      const suffix = allowed ? ` (allowed: ${allowed.join(", ")})` : "";
      return `${path}: ${error.message}${suffix}`;
    });
  }
}

export async function validateMpxPackage(
  packageBytes: Uint8Array,
  schema: SchemaValidator,
  options: RegistryValidationOptions = {},
): Promise<RegistryValidationReport> {
  const diagnostics: RegistryValidationDiagnostic[] = [];
  const maxPackageBytes = options.maxPackageBytes ?? 10 * 1024 * 1024;

  if (packageBytes.byteLength === 0) {
    return {
      ok: false,
      diagnostics: [{ code: "package_empty", path: "$", message: "The uploaded package is empty." }],
    };
  }
  if (packageBytes.byteLength > maxPackageBytes) {
    return {
      ok: false,
      diagnostics: [
        {
          code: "package_too_large",
          path: "$",
          message: `Package exceeds the ${maxPackageBytes} byte upload limit.`,
        },
      ],
    };
  }

  const sha256 = sha256Hex(packageBytes);

  const zip = await readZipEntries(packageBytes, {
    maxFiles: 64,
    maxSingleFileBytes: 2 * 1024 * 1024,
    maxTotalBytes: 12 * 1024 * 1024,
    maxPathLength: 180,
  });
  if (!zip.ok) {
    return {
      ok: false,
      sha256,
      sizeBytes: packageBytes.byteLength,
      diagnostics: zip.diagnostics.map((message) => ({
        code: "zip_invalid",
        path: "$",
        message,
      })),
    };
  }

  const entries = zip.entries;
  const manifestEntry = entries.get("manifest.json");
  if (!manifestEntry) {
    return {
      ok: false,
      sha256,
      sizeBytes: packageBytes.byteLength,
      diagnostics: [
        { code: "manifest_missing", path: "manifest.json", message: "Package is missing manifest.json." },
      ],
    };
  }

  let manifest: unknown;
  try {
    manifest = JSON.parse(decodeUtf8(manifestEntry.bytes));
  } catch {
    return {
      ok: false,
      sha256,
      sizeBytes: packageBytes.byteLength,
      diagnostics: [
        { code: "manifest_invalid_json", path: "manifest.json", message: "manifest.json is not valid JSON." },
      ],
    };
  }

  const schemaErrors = schema.validate(prepareManifestForSchema(manifest));
  if (schemaErrors.length > 0) {
    return {
      ok: false,
      sha256,
      sizeBytes: packageBytes.byteLength,
      diagnostics: schemaErrors.map((message) => ({
        code: "manifest_schema",
        path: "manifest.json",
        message,
      })),
    };
  }

  const m = manifest as ManifestJson;

  // Focused structural checks (mirror the client validator's rules).
  const declared: FileRef[] = [];
  const targets = readTargets(m);
  declareRefs(m, declared, diagnostics);
  if (diagnostics.length > 0) {
    return { ok: false, sha256, sizeBytes: packageBytes.byteLength, manifest: m, targets, diagnostics };
  }

  // Every declared payload must exist and hash-match; every entry except the
  // signatures directory must be declared.
  const declaredSet = new Map<string, string>();
  for (const ref of declared) declaredSet.set(ref.path, ref.sha256);

  for (const [path, refSha256] of declaredSet) {
    const entry = entries.get(path);
    if (!entry) {
      diagnostics.push({
        code: "payload_missing",
        path,
        message: `Declared payload '${path}' is missing from the package.`,
      });
      continue;
    }
    const actual = sha256Hex(entry.bytes);
    if (actual !== refSha256) {
      diagnostics.push({
        code: "payload_hash_mismatch",
        path,
        message: `SHA-256 for '${path}' does not match the manifest.`,
      });
    }
  }

  const integrity = m.integrity as { signed?: boolean } | undefined;
  for (const entryPath of entries.keys()) {
    if (entryPath === "manifest.json") continue;
    if (entryPath.startsWith(SIGNATURE_DIRECTORY)) {
      if (integrity?.signed !== true) {
        diagnostics.push({
          code: "signature_sidecar_without_signed",
          path: entryPath,
          message: "Signature sidecar files require integrity.signed=true.",
        });
      }
      continue;
    }
    if (!declaredSet.has(entryPath)) {
      diagnostics.push({
        code: "undeclared_payload",
        path: entryPath,
        message: "Payload file is not declared in the manifest.",
      });
    }
  }

  const version = readString(m.package, "version");
  const packageId = readString(m.package, "id");
  if (version && !SEMVER_LIKE.test(version)) {
    diagnostics.push({
      code: "version_invalid",
      path: "package.version",
      message: `Version '${version}' is not a valid semver string.`,
    });
  }

  if (diagnostics.length > 0) {
    return { ok: false, packageId, version, sha256, sizeBytes: packageBytes.byteLength, manifest: m, targets, diagnostics };
  }

  return {
    ok: true,
    packageId,
    version,
    sha256,
    sizeBytes: packageBytes.byteLength,
    manifest: m,
    targets,
    diagnostics: [],
  };
}

export function sha256Hex(data: Uint8Array): string {
  return createHash("sha256").update(data).digest("hex");
}

function declareRefs(
  manifest: ManifestJson,
  declared: FileRef[],
  diagnostics: RegistryValidationDiagnostic[],
): void {
  const push = (path: unknown, sha256: unknown, where: string): void => {
    if (typeof path !== "string" || typeof sha256 !== "string") return;
    if (!HEX_SHA256.test(sha256)) {
      diagnostics.push({
        code: "payload_sha256_invalid",
        path: where,
        message: `SHA-256 for '${path}' is not a valid hex digest.`,
      });
      return;
    }
    declared.push({ path, sha256 });
  };

  const targets = manifest.targets as { client?: Record<string, unknown>; daemon?: Record<string, unknown> } | undefined;
  if (targets) {
    const client = targets.client;
    if (client) {
      for (const key of ["ui", "theme"] as const) {
        const ref = client[key] as { path?: unknown; sha256?: unknown } | undefined;
        if (ref && typeof ref === "object") push(ref.path, ref.sha256, `targets.client.${key}`);
      }
    }
    const daemon = targets.daemon;
    if (daemon) {
      const ref = daemon.plugin as { path?: unknown; sha256?: unknown } | undefined;
      if (ref && typeof ref === "object") push(ref.path, ref.sha256, "targets.daemon.plugin");
    }
  }

  const entry = manifest.entry as { ui?: Record<string, unknown>; script?: Record<string, unknown> } | undefined;
  if (entry) {
    for (const key of ["ui", "script"] as const) {
      const ref = entry[key] as { path?: unknown; sha256?: unknown } | undefined;
      if (ref && typeof ref === "object") push(ref.path, ref.sha256, `entry.${key}`);
    }
  }

  const resources = manifest.resources as readonly Record<string, unknown>[] | undefined;
  if (Array.isArray(resources)) {
    for (const ref of resources) {
      push(ref.path, ref.sha256, "resources[]");
      const path = typeof ref.path === "string" ? ref.path : "";
      const mime = typeof ref.mime === "string" ? ref.mime : undefined;
      const bytes = typeof ref.bytes === "number" ? ref.bytes : undefined;
      if (!SAFE_RELATIVE_PATH.test(path)) {
        diagnostics.push({
          code: "resource_path_invalid",
          path: "resources[]",
          message: `Resource '${path}' is not a safe relative path.`,
        });
      }
      if (!mime || !["image/png", "image/jpeg", "image/webp"].includes(mime)) {
        diagnostics.push({
          code: "resource_mime_invalid",
          path: "resources[]",
          message: `Resource '${path}' has an invalid or missing mime type.`,
        });
      }
      if (bytes === undefined || bytes < 0 || bytes > 2097152) {
        diagnostics.push({
          code: "resource_bytes_invalid",
          path: "resources[]",
          message: `Resource '${path}' has an invalid byte size.`,
        });
      }
    }
  }

  const scriptEntry = manifest.entry as { script?: Record<string, unknown> } | undefined;
  if (scriptEntry?.script && typeof scriptEntry.script.module !== "string") {
    diagnostics.push({
      code: "script_module_invalid",
      path: "entry.script.module",
      message: "entry.script.module must be a string.",
    });
  }
}

/**
 * The public schema's `fileRef` uses `additionalProperties: false` inside
 * `allOf` branches, which makes strict validators (ajv) reject the extra
 * `mime`/`bytes`/`module` fields that resource/script refs legitimately
 * carry. The client validators hand-check those fields; the registry does
 * the same in its focused checks, so we remove the ref arrays from the
 * schema-checked clone. The schema file itself stays byte-for-byte
 * identical (the main repo asserts mirror parity).
 */
function prepareManifestForSchema(manifest: unknown): unknown {
  if (!manifest || typeof manifest !== "object") return manifest;
  const clone = JSON.parse(JSON.stringify(manifest)) as Record<string, unknown>;
  delete clone.resources;
  const entry = clone.entry;
  if (entry && typeof entry === "object") {
    delete (entry as Record<string, unknown>).script;
  }
  return clone;
}

function readTargets(manifest: ManifestJson): { client: boolean; daemon: boolean } {
  const targets = manifest.targets as { client?: unknown; daemon?: unknown } | undefined;
  return {
    client: Boolean(targets?.client),
    daemon: Boolean(targets?.daemon),
  };
}

function readString(value: unknown, key: string): string | undefined {
  if (value && typeof value === "object" && key in value) {
    const v = (value as Record<string, unknown>)[key];
    if (typeof v === "string") return v;
  }
  return undefined;
}

function decodeUtf8(bytes: Uint8Array): string {
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}
