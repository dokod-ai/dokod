import { downloadFileContent } from "@dokod/sdk/transfers";

const STALL_TIMEOUT_MS = 30_000;

/**
 * Downloads a whole file for previewing. A download that receives no bytes for
 * `stallMs` fails, so a dead connection reaches a retryable state while a slow
 * large file keeps loading. A file over `maxBytes` fails with a `RangeError`.
 */
export async function downloadFileBytes(
  url: string,
  signal: AbortSignal,
  {
    maxBytes = Infinity,
    stallMs = STALL_TIMEOUT_MS,
  }: { readonly maxBytes?: number; readonly stallMs?: number } = {},
): Promise<ArrayBuffer> {
  const stalled = new AbortController();
  const combined = AbortSignal.any([signal, stalled.signal]);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const progress = () => {
    clearTimeout(timer);
    timer = setTimeout(
      () => stalled.abort(new DOMException("File download stalled", "TimeoutError")),
      stallMs,
    );
  };
  const assertSize = (size: number) => {
    if (size > maxBytes) throw new RangeError("File exceeds preview size budget");
  };
  progress();
  try {
    const response = await downloadFileContent(url, { signal: combined });
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      throw new Error(`HTTP ${response.status}`);
    }
    try {
      assertSize(Number(response.headers.get("content-length") ?? 0));
    } catch (error) {
      await response.body?.cancel().catch(() => undefined);
      throw error;
    }
    if (!response.body) {
      const buffer = await response.arrayBuffer();
      assertSize(buffer.byteLength);
      return buffer;
    }
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
      while (true) {
        combined.throwIfAborted();
        const { done, value } = await reader.read();
        if (done) break;
        progress();
        total += value.byteLength;
        assertSize(total);
        chunks.push(value);
      }
    } catch (error) {
      await reader.cancel().catch(() => undefined);
      throw error;
    } finally {
      reader.releaseLock();
    }
    const single = chunks.length === 1 ? chunks[0]! : null;
    if (
      single &&
      single.buffer instanceof ArrayBuffer &&
      single.byteLength === single.buffer.byteLength
    ) {
      return single.buffer;
    }
    const merged = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return merged.buffer;
  } finally {
    clearTimeout(timer);
  }
}
