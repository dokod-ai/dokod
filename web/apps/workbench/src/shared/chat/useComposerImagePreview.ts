import { useCallback, useEffect, useRef } from "react";
import { subscribe } from "valtio/vanilla";
import { useService } from "@dokod/infra/di";
import {
  IDriveItemViewer,
  type DriveViewerAttachmentResolver,
  type DriveViewerEntry,
} from "../../modules/drive/contract";
import { preloadDriveItemViewerDialog } from "../../modules/drive/presentation";
import type { PromptComposerAttachment } from "./promptTypes";
import {
  openLocalAttachmentPreview,
  preloadLocalAttachmentPreview,
} from "./userAttachmentPresentation";

const LIGHTBOX_CLOSE_RESTORE_DELAY_MS = 140;

export interface ComposerAttachmentPreviewOptions {
  /** Read-only lookup returning the local browser File for non-image preview. */
  readonly resolveLocalFile?: (id: string) => File | undefined;
  /** Optional server attachment resolver for draft attachments restored from the queue. */
  readonly attachmentResolver?: DriveViewerAttachmentResolver;
}

/**
 * Opens composer draft thumbnails and file attachments in the shared Drive
 * preview lightbox, preserving multi-image gallery navigation, full original
 * URLs, and focus restoration back to the composer draft upon close.
 */
export function useComposerImagePreview(
  attachments: readonly PromptComposerAttachment[],
  options?: ComposerAttachmentPreviewOptions,
) {
  const driveViewer = useService(IDriveItemViewer);
  const openedHereRef = useRef(false);
  const restoreFocusTargetRef = useRef<HTMLElement | null>(null);
  const restoreTimerRef = useRef<number | null>(null);
  const resolveLocalFile = options?.resolveLocalFile;
  const attachmentResolver = options?.attachmentResolver;

  useEffect(() => {
    const unsubscribe = subscribe(driveViewer.store, () => {
      if (!openedHereRef.current || driveViewer.store.open) return;
      openedHereRef.current = false;
      const target = restoreFocusTargetRef.current;
      restoreFocusTargetRef.current = null;
      if (!target || !target.isConnected) return;

      const restore = () => {
        if (!target.isConnected) return;
        const active = document.activeElement;
        if (
          !active ||
          active === document.body ||
          active === document.documentElement ||
          Boolean(active.closest('[data-slot="dialog-content"]'))
        ) {
          target.focus({ preventScroll: true });
        }
      };

      // Radix Dialog keeps DialogContent mounted briefly during its close fade-out
      // (125ms) before removing inert/aria-hidden from the background page.
      restore();
      if (restoreTimerRef.current !== null) {
        window.clearTimeout(restoreTimerRef.current);
      }
      restoreTimerRef.current = window.setTimeout(() => {
        restoreTimerRef.current = null;
        restore();
      }, LIGHTBOX_CLOSE_RESTORE_DELAY_MS);
    });

    return () => {
      unsubscribe();
      if (restoreTimerRef.current !== null) {
        window.clearTimeout(restoreTimerRef.current);
        restoreTimerRef.current = null;
      }
    };
  }, [driveViewer]);

  const canPreviewAttachment = useCallback(
    (attachmentId: string): boolean => {
      const item = attachments.find((entry) => entry.id === attachmentId);
      if (!item || item.error || item.status === "failed" || item.status === "error") {
        return false;
      }
      if (item.previewFallbackUrl || item.previewUrl || item.videoPreviewUrl) {
        return true;
      }
      if (item.reference?.attachmentId && attachmentResolver) {
        return true;
      }
      return Boolean(resolveLocalFile?.(item.id));
    },
    [attachmentResolver, attachments, resolveLocalFile],
  );

  const onPreloadAttachmentPreview = useCallback(
    (attachmentId?: string) => {
      const item = attachmentId
        ? attachments.find((entry) => entry.id === attachmentId)
        : undefined;
      if (item && !(item.previewUrl || item.previewFallbackUrl)) {
        preloadLocalAttachmentPreview(item.name, item.mimeType);
        return;
      }
      preloadDriveItemViewerDialog();
    },
    [attachments],
  );

  const captureFocusForRestore = () => {
    if (restoreTimerRef.current !== null) {
      window.clearTimeout(restoreTimerRef.current);
      restoreTimerRef.current = null;
    }
    const active = document.activeElement;
    restoreFocusTargetRef.current =
      active instanceof HTMLElement &&
      active !== document.body &&
      active !== document.documentElement
        ? active
        : null;
    openedHereRef.current = true;
  };

  const onPreviewAttachment = useCallback(
    (attachmentId: string) => {
      const target = attachments.find((entry) => entry.id === attachmentId);
      if (!target || target.error || target.status === "failed" || target.status === "error") {
        return;
      }
      if (target.previewFallbackUrl || target.previewUrl) {
        const entries: DriveViewerEntry[] = [];
        let targetIndex = -1;
        for (const item of attachments) {
          if (item.error || item.status === "failed" || item.status === "error") {
            continue;
          }
          const url = item.previewFallbackUrl || item.previewUrl;
          if (!url) continue;
          if (item.id === attachmentId) {
            targetIndex = entries.length;
          }
          entries.push({
            kind: "imageUrl",
            input: {
              url,
              name: item.name,
            },
          });
        }
        if (targetIndex < 0 || entries.length === 0) return;
        captureFocusForRestore();
        driveViewer.openGallery(entries, targetIndex);
        return;
      }
      if (target.reference?.attachmentId && attachmentResolver) {
        captureFocusForRestore();
        driveViewer.openAttachment({
          attachmentId: target.reference.attachmentId,
          name: target.name,
          mimeType: target.mimeType,
          canSaveToDrive: false,
          resolver: attachmentResolver,
        });
        return;
      }
      const localFile = resolveLocalFile?.(target.id);
      const localUrl = target.videoPreviewUrl;
      if (!localUrl && !localFile) return;
      captureFocusForRestore();
      openLocalAttachmentPreview(driveViewer, {
        id: target.id,
        name: target.name,
        url: localUrl,
        file: localFile,
        mimeType: target.mimeType,
        sizeBytes: target.sizeBytes,
      });
    },
    [attachmentResolver, attachments, driveViewer, resolveLocalFile],
  );

  return { canPreviewAttachment, onPreviewAttachment, onPreloadAttachmentPreview };
}
