import { fileViewerAssets } from "../../shared/fileViewerAssets";
import { downloadFileFromUrl } from "../../shared/fileDownload";
import { createDrivePreviewPort } from "./infrastructure/web/preview-http";
import { ServiceOwnership, type ServiceRegistry } from "@dokod/infra/di";
import {
  IDriveItemSummaryCatalog,
  IDriveItemViewer,
  IDrivePreviewSourceCache,
  IDriveSaves,
  IDriveUploads,
} from "./contract";
import { DriveItemSummaryCatalogService } from "./application/drive-item-summary-catalog";
import { DriveItemViewerService } from "./application/drive-item-viewer";
import { DrivePreviewSourceCache } from "./application/drive-preview-source-cache";
import { DriveSaveService } from "./application/drive-save-service";
import { DriveUploadService } from "./application/drive-upload-service";
import type { DriveClient, UploadClient } from "@dokod/sdk";
import { createUploadApi } from "./infrastructure/web/upload-http";
import { createTransfer } from "./infrastructure/web/transfer";
let fileViewerSupportsPromise: Promise<(name: string, mime: string) => boolean> | null = null;
function loadFileViewerSupports(): Promise<(name: string, mime: string) => boolean> {
  if (!fileViewerSupportsPromise) {
    fileViewerSupportsPromise = import("@dokod/file-viewer/presets")
      .then(({ createDefaultFileViewerCatalog }) =>
        createDefaultFileViewerCatalog(fileViewerAssets).supports,
      )
      .catch((error) => {
        fileViewerSupportsPromise = null;
        throw error;
      });
  }
  return fileViewerSupportsPromise;
}
function createPreviewCatalogPort(drive: DriveClient) {
  return createDrivePreviewPort(
    drive,
    async (name, mime) => (await loadFileViewerSupports())(name, mime),
  );
}
export function registerDriveViewer(registry: ServiceRegistry, drive: DriveClient, uploads: UploadClient): void {
  const api = drive;
  const summaryCatalog = new DriveItemSummaryCatalogService(api);
  const uploader = new DriveUploadService(createUploadApi(uploads), drive, createTransfer());
  registry.registerInstance(IDriveUploads, uploader, { ownership: ServiceOwnership.Owned });
  registry.registerInstance(IDriveSaves, new DriveSaveService(api, uploader, summaryCatalog), {
    ownership: ServiceOwnership.Owned,
  });
  const previewSourceCache = new DrivePreviewSourceCache();
  registry.registerInstance(IDriveItemSummaryCatalog, summaryCatalog, {
    ownership: ServiceOwnership.Owned,
  });
  registry.registerInstance(IDrivePreviewSourceCache, previewSourceCache, {
    ownership: ServiceOwnership.Owned,
  });
  registry.registerInstance(
    IDriveItemViewer,
    new DriveItemViewerService(
      api,
      createPreviewCatalogPort(drive),
      { download: downloadFileFromUrl },
      summaryCatalog,
      previewSourceCache,
    ),
    { ownership: ServiceOwnership.Owned },
  );
}
