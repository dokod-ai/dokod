import type { DokodTransport } from "../transport/client.js";
import { DokodClientError } from "../transport/errors.js";
import type { Schemas } from "../transport/http.generated.js";
import type { DriveClient, DriveItem, DrivePreviewSource } from "./models.js";
import { validateLinkURL } from "./links.js";
import { decodeImagePreview } from "../resources/image-preview.js";
import { decodeMediaMetadata } from "../resources/media-metadata.js";

function record<T extends object>(value: T): T {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new DokodClientError("Invalid response", 200, "INVALID_RESPONSE");
  return value;
}
function string(value: unknown): string {
  return typeof value === "string" ? value : "";
}
function decimal(value: unknown): string {
  if (typeof value === "string" && /^[0-9]+$/.test(value)) return value;
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) return String(value);
  throw new DokodClientError("Invalid integer", 200, "INVALID_RESPONSE");
}

function contentURL(value: string): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new DokodClientError("Invalid content URL", 200, "INVALID_RESPONSE");
  }
  if (url.protocol !== "https:" && !(url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname)))
    throw new DokodClientError("Invalid content URL", 200, "INVALID_RESPONSE");
  return url;
}

function decodePreview(raw: Schemas["dokod.v1.DrivePreview"]): DrivePreviewSource {
  const url = contentURL(string(raw.contentUrl));
  for (const key of ["itemId", "driveId", "revisionId", "contextVersion", "name", "path"] as const)
    if (!string(raw[key])) throw new DokodClientError("Incomplete preview source", 200, "INVALID_RESPONSE");
  if (raw.accessMode !== undefined && raw.accessMode !== "read" && raw.accessMode !== "download_only")
    throw new DokodClientError("Invalid preview access mode", 200, "INVALID_RESPONSE");
  const preview = decodeImagePreview(raw.preview);
  const media = decodeMediaMetadata(raw);
  return {
    itemId: string(raw.itemId),
    driveId: string(raw.driveId),
    parentId: string(raw.parentId),
    revisionId: string(raw.revisionId),
    version: decimal(raw.version),
    contextVersion: string(raw.contextVersion),
    name: string(raw.name),
    path: string(raw.path),
    contentType: string(raw.contentType),
    size: decimal(raw.sizeBytes),
    url: url.href,
    expiresAt: string(raw.expiresAt),
    accessMode: raw.accessMode === "download_only" ? "download_only" : "read",
    ...(preview ? { preview } : {}),
    ...media,
  };
}

function decodeItem(it: Schemas["dokod.v1.DriveItem"]): DriveItem {
  record(it);
  if (
    !string(it.id) ||
    !string(it.name) ||
    !["file", "folder"].includes(string(it.kind)) ||
    (it.state !== "active" && it.state !== "trashed")
  )
    throw new DokodClientError("Invalid drive item", 200, "INVALID_RESPONSE");
  const state: DriveItem["state"] = it.state;
  const common = {
    id: string(it.id),
    name: string(it.name),
    parentId: string(it.parentId),
    size: decimal(it.sizeBytes ?? "0"),
    version: decimal(it.version),
    contentType: string(it.contentType),
    previewable: it.previewable === true,
    state,
    trashedRootId: string(it.trashedRootId),
    modifiedAt: string(it.modifiedAt),
    createdAt: string(it.createdAt),
    path: string(it.path),
  };
  if (it.kind === "file" && it.contentSourceType === "resource")
    return { ...common, kind: "file", contentSourceType: "resource" };
  if (
    (it.kind === "folder" && it.contentSourceType === "") ||
    (it.kind === "file" && it.contentSourceType === "link")
  ) {
    if (common.size !== "0" || common.contentType !== "" || common.previewable)
      throw new DokodClientError("Invalid content attributes", 200, "INVALID_RESPONSE");
    const empty = { ...common, size: "0" as const, contentType: "" as const, previewable: false as const };
    return it.kind === "folder"
      ? { ...empty, kind: "folder", contentSourceType: "" }
      : { ...empty, kind: "file", contentSourceType: "link" };
  }
  throw new DokodClientError("Invalid content source type", 200, "INVALID_RESPONSE");
}
export function createDriveClient({ api }: DokodTransport<"drive">): DriveClient {
  const drive = { driveId: "me" };
  const itemPath = (id: string) => ({ ...drive, itemId: id });
  const page = (data: Schemas["dokod.v1.DriveItemPage"]) => {
    if (!Array.isArray(data.items)) throw new DokodClientError("Invalid page", 200, "INVALID_RESPONSE");
    return {
      items: data.items.map(decodeItem),
      nextCursor: string(data.nextCursor),
    };
  };
  return {
    preview: async (id, signal) =>
      decodePreview(await api.getDrivePreview(signal, { path: { itemId: id } })),
    previewResource: async (id, ref, signal) =>
      decodePreview(
        await api.resolveDrivePreviewResource(signal, {
          path: { itemId: id },
          query: {
            sourceRevisionId: ref.sourceRevisionId,
            sourceContextVersion: ref.sourceContextVersion,
            baseItemId: ref.baseItemId,
            baseRevisionId: ref.baseRevisionId,
            baseContextVersion: ref.baseContextVersion,
            reference: ref.reference,
          },
        }),
      ),
    async space(signal) {
      const d = await api.getMyDrive(signal);
      return {
        id: string(d.id),
        used: decimal(d.usedBytes ?? "0"),
        quota: decimal(d.quotaBytes ?? "0"),
      };
    },
    async item(id, signal) {
      return decodeItem(await api.getDriveItem(signal, { path: itemPath(id) }));
    },
    async children(id, cursor, signal, sort) {
      const query = { pageSize: 100, orderBy: sort?.order ?? "name", direction: sort?.direction ?? "asc", cursor: cursor || undefined };
      return page(await api.listDriveChildren(signal, { path: itemPath(id), query }));
    },
    async search(options, signal) {
      const query = {
        pageSize: options.pageSize ?? 40,
        query: options.query?.trim() || undefined,
        kind: options.kind,
        contentSourceType: options.contentSourceType,
        orderBy: options.sort?.order,
        direction: options.sort?.direction,
        cursor: options.cursor || undefined,
      };
      return page(await api.searchDriveItems(signal, { path: drive, query }));
    },
    async trash(cursor, signal) {
      return page(
        await api.listDriveTrash(signal, { path: drive, query: { pageSize: 100, cursor: cursor || undefined } }),
      );
    },
    async saveWorkspaceFile(computerId, path, signal) {
      return decodeItem(await api.saveDriveWorkspaceFile(signal, { path: { computerId }, body: { path } }));
    },
    async saveInboxAsset(itemId, assetId, signal) {
      return decodeItem(await api.saveDriveInboxAsset(signal, { path: { itemId, assetId }, body: {} }));
    },
    async saveAttachment(attachmentId, signal) {
      const raw = await api.saveDriveAttachment(signal, { path: { attachmentId }, body: {} });
      return { item: decodeItem(raw), renamed: raw.renamed === true };
    },
    async create(input, signal) {
      const body = {
        parentId: input.parentId, name: input.name, kind: input.kind,
        ...(input.kind === "file" ? input.contentSourceType === "link" ? { url: input.url } : { resourceId: input.resourceId } : {}),
      };
      return decodeItem(await api.createDriveItem(signal, { path: drive, body }));
    },
    async commitResource(id, resourceId, signal) {
      return decodeItem(
        await api.commitDriveRevision(signal, { path: itemPath(id), body: { resourceId } }),
      );
    },
    async commitLink(id, url, signal) {
      return decodeItem(await api.commitDriveRevision(signal, { path: itemPath(id), body: { url } }));
    },
    async mutate(id, action, input, signal) {
      const path = itemPath(id);
      switch (action) {
        case "delete":
          await api.deleteDriveItem(signal, { path });
          return null;
        case "rename":
          return decodeItem(await api.renameDriveItem(signal, { path, body: { name: input.name } }));
        case "move":
          return decodeItem(
            await api.moveDriveItem(signal, { path, body: { parentId: input.parentId } }),
          );
        case "copy":
          return decodeItem(
            await api.copyDriveItem(signal, { path, body: { name: input.name, parentId: input.parentId } }),
          );
        case "trash":
          return decodeItem(await api.trashDriveItem(signal, { path, body: {} }));
        case "restore":
          return decodeItem(await api.restoreDriveItem(signal, { path, body: {} }));
      }
    },
    async content(item, inline, signal) {
      const d = await api.getDriveContentURL(signal, { path: itemPath(item.id), query: { inline } });
      const raw = string(d.url);
      if (item.contentSourceType === "link") {
        try {
          validateLinkURL(raw);
        } catch {
          throw new DokodClientError("Invalid link URL", 200, "INVALID_RESPONSE");
        }
        if (d.expiresAt !== "") throw new DokodClientError("Invalid link expiry", 200, "INVALID_RESPONSE");
        return { url: raw, expiresAt: "" };
      }
      contentURL(raw);
      const preview = decodeImagePreview(d.preview);
      const media = decodeMediaMetadata(d);
      return {
        url: raw,
        expiresAt: string(d.expiresAt),
        ...(preview ? { preview } : {}),
        ...media,
      };
    },
  };
}
