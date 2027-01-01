import type { DokodTransport } from "../transport/client.js";
import { uploadResource } from "./client.js";
import { createUploadRecords } from "./uploads.js";

export function createUploadClient(transport: DokodTransport<"upload">) {
  const uploads = createUploadRecords(transport);
  return {
    ...uploads,
    file: (
      data: Blob,
      signal: AbortSignal,
      progress?: (percent: number) => void,
      consumer?: "files" | "automations" | "skill-packages",
      /** Consumer-owned admission fields the consumer checks before admitting the upload. */
      context?: Readonly<Record<string, string>>,
      /** Retain this upload ID to query its status if completion cannot be confirmed. */
      onCreated?: (id: string) => void,
    ) => uploadResource(transport, uploads, data, signal, progress, consumer, context, onCreated),
  };
}
export type UploadClient = ReturnType<typeof createUploadClient>;
