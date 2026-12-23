/**
 * Minimal stored-entry ZIP writer for the designer.
 *
 * Used to package a daemon plugin bundle (mcsl-plugin.json + assembly +
 * private dependencies) into the `daemon/plugin-bundle.zip` payload that
 * `.mpx` packages carry. Stored (uncompressed) entries keep this dependency
 * free; sizes here are far below any practical limits.
 */

export interface ZipFileInput {
  readonly path: string;
  readonly bytes: Uint8Array;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let index = 0; index < bytes.byteLength; index += 1) {
    crc = CRC_TABLE[(crc ^ bytes[index]!) & 0xff]! ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export function buildStoredZip(files: readonly ZipFileInput[]): Uint8Array {
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const file of files) {
    const name = new TextEncoder().encode(file.path);
    const crc = crc32(file.bytes);

    const local = new Uint8Array(30 + name.byteLength + file.bytes.byteLength);
    const view = new DataView(local.buffer);
    view.setUint32(0, 0x04034b50, true);
    view.setUint16(4, 20, true);
    view.setUint16(6, 0x0800, true);
    view.setUint16(8, 0, true);
    view.setUint32(14, crc, true);
    view.setUint32(18, file.bytes.byteLength, true);
    view.setUint32(22, file.bytes.byteLength, true);
    view.setUint16(26, name.byteLength, true);
    view.setUint16(28, 0, true);
    local.set(name, 30);
    local.set(file.bytes, 30 + name.byteLength);
    localParts.push(local);

    const central = new Uint8Array(46 + name.byteLength);
    const cview = new DataView(central.buffer);
    cview.setUint32(0, 0x02014b50, true);
    cview.setUint16(4, 20, true);
    cview.setUint16(6, 20, true);
    cview.setUint16(8, 0x0800, true);
    cview.setUint16(10, 0, true);
    cview.setUint32(16, crc, true);
    cview.setUint32(20, file.bytes.byteLength, true);
    cview.setUint32(24, file.bytes.byteLength, true);
    cview.setUint16(28, name.byteLength, true);
    cview.setUint32(42, offset, true);
    central.set(name, 46);
    centralParts.push(central);
    offset += local.byteLength;
  }

  const localBlob = concat(localParts);
  const centralBlob = concat(centralParts);
  const eocd = new Uint8Array(22);
  const eview = new DataView(eocd.buffer);
  eview.setUint32(0, 0x06054b50, true);
  eview.setUint16(4, 0, true);
  eview.setUint16(6, 0, true);
  eview.setUint16(8, files.length, true);
  eview.setUint16(10, files.length, true);
  eview.setUint32(12, centralBlob.byteLength, true);
  eview.setUint32(16, localBlob.byteLength, true);
  eview.setUint16(20, 0, true);

  return concat([localBlob, centralBlob, eocd]);
}

function concat(parts: readonly Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.byteLength, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.byteLength;
  }
  return out;
}

/**
 * Package an uploaded daemon build folder into a `daemon/plugin-bundle.zip`.
 * Requires a `mcsl-plugin.json` manifest and at least one `.dll`.
 */
export function buildDaemonBundle(
  files: readonly ZipFileInput[],
): { ok: true; bytes: Uint8Array; entryCount: number; entryAssembly: string } | { ok: false; code: string; message: string } {
  const normalized = files.map((file) => ({
    ...file,
    path: file.path.replace(/^\/+/, "").replace(/\\/g, "/"),
  }));
  const manifestFile = normalized.find((file) => file.path === "mcsl-plugin.json");
  if (!manifestFile) {
    return {
      ok: false,
      code: "bundle_manifest_missing",
      message: "The daemon bundle requires a mcsl-plugin.json manifest.",
    };
  }

  // Content-check the daemon manifest against the core requirements of
  // mcsl-plugin-2.0: package.id/version and entry.assembly/type must exist.
  let manifestJson: Record<string, unknown>;
  try {
    manifestJson = JSON.parse(new TextDecoder().decode(manifestFile.bytes)) as Record<string, unknown>;
  } catch {
    return {
      ok: false,
      code: "bundle_manifest_invalid",
      message: "mcsl-plugin.json is not valid JSON.",
    };
  }
  const manifestPackage = manifestJson.package as { id?: unknown; version?: unknown } | undefined;
  const manifestEntry = manifestJson.entry as { assembly?: unknown; type?: unknown } | undefined;
  if (!manifestPackage || typeof manifestPackage.id !== "string" || typeof manifestPackage.version !== "string") {
    return {
      ok: false,
      code: "bundle_manifest_invalid",
      message: "mcsl-plugin.json requires package.id and package.version.",
    };
  }
  if (!manifestEntry || typeof manifestEntry.assembly !== "string" || typeof manifestEntry.type !== "string") {
    return {
      ok: false,
      code: "bundle_manifest_invalid",
      message: "mcsl-plugin.json requires entry.assembly and entry.type.",
    };
  }
  const entryAssembly = normalized.find(
    (file) => file.path.endsWith(".dll") && !file.path.includes("/"),
  );
  if (!entryAssembly) {
    return {
      ok: false,
      code: "bundle_assembly_missing",
      message: "The daemon bundle requires an entry .dll at the bundle root.",
    };
  }
  const unsupported = normalized.find((file) =>
    file.path.split("/").some((segment) => segment === ".."),
  );
  if (unsupported) {
    return {
      ok: false,
      code: "bundle_path_unsafe",
      message: "Daemon bundle contains an unsafe path.",
    };
  }
  return {
    ok: true,
    bytes: buildStoredZip(normalized),
    entryCount: normalized.length,
    entryAssembly: entryAssembly.path,
  };
}
