import { uploadSignedPart } from "@dokod/sdk/transfers";
import { createUploadHasher, hashUploadFile } from "../../../../shared/uploadHash";
import type { TransferPort } from "../../ports/upload";
export function createTransfer(): TransferPort {
  return {
    hash: hashUploadFile,
    createHasher: createUploadHasher,
    put(grant, blob, signal, progress) {
      return uploadSignedPart(grant, blob, signal, { onProgress: progress });
    },
    wait(ms, signal) {
      return new Promise((resolve, reject) => {
        signal.throwIfAborted();
        const stop = () => {
          clearTimeout(timer);
          reject(new DOMException("Aborted", "AbortError"));
        };
        const timer = setTimeout(() => {
          signal.removeEventListener("abort", stop);
          resolve();
        }, ms);
        signal.addEventListener("abort", stop, { once: true });
      });
    },
  };
}
