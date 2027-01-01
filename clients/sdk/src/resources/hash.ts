const hashChunkBytes = 16 << 20;
const HEX_BYTES = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, "0"));
const hex = (bytes: Uint8Array) => {
  let out = "";
  for (let i = 0; i < bytes.length; i += 1) out += HEX_BYTES[bytes[i]!]!;
  return out;
};

/** Both checksums consume the same local buffer, in file order. */
export async function createUploadHasher() {
  const { createSHA256 } = await import("hash-wasm");
  const whole = await createSHA256();
  return {
    async hashPart(blob: Blob, signal: AbortSignal): Promise<string> {
      signal.throwIfAborted();
      const buffer = await blob.arrayBuffer();
      signal.throwIfAborted();
      whole.update(new Uint8Array(buffer));
      const digest = await crypto.subtle.digest("SHA-256", buffer);
      signal.throwIfAborted();
      return hex(new Uint8Array(digest));
    },
    digest(): string {
      return whole.digest();
    },
  };
}

/** Bounded local reads also cover retries whose incremental state was lost. */
export async function hashUploadFile(blob: Blob, signal: AbortSignal): Promise<string> {
  signal.throwIfAborted();
  const { createSHA256 } = await import("hash-wasm");
  signal.throwIfAborted();
  const whole = await createSHA256();
  signal.throwIfAborted();
  for (let offset = 0; offset < blob.size; offset += hashChunkBytes) {
    const buffer = await blob.slice(offset, offset + hashChunkBytes).arrayBuffer();
    signal.throwIfAborted();
    whole.update(new Uint8Array(buffer));
  }
  signal.throwIfAborted();
  return whole.digest();
}
