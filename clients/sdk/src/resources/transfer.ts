import { DokodClientError } from "../transport/errors.js";
import { createUploadHasher } from "./hash.js";
import type { UploadGrant } from "./uploads.js";

const DOWNLOAD_RETRY_DELAY_MS = 250;
const TRANSIENT_DOWNLOAD_STATUSES = new Set([502, 503, 504]);
const MAX_UPLOAD_GRANT_BATCH = 32;
const MAX_CONCURRENT_UPLOAD_PART_PUTS = 4;

function waitForRetryDelay(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) {
    signal?.throwIfAborted();
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason ?? new DOMException("Aborted", "AbortError"));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/** Read the bytes at a granted URL without attaching account credentials. */
export async function downloadFileContent(
  url: string | URL,
  options: {
    signal?: AbortSignal;
    redirect?: RequestRedirect;
    fetch?: typeof fetch;
    retry?: boolean;
    retryDelayMs?: number;
  } = {},
): Promise<Response> {
  const fetcher = options.fetch ?? globalThis.fetch;
  const maxAttempts = options.retry === false ? 1 : 2;
  const retryDelayMs = options.retryDelayMs ?? DOWNLOAD_RETRY_DELAY_MS;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    options.signal?.throwIfAborted();
    let response: Response;
    try {
      response = await fetcher(url, {
        signal: options.signal,
        redirect: options.redirect === "error" ? "manual" : options.redirect,
        credentials: "omit",
        referrerPolicy: "no-referrer",
      });
    } catch {
      options.signal?.throwIfAborted();
      if (attempt < maxAttempts) {
        await waitForRetryDelay(retryDelayMs, options.signal);
        continue;
      }
      throw new DokodClientError("Download connection interrupted", 0, "NETWORK_UNCONFIRMED");
    }
    if (
      options.redirect === "error" &&
      (response.type === "opaqueredirect" || (response.status >= 300 && response.status < 400))
    ) {
      await response.body?.cancel().catch(() => {});
      throw new DokodClientError("Download redirect refused", response.status, "INVALID_RESPONSE");
    }
    if (attempt < maxAttempts && TRANSIENT_DOWNLOAD_STATUSES.has(response.status)) {
      await response.body?.cancel().catch(() => {});
      await waitForRetryDelay(retryDelayMs, options.signal);
      continue;
    }
    return response;
  }
  throw new DokodClientError("Download connection interrupted", 0, "NETWORK_UNCONFIRMED");
}

type PartGrant = Pick<UploadGrant, "method" | "url" | "headers">;

export async function uploadSignedPart(
  grant: PartGrant | undefined,
  blob: Blob,
  signal: AbortSignal,
  options: { onProgress?: (bytes: number) => void; fetch?: typeof fetch } = {},
): Promise<void> {
  signal.throwIfAborted();
  const url = grant && URL.parse(grant.url);
  if (!grant || grant.method !== "PUT" || !url || !["https:", "http:"].includes(url.protocol))
    throw new DokodClientError("Invalid upload grant", 200, "INVALID_RESPONSE");

  const failed = (status: number) => new DokodClientError("Transfer failed", status, "UPLOAD_TRANSFER_FAILED");
  const onProgress = options.onProgress;
  if (onProgress && typeof XMLHttpRequest !== "undefined") {
    // Browsers expose upload progress through XHR.
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      const abort = () => xhr.abort();
      xhr.open("PUT", url.href);
      xhr.withCredentials = false;
      for (const [key, value] of Object.entries(grant.headers))
        xhr.setRequestHeader(key, value);
      xhr.upload.onprogress = event => onProgress(event.loaded);
      xhr.onload = () => xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(failed(xhr.status));
      xhr.onerror = () => reject(failed(xhr.status));
      xhr.onabort = () => reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
      xhr.onloadend = () => signal.removeEventListener("abort", abort);
      signal.addEventListener("abort", abort, { once: true });
      try {
        xhr.send(blob);
      } catch (error) {
        signal.removeEventListener("abort", abort);
        reject(error);
      }
    });
  }
  const fetcher = options.fetch ?? globalThis.fetch;
  const response = await fetcher(url.href, {
    method: "PUT", headers: grant.headers, body: blob, credentials: "omit", redirect: "error", signal,
  }).catch(() => {
    signal.throwIfAborted();
    throw new DokodClientError("Upload connection interrupted", 0, "NETWORK_UNCONFIRMED", true);
  });
  if (!response.ok) throw failed(response.status);
  onProgress?.(blob.size);
}

export interface TransferUploadPartsOptions {
  file: Blob;
  mode: string;
  partSize?: number;
  partCount?: number;
  grant?: UploadGrant | null;
  getExistingParts?: (signal: AbortSignal) => Promise<readonly number[]>;
  getGrants: (parts: { partNumber: number; sha256: string }[], signal: AbortSignal) => Promise<readonly UploadGrant[]>;
  putPart?: (grant: UploadGrant, blob: Blob, signal: AbortSignal, onProgress: (loaded: number) => void) => Promise<void>;
  createHasher?: typeof createUploadHasher;
  signal: AbortSignal;
  onProgress?: (percent: number) => void;
}

/** Transfer a single or multipart upload (ordered hashing, <=32 batched grants, 4 concurrent PUTs). */
export async function transferUploadParts(options: TransferUploadPartsOptions): Promise<string> {
  const { file, mode, signal, onProgress } = options;
  signal.throwIfAborted();
  let maxProgress = 0;
  const reportProgress = (percent: number) => {
    if (!onProgress || signal.aborted) return;
    const next = Math.min(100, percent);
    if (next > maxProgress) {
      maxProgress = next;
      onProgress(next);
    }
  };
  const put =
    options.putPart ??
    ((grant: UploadGrant, blob: Blob, partSignal: AbortSignal, onLoaded: (loaded: number) => void) =>
      uploadSignedPart(grant, blob, partSignal, { onProgress: onProgress ? onLoaded : undefined }));

  if (mode === "single") {
    if (options.partCount !== undefined && options.partCount !== 1)
      throw new DokodClientError("Invalid upload transfer plan", 200, "INVALID_RESPONSE");
    const grant = options.grant ?? (await options.getGrants([], signal))[0];
    if (!grant) throw new DokodClientError("Invalid upload grant", 200, "INVALID_RESPONSE");
    await put(grant, file, signal, (loaded) => reportProgress(file.size ? (loaded / file.size) * 100 : 100));
    reportProgress(100);
    return "";
  }

  const partSize = options.partSize ?? 0;
  const partCount = options.partCount ?? 0;
  if (
    mode !== "multipart" ||
    !Number.isSafeInteger(partSize) || partSize <= 0 ||
    !Number.isSafeInteger(partCount) || partCount <= 0 ||
    Math.max(1, Math.ceil(file.size / partSize)) !== partCount
  ) {
    throw new DokodClientError("Invalid upload transfer plan", 200, "INVALID_RESPONSE");
  }

  const existing = options.getExistingParts ? new Set(await options.getExistingParts(signal)) : undefined;
  const whole = await (options.createHasher ?? createUploadHasher)();
  let completedBytes = 0;
  let inFlightBytes = 0;
  const reportBytes = () => reportProgress(file.size ? ((completedBytes + inFlightBytes) / file.size) * 100 : 100);

  for (let part = 1; part <= partCount; ) {
    const pending: { partNumber: number; sha256: string; chunk: Blob }[] = [];
    while (part <= partCount && pending.length < MAX_UPLOAD_GRANT_BATCH) {
      const offset = (part - 1) * partSize;
      const chunk = file.slice(offset, offset + partSize);
      // Hash every part in ascending file order, including resumed parts, for whole.digest().
      const sha256 = await whole.hashPart(chunk, signal);
      signal.throwIfAborted();
      if (existing?.has(part)) {
        completedBytes += chunk.size;
        reportBytes();
      } else {
        pending.push({ partNumber: part, sha256, chunk });
      }
      part++;
    }
    if (pending.length === 0) continue;

    const grants = await options.getGrants(pending.map(({ partNumber, sha256 }) => ({ partNumber, sha256 })), signal);
    signal.throwIfAborted();
    const grantByPart = new Map(grants.map((grant) => [grant.partNumber, grant]));
    const tasks = pending.map(({ chunk, partNumber }) => {
      const grant = grantByPart.get(partNumber);
      if (!grant) throw new DokodClientError("Invalid upload grant", 200, "INVALID_RESPONSE");
      return { chunk, grant };
    });

    const batchAbort = new AbortController();
    const batchSignal = AbortSignal.any([signal, batchAbort.signal]);
    let nextIndex = 0;
    const worker = async () => {
      while (!batchSignal.aborted) {
        const task = tasks[nextIndex++];
        if (!task) return;
        let loadedBytes = 0;
        try {
          await put(task.grant, task.chunk, batchSignal, (loaded) => {
            if (batchSignal.aborted) return;
            const clamped = Math.min(task.chunk.size, loaded);
            inFlightBytes += clamped - loadedBytes;
            loadedBytes = clamped;
            reportBytes();
          });
          inFlightBytes -= loadedBytes;
          completedBytes += task.chunk.size;
          if (!batchSignal.aborted) reportBytes();
        } catch (error) {
          if (!batchSignal.aborted) batchAbort.abort(error);
          return;
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(MAX_CONCURRENT_UPLOAD_PART_PUTS, tasks.length) }, worker));
    signal.throwIfAborted();
    if (batchAbort.signal.aborted) throw batchAbort.signal.reason;
  }
  return whole.digest();
}
