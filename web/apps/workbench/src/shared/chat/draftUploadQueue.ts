export type AccountFileUploader = (file: File, signal: AbortSignal) => Promise<string>;

export const MAX_CONCURRENT_DRAFT_UPLOADS = 4;

const boundedUploaders = new WeakSet<AccountFileUploader>();
const sharedClientUploaders = new WeakMap<object, AccountFileUploader>();

export function isBoundedFileUploader(uploadFile: AccountFileUploader): boolean {
  return boundedUploaders.has(uploadFile);
}

/**
 * Limits concurrent draft uploads so bulk attachment additions never flood
 * browser/storage connections or the server's per-account pending upload quota.
 * Callers aborted while queued are evicted immediately without starting a transfer.
 */
export function createBoundedFileUploader(
  uploadFile: AccountFileUploader,
  maxConcurrent = MAX_CONCURRENT_DRAFT_UPLOADS,
): AccountFileUploader {
  if (boundedUploaders.has(uploadFile)) return uploadFile;
  const limit = Math.max(1, Math.floor(maxConcurrent));
  let active = 0;
  const queue: Array<() => void> = [];

  const release = () => {
    active = Math.max(0, active - 1);
    while (active < limit && queue.length > 0) {
      queue.shift()!();
    }
  };

  const run = (file: File, signal: AbortSignal): Promise<string> => {
    let promise: Promise<string>;
    try {
      signal.throwIfAborted();
      promise = Promise.resolve(uploadFile(file, signal));
    } catch (error) {
      release();
      return Promise.reject(error);
    }
    return promise.finally(release);
  };

  const bounded: AccountFileUploader = (file, signal) => {
    if (signal.aborted) {
      return Promise.reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
    }
    if (active < limit) {
      active += 1;
      return run(file, signal);
    }
    return new Promise<string>((resolve, reject) => {
      let settled = false;
      const onAbort = () => {
        if (settled) return;
        settled = true;
        const index = queue.indexOf(grant);
        if (index >= 0) queue.splice(index, 1);
        reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
      };
      const grant = () => {
        if (settled) return;
        settled = true;
        signal.removeEventListener("abort", onAbort);
        active += 1;
        run(file, signal).then(resolve, reject);
      };
      signal.addEventListener("abort", onAbort, { once: true });
      queue.push(grant);
    });
  };
  boundedUploaders.add(bounded);
  return bounded;
}

/** Shares one bounded upload scheduler across all draft and thread surfaces using the same SDK upload client. */
export function sharedDraftFileUploader(
  uploadClient: { readonly file: (data: Blob, signal: AbortSignal) => Promise<string> } | undefined,
): AccountFileUploader {
  if (!uploadClient) {
    return () => Promise.reject(new Error("Upload client unavailable"));
  }
  let uploader = sharedClientUploaders.get(uploadClient);
  if (!uploader) {
    uploader = createBoundedFileUploader((file, signal) => uploadClient.file(file, signal));
    sharedClientUploaders.set(uploadClient, uploader);
  }
  return uploader;
}
