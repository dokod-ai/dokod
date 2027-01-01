import { limits, type Resource } from "../contract.ts";
import { abortable, BridgeError, checkDeadline, isCaptureInterrupted, logResourceFailure } from "./core.ts";

export function resourceURL(value: string, origin: string): string {
  let url: URL;
  try { url = new URL(value, origin); } catch { throw new BridgeError("INVALID_REQUEST"); }
  if (url.protocol === "blob:" && url.origin === origin) return url.href;
  if (url.protocol !== "https:" || url.origin !== origin || url.username || url.password || url.hash || url.pathname.startsWith("/__cloud_annotations/")) throw new BridgeError("INVALID_REQUEST");
  return url.href;
}
function mimeAllowed(kind: Resource["kind"], mime: string): boolean {
  return kind === "image" ? /^image\/(?:png|jpeg|gif|webp|avif|svg\+xml)$/u.test(mime) : /^(?:font\/(?:woff2?|ttf|otf)|application\/(?:font-woff|vnd\.ms-opentype|x-font-ttf|x-font-opentype|octet-stream))$/u.test(mime);
}
export function bytesToData(bytes: Uint8Array, mime: string): string {
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 8192) binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
  return "data:" + mime + ";base64," + btoa(binary);
}
export async function loadResources(resources: readonly Resource[], origin: string, deadlineAt: number, signal: AbortSignal, fetcher: typeof fetch = fetch): Promise<Map<string, string>> {
  checkDeadline(deadlineAt, signal);
  if (!Array.isArray(resources)) throw new BridgeError("INVALID_REQUEST");
  if (resources.length > limits.nodes) throw new BridgeError("CAPTURE_TOO_LARGE");
  const result = new Map<string, string>();
  const ids = new Set<string>();
  const admitted = resources.map((resource) => {
    if (!resource || typeof resource.id !== "string" || !/^r[1-9]\d*$/u.test(resource.id) || ids.has(resource.id) || !["image", "font"].includes(resource.kind) || typeof resource.url !== "string") throw new BridgeError("INVALID_REQUEST");
    const url = resourceURL(resource.url, origin);
    ids.add(resource.id);
    return { id: resource.id, kind: resource.kind, url };
  });
  if (!admitted.length) return result;
  const resourceDeadlineAt = Math.min(deadlineAt, Date.now() + limits.resourceMs);
  let cursor = 0;
  let totalBytes = 0;
  let stopReason: "deadline" | "budget" | undefined;
  let fatalError: unknown;
  const operation = new AbortController();
  const combined = AbortSignal.any([signal, operation.signal]);
  const stop = (reason: "deadline" | "budget") => { stopReason ??= reason; operation.abort(); };
  const stoppedFailure = () => stopReason === "budget" ? new BridgeError("CAPTURE_TOO_LARGE", "resource_total_bytes_exceeded") : new BridgeError("TIMEOUT", "resource_preparation_deadline");
  const timer = setTimeout(() => stop("deadline"), Math.max(1, resourceDeadlineAt - Date.now()));
  const worker = async () => {
    while (cursor < admitted.length) {
      if (signal.aborted) throw new BridgeError("CANCELLED");
      if (Date.now() >= deadlineAt) throw new BridgeError("TIMEOUT");
      if (Date.now() >= resourceDeadlineAt) stop("deadline");
      if (totalBytes >= limits.totalResourceBytes) stop("budget");
      if (operation.signal.aborted) return;
      const resource = admitted[cursor++];
      const controller = new AbortController();
      const requestSignal = AbortSignal.any([combined, controller.signal]);
      let response: Response | undefined;
      let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
      let reading = false;
      try {
        const fetched = fetcher(resource.url, { method: "GET", credentials: "same-origin", redirect: "error", cache: "no-store", signal: requestSignal }).then((value) => {
          if (!requestSignal.aborted) return value;
          // A late response from a non-cooperative adapter still releases its body.
          void value.body?.cancel().catch(() => {});
          throw new BridgeError("CANCELLED");
        });
        response = await abortable(fetched, requestSignal, resourceDeadlineAt);
        checkDeadline(resourceDeadlineAt, requestSignal);
        if (!response.ok || !response.body || response.redirected || response.type === "opaque" || response.type === "opaqueredirect") throw new BridgeError("RESOURCE_FAILED", "resource_response_rejected");
        const mime = (response.headers.get("content-type") ?? "").split(";", 1)[0].trim().toLowerCase();
        if (!mimeAllowed(resource.kind, mime)) throw new BridgeError("RESOURCE_FAILED", "resource_mime_rejected");
        const length = Number(response.headers.get("content-length"));
        if (length > limits.resourceBytes) throw new BridgeError("CAPTURE_TOO_LARGE", "resource_size_exceeded");
        if (length > limits.totalResourceBytes - totalBytes) { stop("budget"); throw stoppedFailure(); }
        reader = response.body.getReader();
        reading = true;
        const chunks: Uint8Array[] = [];
        let size = 0;
        while (true) {
          checkDeadline(resourceDeadlineAt, requestSignal);
          const next = await abortable(reader.read(), requestSignal, resourceDeadlineAt);
          checkDeadline(resourceDeadlineAt, requestSignal);
          if (next.done) break;
          if (next.value.byteLength > limits.totalResourceBytes - totalBytes) { totalBytes = limits.totalResourceBytes; stop("budget"); throw stoppedFailure(); }
          totalBytes += next.value.byteLength;
          size += next.value.byteLength;
          if (size > limits.resourceBytes) throw new BridgeError("CAPTURE_TOO_LARGE", "resource_size_exceeded");
          chunks.push(next.value);
        }
        if (!size) throw new BridgeError("RESOURCE_FAILED", "resource_empty");
        const bytes = new Uint8Array(size);
        let offset = 0;
        for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
        result.set(resource.id, bytesToData(bytes, mime));
      } catch (error) {
        if (fatalError) throw fatalError;
        if (isCaptureInterrupted(error, deadlineAt, signal)) {
          fatalError = signal.aborted ? new BridgeError("CANCELLED") : Date.now() >= deadlineAt ? new BridgeError("TIMEOUT") : error;
          operation.abort();
          throw fatalError;
        }
        if (!stopReason && Date.now() >= resourceDeadlineAt) stop("deadline");
        const failure = stopReason ? stoppedFailure() : error instanceof BridgeError ? error : new BridgeError("RESOURCE_FAILED", reading ? "resource_read_failed" : "resource_fetch_failed");
        logResourceFailure("renderer", resource.kind, failure, { resourceId: resource.id });
      } finally {
        controller.abort();
        if (reader) { await abortable(reader.cancel().catch(() => {}), combined, resourceDeadlineAt).catch(() => {}); reader.releaseLock(); }
        else if (response?.body) await abortable(response.body.cancel().catch(() => {}), combined, resourceDeadlineAt).catch(() => {});
      }
    }
  };
  const workers = Array.from({ length: Math.min(limits.resourceConcurrency, admitted.length) }, worker);
  try {
    await Promise.all(workers);
    checkDeadline(deadlineAt, signal);
    for (; cursor < admitted.length; cursor++) {
      const resource = admitted[cursor];
      logResourceFailure("renderer", resource.kind, stoppedFailure(), { resourceId: resource.id });
    }
    return result;
  } catch (error) {
    operation.abort();
    await Promise.allSettled(workers);
    throw error;
  } finally { clearTimeout(timer); operation.abort(); }
}
