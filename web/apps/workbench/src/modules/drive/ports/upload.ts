import type { UploadGrant } from "@dokod/sdk";

export interface UploadRecord {
  id: string;
  status: string;
  failureCode?: string;
  mode: string;
  partSize: number;
  partCount: number;
  grant: UploadGrant | null;
  resourceId: string;
}
export interface UploadApi {
  create(
    size: number,
    contentType: string,
    sha256: string,
    signal: AbortSignal,
  ): Promise<UploadRecord>;
  get(id: string, signal: AbortSignal): Promise<UploadRecord>;
  grants(
    id: string,
    parts: { partNumber: number; sha256: string }[],
    signal: AbortSignal,
  ): Promise<UploadGrant[]>;
  parts(id: string, signal: AbortSignal): Promise<number[]>;
  complete(id: string, sha256: string, signal: AbortSignal): Promise<UploadRecord>;
  abort(id: string, signal: AbortSignal): Promise<void>;
}
export interface UploadHasher {
  hashPart(blob: Blob, signal: AbortSignal): Promise<string>;
  digest(): string;
}
export interface TransferPort {
  createHasher(): Promise<UploadHasher>;
  hash(blob: Blob, signal: AbortSignal): Promise<string>;
  put(
    grant: UploadGrant,
    blob: Blob,
    signal: AbortSignal,
    progress: (loaded: number) => void,
  ): Promise<void>;
  wait(ms: number, signal: AbortSignal): Promise<void>;
}
