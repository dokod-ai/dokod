import type { DokodTransport } from "../transport/client.js";
import type { Schemas } from "../transport/http.generated.js";
import { DokodClientError } from "../transport/errors.js";
import { decodeMediaMetadata } from "./media-metadata.js";

export interface UploadGrant {
  partNumber: number;
  method: string;
  url: string;
  headers: Record<string, string>;
}
export interface ResourceUpload {
  consumer: string;
  sizeBytes: string;
  contentType: string;
  sha256: string;
  expiresAt: string;
  id: string;
  status: string;
  failureCode?: string;
  transfer: { mode: string; partSizeBytes: string; partCount: number };
  grant?: UploadGrant;
  resource?: {
    id: string;
    sizeBytes: string;
    contentType: string;
    sha256: string;
    width?: number;
    height?: number;
    durationMs?: number;
    documentTitle?: string;
  };
}

function decodeResourceUpload(raw: Schemas["dokod.v1.Upload"]): ResourceUpload {
  const { resource: rawResource, ...rest } = raw;
  const base = rest as Omit<ResourceUpload, "resource">;
  if (!rawResource) return base;
  const { width, height, durationMs, ...resRest } = rawResource;
  return {
    ...base,
    resource: {
      ...(resRest as Omit<NonNullable<ResourceUpload["resource"]>, "width" | "height" | "durationMs">),
      ...decodeMediaMetadata({ width, height, durationMs }),
    },
  };
}

export interface CreateUpload {
  consumer: string;
  sizeBytes: string;
  contentType: string;
  sha256?: string;
  context?: Readonly<Record<string, string>>;
}
export function createUploadRecords(transport: DokodTransport<"upload">) {
  const { api } = transport;
  return {
    create: async (input: CreateUpload, signal: AbortSignal) =>
      decodeResourceUpload(await api.createUpload(signal, { body: input })),
    get: async (id: string, signal: AbortSignal) =>
      decodeResourceUpload(await api.getUpload(signal, { path: { id } })),
    complete: async (id: string, sha256: string | undefined, signal: AbortSignal) =>
      decodeResourceUpload(
        await api.completeUpload(signal, { path: { id }, body: sha256 ? { sha256 } : {} }),
      ),
    abort: async (id: string, signal: AbortSignal) =>
      decodeResourceUpload(await api.abortUpload(signal, { path: { id }, body: {} })),
    async grants(id: string, parts: readonly { partNumber: number; sha256: string }[], signal: AbortSignal) {
      const reply = await api.grantUpload<{ grants: UploadGrant[] }>(signal, { path: { id }, body: { parts } });
      if (!Array.isArray(reply?.grants))
        throw new DokodClientError("Invalid upload grants", 200, "INVALID_RESPONSE");
      return reply.grants;
    },
    async parts(id: string, signal: AbortSignal) {
      const numbers: number[] = [];
      let cursor = "";
      do {
        const page = await api.listUploadParts<{ parts: { partNumber: number }[]; nextPageToken?: string }>(signal, {
          path: { id },
          query: { pageSize: 100, pageToken: cursor || undefined },
        });
        if (!Array.isArray(page?.parts))
          throw new DokodClientError("Invalid upload parts", 200, "INVALID_RESPONSE");
        numbers.push(...page.parts.map((part) => part.partNumber));
        cursor = page.nextPageToken ?? "";
      } while (cursor);
      return numbers;
    },
  };
}
export type UploadRecords = ReturnType<typeof createUploadRecords>;
