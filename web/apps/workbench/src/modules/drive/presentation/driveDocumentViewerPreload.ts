import { preloadableLazy } from "../../../shared/preloadableLazy";
import { boostSurfaceStaticAssets } from "../../../shared/surfaceAssetPrefetch";

export const driveDocumentViewer = preloadableLazy(() =>
  import("./DriveDocumentViewer").then((mod) => ({
    default: mod.DriveDocumentViewer,
  })),
  "officeEngine",
);

export function preloadDriveDocumentViewer(): void {
  void boostSurfaceStaticAssets("drivePreview").catch(() => undefined);
  void driveDocumentViewer.preload().catch(() => undefined);
}
