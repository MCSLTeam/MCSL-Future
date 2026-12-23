/**
 * Minimal, safe ZIP reader for `.mpx` packages.
 *
 * Mirrors the client-side validator's reader: UTF-8 names only, stored or
 * deflate entries only, no encryption, no multi-disk, zip-slip-safe path
 * normalization. Deflate is inflated with the platform `DecompressionStream`.
 */

const ZIP_LOCAL_FILE_HEADER = 0x04034b50;
const ZIP_CENTRAL_DIRECTORY_HEADER = 0x02014b50;
const ZIP_END_OF_CENTRAL_DIRECTORY = 0x06054b50;
const ZIP_UTF8_FLAG = 0x0800;
const ZIP_ENCRYPTED_FLAG = 0x0001;
const ZIP_METHOD_STORED = 0;
const ZIP_METHOD_DEFLATE = 8;

interface ZipEntryMetadata {
  path: string;
  compressionMethod: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
}

export interface ZipEntry {
  readonly path: string;
  readonly bytes: Uint8Array;
  readonly compressionMethod: number;
  readonly compressedSize: number;
  readonly uncompressedSize: number;
}

export type ZipReadResult =
  | { readonly ok: true; readonly entries: ReadonlyMap<string, ZipEntry> }
  | { readonly ok: false; readonly diagnostics: readonly string[] };

export interface ZipReadLimits {
  readonly maxFiles: number;
  readonly maxSingleFileBytes: number;
  readonly maxTotalBytes: number;
  readonly maxPathLength: number;
}

export const DEFAULT_ZIP_LIMITS: ZipReadLimits = {
  maxFiles: 64,
  maxSingleFileBytes: 2 * 1024 * 1024,
  maxTotalBytes: 12 * 1024 * 1024,
  maxPathLength: 180,
};

export async function readZipEntries(
  packageBytes: ArrayBufferView | ArrayBuffer,
  limits: ZipReadLimits = DEFAULT_ZIP_LIMITS,
): Promise<ZipReadResult> {
  const bytes = toBytes(packageBytes);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const diagnostics: string[] = [];

  const eocd = findEndOfCentralDirectory(bytes);
  if (eocd < 0) {
    return fail(["zip_eocd_not_found", "ZIP end-of-central-directory record not found."]);
  }
  if (eocd + 22 > bytes.byteLength) {
    return fail(["zip_eocd_invalid", "ZIP end-of-central-directory record is truncated."]);
  }

  const disk = view.getUint16(eocd + 4, true);
  const centralDisk = view.getUint16(eocd + 6, true);
  const entryCount = view.getUint16(eocd + 10, true);
  const centralSize = view.getUint32(eocd + 12, true);
  const centralOffset = view.getUint32(eocd + 16, true);
  const commentLength = view.getUint16(eocd + 20, true);
  if (eocd + 22 + commentLength > bytes.byteLength) {
    return fail(["zip_eocd_invalid", "ZIP end-of-central-directory comment is truncated."]);
  }
  if (disk !== 0 || centralDisk !== 0) {
    return fail(["zip_multi_disk", "Multi-disk ZIP packages are not supported."]);
  }
  if (entryCount > limits.maxFiles) {
    return fail([`zip_file_count_exceeded`, `ZIP has more than ${limits.maxFiles} files.`]);
  }
  if (centralOffset + centralSize > bytes.byteLength) {
    return fail(["zip_central_directory_invalid", "ZIP central directory is out of bounds."]);
  }

  const metadata: ZipEntryMetadata[] = [];
  let offset = centralOffset;
  for (let index = 0; index < entryCount; index += 1) {
    if (
      offset + 46 > bytes.byteLength ||
      view.getUint32(offset, true) !== ZIP_CENTRAL_DIRECTORY_HEADER
    ) {
      return fail([`zip_central_entry_invalid`, `ZIP central directory entry $[${index}] is invalid.`]);
    }
    const flags = view.getUint16(offset + 8, true);
    const compressionMethod = view.getUint16(offset + 10, true);
    const compressedSize = view.getUint32(offset + 20, true);
    const uncompressedSize = view.getUint32(offset + 24, true);
    const fileNameLength = view.getUint16(offset + 28, true);
    const extraLength = view.getUint16(offset + 30, true);
    const commentLength = view.getUint16(offset + 32, true);
    const localHeaderOffset = view.getUint32(offset + 42, true);
    const nameStart = offset + 46;
    const nextOffset = nameStart + fileNameLength + extraLength + commentLength;

    if (nextOffset > bytes.byteLength) {
      return fail([`zip_central_entry_invalid`, "ZIP entry name is out of bounds."]);
    }
    if ((flags & ZIP_ENCRYPTED_FLAG) !== 0) {
      return fail([`zip_encrypted`, "Encrypted ZIP entries are not allowed."]);
    }
    if ((flags & ZIP_UTF8_FLAG) === 0) {
      return fail([`zip_name_encoding_invalid`, "ZIP entry names must use UTF-8."]);
    }
    if (compressionMethod !== ZIP_METHOD_STORED && compressionMethod !== ZIP_METHOD_DEFLATE) {
      return fail([`zip_compression_unsupported`, "Only stored or deflate ZIP entries are supported."]);
    }
    if (uncompressedSize > limits.maxSingleFileBytes) {
      return fail([`zip_entry_too_large`, `ZIP entry exceeds ${limits.maxSingleFileBytes} bytes.`]);
    }

    const rawName = decodeUtf8(bytes.subarray(nameStart, nameStart + fileNameLength));
    const normalized = normalizeZipPath(rawName, limits.maxPathLength);
    if (!normalized.ok) {
      return fail([normalized.code, normalized.message]);
    }
    if (!normalized.path.endsWith("/")) {
      metadata.push({
        path: normalized.path,
        compressionMethod,
        compressedSize,
        uncompressedSize,
        localHeaderOffset,
      });
    }
    offset = nextOffset;
  }

  const seen = new Set<string>();
  let totalUncompressed = 0;
  const entries = new Map<string, ZipEntry>();
  for (const entry of metadata) {
    if (seen.has(entry.path)) {
      return fail([`zip_duplicate_path`, `ZIP entry path '${entry.path}' is duplicated.`]);
    }
    seen.add(entry.path);
    totalUncompressed += entry.uncompressedSize;
    if (totalUncompressed > limits.maxTotalBytes) {
      return fail([`zip_uncompressed_too_large`, "ZIP uncompressed payload is too large."]);
    }
    const payload = await readZipEntryPayload(bytes, view, entry);
    if (payload === null) {
      return fail([`zip_payload_invalid`, `Failed to read ZIP entry '${entry.path}'.`]);
    }
    if (payload.byteLength !== entry.uncompressedSize) {
      return fail([`zip_size_mismatch`, "ZIP entry size does not match metadata."]);
    }
    entries.set(entry.path, {
      path: entry.path,
      bytes: payload,
      compressionMethod: entry.compressionMethod,
      compressedSize: entry.compressedSize,
      uncompressedSize: entry.uncompressedSize,
    });
  }

  return { ok: true, entries };
}

async function readZipEntryPayload(
  bytes: Uint8Array,
  view: DataView,
  entry: ZipEntryMetadata,
): Promise<Uint8Array | null> {
  const offset = entry.localHeaderOffset;
  if (
    offset + 30 > bytes.byteLength ||
    view.getUint32(offset, true) !== ZIP_LOCAL_FILE_HEADER
  ) {
    return null;
  }
  const fileNameLength = view.getUint16(offset + 26, true);
  const extraLength = view.getUint16(offset + 28, true);
  const payloadStart = offset + 30 + fileNameLength + extraLength;
  const payloadEnd = payloadStart + entry.compressedSize;
  if (payloadEnd > bytes.byteLength) return null;

  const payload = bytes.subarray(payloadStart, payloadEnd);
  if (entry.compressionMethod === ZIP_METHOD_STORED) {
    return new Uint8Array(payload);
  }

  try {
    const payloadBuffer = new ArrayBuffer(payload.byteLength);
    new Uint8Array(payloadBuffer).set(payload);
    const stream = new Response(payloadBuffer).body?.pipeThrough(
      new DecompressionStream("deflate-raw"),
    );
    if (!stream) throw new Error("Decompression stream unavailable.");
    return new Uint8Array(await new Response(stream).arrayBuffer());
  } catch {
    return null;
  }
}

function findEndOfCentralDirectory(bytes: Uint8Array): number {
  const minOffset = Math.max(0, bytes.byteLength - 22 - 0xffff);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let offset = bytes.byteLength - 22; offset >= minOffset; offset -= 1) {
    if (view.getUint32(offset, true) === ZIP_END_OF_CENTRAL_DIRECTORY) {
      return offset;
    }
  }
  return -1;
}

function normalizeZipPath(
  raw: string,
  maxPathLength: number,
): { ok: true; path: string } | { ok: false; code: string; message: string } {
  if (raw.length === 0) {
    return { ok: false, code: "zip_path_empty", message: "ZIP entry name is empty." };
  }
  if (raw.includes("\\")) {
    return { ok: false, code: "zip_path_invalid", message: "ZIP entry name contains a backslash." };
  }
  const normalized = raw.replace(/^\/+/, "");
  if (
    normalized.length === 0 ||
    normalized.length > maxPathLength ||
    normalized.startsWith("../") ||
    normalized === ".." ||
    normalized.split("/").some((segment) => segment === "..") ||
    /^[A-Za-z]:/.test(normalized) ||
    normalized.startsWith("/")
  ) {
    return {
      ok: false,
      code: "zip_path_invalid",
      message: `ZIP entry name '${raw}' is not a safe relative path.`,
    };
  }
  return { ok: true, path: normalized };
}

function toBytes(input: ArrayBufferView | ArrayBuffer): Uint8Array {
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
}

function decodeUtf8(bytes: Uint8Array): string {
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}

function fail(pair: [string, string]): ZipReadResult {
  return { ok: false, diagnostics: [`${pair[0]}: ${pair[1]}`] };
}
