import { fileViewerAssets } from "../../shared/fileViewerAssets";
import { createDefaultFileViewerCatalog } from "@dokod/file-viewer/presets";
import { ServiceOwnership, type ServiceRegistry } from "@dokod/infra/di";
import type { DriveClient } from "@dokod/sdk";
import {
  IDriveService,
  type IDriveSaves,
  type IDriveItemSummaryCatalog,
  type IDrivePreviewSourceCache,
  type IDriveUploads as Uploads,
} from "./contract";
import { DriveService, type DriveNavigation } from "./application/drive-service";
import { createDrivePreviewPort } from "./infrastructure/web/preview-http";
import { driveOpensExternally, openDriveLinkExternally, reserveDriveLinkTab } from "./infrastructure/web/link-navigation";

export function registerDrivePage(
  registry: ServiceRegistry,
  input: {
    drive: DriveClient;
    invalidateRootPrewarm(): void;
    uploads: Uploads;
    saves: IDriveSaves;
    summaryCatalog?: Pick<IDriveItemSummaryCatalog, "onItemSaved">;
    previewSourceCache?: IDrivePreviewSourceCache;
    navigation: Omit<DriveNavigation, "reserveLinkTab" | "opensExternally" | "openExternal">;
  },
): void {
  const previewPort = createDrivePreviewPort(
    input.drive,
    createDefaultFileViewerCatalog(fileViewerAssets).supports,
  );
  const service = new DriveService(
    input.drive,
    input.uploads,
    {
      ...input.navigation,
      reserveLinkTab: reserveDriveLinkTab,
      opensExternally: driveOpensExternally,
      openExternal: openDriveLinkExternally,
    },
    previewPort,
    input.summaryCatalog,
    input.previewSourceCache,
    input.invalidateRootPrewarm,
    input.saves,
  );
  registry.registerInstance(IDriveService, service, {
    ownership: ServiceOwnership.Owned,
  });
}
