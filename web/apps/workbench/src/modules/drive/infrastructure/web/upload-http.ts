import { type UploadClient, type ResourceUpload, type UploadGrant } from "@dokod/sdk";
import type { UploadApi, UploadRecord } from "../../ports/upload";
import { DriveViewError } from "../../domain/models";

function grant(d: UploadGrant): UploadGrant {
  const headers = d.headers ?? {};
  const url = new URL(d.url);
  if (
    url.protocol !== "https:" &&
    !(
      url.protocol === "http:" &&
      ["localhost", "127.0.0.1"].includes(url.hostname)
    )
  )
    throw new DriveViewError("INVALID_RESPONSE");
  if (d.method !== "PUT")
    throw new DriveViewError("INVALID_RESPONSE");
  return {
    partNumber: Number(d.partNumber ?? 0),
    method: "PUT",
    url: url.href,
    headers: Object.fromEntries(
      Object.entries(headers).map(([k, v]) => [k, String(v)]),
    ),
  };
}
function upload(d: ResourceUpload): UploadRecord {
  const transfer = d.transfer;
  return {
    id: d.id,
    status: d.status,
    failureCode: d.failureCode ?? "",
    mode: transfer?.mode ?? "",
    partSize: Number(transfer?.partSizeBytes ?? 0),
    partCount: Number(transfer?.partCount ?? 0),
    grant: d.grant ? grant(d.grant) : null,
    resourceId: d.resource?.id ?? "",
  };
}
export function createUploadApi(uploads: UploadClient): UploadApi {
  return {
    create: async (size, contentType, sha256, signal) => upload(await uploads.create({
      consumer: "drive", sizeBytes: String(size), contentType, ...(sha256 ? { sha256 } : {}),
    }, signal)),
    get: async (id, signal) => upload(await uploads.get(id, signal)),
    grants: async (id, parts, signal) => (await uploads.grants(id, parts, signal)).map(grant),
    parts: (id, signal) => uploads.parts(id, signal),
    complete: async (id, sha256, signal) => upload(await uploads.complete(id, sha256, signal)),
    async abort(id, signal) { await uploads.abort(id, signal); },
  };
}
