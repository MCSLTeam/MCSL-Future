/**
 * Test helpers: a minimal *stored*-entry ZIP writer so tests can fabricate
 * valid (and invalid) `.mpx` packages without depending on a builder.
 */

import { createHash } from "node:crypto";

export function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export function utf8(value: string): Uint8Array {
  return new TextEncoder().encode(value);
}

export function jsonBytes(value: unknown): Uint8Array {
  return utf8(JSON.stringify(value, null, 2));
}

// ------------------------------------------------------------------ CRC-32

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
  for (let i = 0; i < bytes.byteLength; i += 1) {
    crc = CRC_TABLE[(crc ^ bytes[i]!) & 0xff]! ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

// ------------------------------------------------------------------ zip writer

interface ZipFileEntry {
  readonly path: string;
  readonly bytes: Uint8Array;
}

/** Build a ZIP archive with stored (uncompressed) entries. */
export function buildStoredZip(entries: readonly ZipFileEntry[]): Uint8Array {
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const name = utf8(entry.path);
    const crc = crc32(entry.bytes);
    const local = new Uint8Array(30 + name.byteLength + entry.bytes.byteLength);
    const view = new DataView(local.buffer);
    view.setUint32(0, 0x04034b50, true);
    view.setUint16(4, 20, true); // version needed
    view.setUint16(6, 0x0800, true); // UTF-8 flag
    view.setUint16(8, 0, true); // stored
    view.setUint16(10, 0, true);
    view.setUint16(12, 0, true);
    view.setUint32(14, crc, true);
    view.setUint32(18, entry.bytes.byteLength, true);
    view.setUint32(22, entry.bytes.byteLength, true);
    view.setUint16(26, name.byteLength, true);
    view.setUint16(28, 0, true);
    local.set(name, 30);
    local.set(entry.bytes, 30 + name.byteLength);
    localParts.push(local);

    const central = new Uint8Array(46 + name.byteLength);
    const cview = new DataView(central.buffer);
    cview.setUint32(0, 0x02014b50, true);
    cview.setUint16(4, 20, true); // version made by
    cview.setUint16(6, 20, true); // version needed
    cview.setUint16(8, 0x0800, true); // UTF-8 flag
    cview.setUint16(10, 0, true); // stored
    cview.setUint16(12, 0, true);
    cview.setUint16(14, 0, true);
    cview.setUint32(16, crc, true);
    cview.setUint32(20, entry.bytes.byteLength, true);
    cview.setUint32(24, entry.bytes.byteLength, true);
    cview.setUint16(28, name.byteLength, true);
    cview.setUint16(30, 0, true);
    cview.setUint16(32, 0, true);
    cview.setUint16(34, 0, true);
    cview.setUint16(36, 0, true);
    cview.setUint32(38, 0, true);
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
  eview.setUint16(8, entries.length, true);
  eview.setUint16(10, entries.length, true);
  eview.setUint32(12, centralBlob.byteLength, true);
  eview.setUint32(16, localBlob.byteLength, true);
  eview.setUint16(20, 0, true);

  return concat([localBlob, centralBlob, eocd]);
}

function concat(parts: readonly Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.byteLength, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.byteLength;
  }
  return out;
}

// --------------------------------------------------------------- mpx fixtures

export interface MpxFixture {
  readonly bytes: Uint8Array;
  readonly manifest: Record<string, unknown>;
}

export function buildMpxFixture(options: {
  readonly packageId?: string;
  readonly version?: string;
  readonly publisher?: string;
  readonly displayName?: string;
  readonly extraFiles?: Record<string, Uint8Array>;
  readonly manifestOverride?: Record<string, unknown>;
  readonly skipUi?: boolean;
} = {}): MpxFixture {
  const packageId = options.packageId ?? "test.hello-world";
  const version = options.version ?? "1.0.0";
  const publisher = options.publisher ?? "test.publisher";
  const displayName = options.displayName ?? "Hello World";

  const uiBytes = utf8(
    JSON.stringify({
      schema: "mcsl.ui.v1",
      root: { type: "View", props: { Direction: "Vertical" }, children: [] },
    }),
  );

  const manifest: Record<string, unknown> = {
    schema: "https://mcsl-team.github.io/schemas/mcsl-extension-1.0.schema.json",
    package: { id: packageId, version, publisher, displayName },
    targets: options.skipUi
      ? {}
      : {
          client: {
            ui: { path: "client/ui.json", sha256: sha256Hex(uiBytes) },
          },
        },
    permissions: { host: [], events: [], network: [] },
    integrity: { algorithm: "sha256", signed: false },
    ...options.manifestOverride,
  };

  const files: Record<string, Uint8Array> = {
    "manifest.json": jsonBytes(manifest),
  };
  if (!options.skipUi) files["client/ui.json"] = uiBytes;
  if (options.extraFiles) {
    for (const [path, bytes] of Object.entries(options.extraFiles)) {
      files[path] = bytes;
    }
  }

  const entries = Object.entries(files).map(([path, bytes]) => ({ path, bytes }));
  return { bytes: buildStoredZip(entries), manifest };
}
