import { Suspense, useCallback, useEffect, useState } from "react";
import { useService } from "@dokod/infra/di";
import { useSnapshot } from "valtio";
import { toast } from "@dokod/ui-system/components/sonner";
import { ensureI18nNamespaces } from "../../../i18n";
import { preloadableLazy } from "../../../shared/preloadableLazy";
import { OverlayErrorBoundary } from "../../../shared/SurfaceErrorBoundary";
import { IDriveItemViewer, type DriveItem } from "../contract";

const driveItemViewerDialog = preloadableLazy(async () => {
  const [{ DriveItemViewerDialog }] = await Promise.all([
    import("./DriveItemViewerDialog"),
    ensureI18nNamespaces(["drive"]),
  ]);
  return { default: DriveItemViewerDialog };
}, "driveItemViewer");

const LazyDriveItemViewerDialog = driveItemViewerDialog.Component;

/** Preloads the Drive lightbox dialog chunk (and optionally its document viewer chunk). */
export function preloadDriveItemViewerDialog(options?: {
  readonly includeDocumentViewer?: boolean;
}): void {
  void driveItemViewerDialog.preload().catch(() => undefined);
  if (options?.includeDocumentViewer) {
    void import("./DriveItemViewerDialog")
      .then((mod) => mod.preloadDriveDocumentViewer())
      .catch(() => undefined);
  }
}

/** Loads the file viewer dialog chunk only once a Drive item is actually opened. */
export function DriveItemViewerDialogGate({
  onAskAssistant,
  onAddAnnotatedImage,
  onOpenFolder,
}: {
  onAskAssistant?(item: DriveItem): void;
  onAddAnnotatedImage?(file: File): boolean | Promise<boolean>;
  onOpenFolder?(folderId: string, trashed: boolean): void;
}) {
  const viewer = useService(IDriveItemViewer);
  const state = useSnapshot(viewer.store);
  const [hasOpened, setHasOpened] = useState(state.open);
  if (state.open && !hasOpened) {
    setHasOpened(true);
  }

  useEffect(() => {
    if (!state.notice) return;
    const pending = viewer.takeNotice();
    if (pending) toast[pending.kind](pending.message);
  }, [state.notice, viewer]);

  const handleDismiss = useCallback(() => {
    viewer.close();
  }, [viewer]);

  if (!hasOpened && !state.open) return null;
  const resetKey = state.itemId || state.attachment?.url || state.imageUrl?.key || "";
  return (
    <OverlayErrorBoundary open={state.open} resetKey={resetKey} onDismiss={handleDismiss}>
      <Suspense fallback={null}>
        <LazyDriveItemViewerDialog
          onAskAssistant={onAskAssistant}
          onAddAnnotatedImage={onAddAnnotatedImage}
          onOpenFolder={onOpenFolder}
        />
      </Suspense>
    </OverlayErrorBoundary>
  );
}
