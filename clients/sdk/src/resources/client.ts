import { transferUploadParts, uploadSignedPart } from "./transfer.js";
import { hashUploadFile } from "./hash.js";
import { DokodRequestError, DokodClientError } from "../transport/errors.js";
import type { DokodTransport } from "../transport/client.js";
import type { UploadRecords } from "./uploads.js";

/** The server returned a terminal upload, not a lost verification reply. */
export class UploadVerificationError extends DokodRequestError {
  constructor(readonly failureCode: string) {
    super(`Upload verification failed: ${failureCode}`, 200);
  }
}

/** One account-owned immutable object; business APIs create their own references. */
export async function uploadResource(
  transport: DokodTransport<"upload">,
  uploads: UploadRecords,
  file: Blob,
  signal: AbortSignal,
  progress?: (value: number) => void,
  consumer = "files",
  context?: Readonly<Record<string, string>>,
  onCreated?: (id: string) => void,
): Promise<string> {
  let upload = await uploads.create({
    consumer,
    sizeBytes: String(file.size),
    contentType: file.type || "application/octet-stream",
    ...(context ? { context } : {}),
    ...(file.size <= 16 << 20 ? { sha256: await hashUploadFile(file, signal) } : {}),
  }, signal);
  onCreated?.(upload.id);
  if (upload.status === "completed") {
    signal.throwIfAborted();
    if (!upload.resource?.id)
      throw new DokodClientError("Upload finished without a Resource", 200, "INVALID_RESPONSE", true);
    progress?.(100);
    return upload.resource.id;
  }
  let sha256: string;
  try {
    signal.throwIfAborted();
    sha256 = await transferUploadParts({
      file,
      mode: upload.transfer.mode,
      partSize: Number(upload.transfer.partSizeBytes),
      partCount: upload.transfer.partCount,
      grant: upload.grant,
      getGrants: (parts, s) => uploads.grants(upload.id, parts, s),
      putPart: transport.transfer
        ? (grant, blob, s, loaded) =>
            uploadSignedPart(grant, blob, s, { onProgress: progress ? loaded : undefined, fetch: transport.transfer })
        : undefined,
      signal,
      onProgress: progress,
    });
    signal.throwIfAborted();
  } catch (error) {
    // Release the server-side pending upload slot before settling so bounded
    // callers do not start the next upload while this canceled record still holds quota.
    if (signal.aborted) {
      await uploads.abort(upload.id, AbortSignal.timeout(3_000)).catch(() => undefined);
    }
    throw error;
  }
  upload = await uploads.complete(upload.id, sha256 || undefined, signal);
  // A completing upload whose request lease (5 minutes) lapsed is taken over
  // by the next read, so a little longer than one lease covers it.
  const deadline = Date.now() + 6 * 60_000;
  while (["pending", "completing"].includes(upload.status)) {
    if (Date.now() >= deadline)
      throw new DokodClientError(
        "Upload is still completing",
        200,
        "UPLOAD_COMPLETION_TIMEOUT",
        true,
      );
    await waitForCompletion(signal);
    upload = await uploads.get(upload.id, signal);
  }
  if (["failed", "expired", "canceled"].includes(upload.status))
    throw new UploadVerificationError(upload.failureCode ?? "");
  if (upload.status !== "completed" || !upload.resource?.id)
    throw new DokodClientError("Upload finished without a Resource", 200, "INVALID_RESPONSE", true);
  return upload.resource.id;
}

function waitForCompletion(signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const abort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", abort);
      resolve();
    }, 1500);
    signal.addEventListener("abort", abort, { once: true });
  });
}
