/** SHA-256 hex helper for the designer (browser-compatible). */

export async function sha256Hex(
  data: ArrayBuffer | ArrayBufferView,
): Promise<string> {
  const buffer =
    data instanceof ArrayBuffer
      ? data
      : data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
  const digest = await crypto.subtle.digest("SHA-256", buffer as ArrayBuffer);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}
