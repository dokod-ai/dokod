import type { HtmlPreviewHostRequest } from "@dokod/file-viewer/react";
import { toast } from "@dokod/ui-system/components/sonner";
import { t } from "../i18n";
import { downloadBlob } from "./fileDownload";

const BLOCKED_NOTICE_ID = "html-host-request-blocked";

/**
 * Carries out what a standalone HTML page may not do inside its sandbox.
 * `noticeId` names the page's one pending question, however often it asks.
 */
export function handleHtmlHostRequest(
  request: HtmlPreviewHostRequest,
  {
    frame,
    noticeId,
    openLink,
  }: { frame: HTMLIFrameElement | null; noticeId: string; openLink(url: string): void },
): void {
  switch (request.kind) {
    case "open-link": {
      const open = () => openLink(request.url);
      if (request.confirm) {
        askFirst(noticeId, request.url, t("workspaces.preview.attachment.openInNewTab"), open);
      } else {
        open();
      }
      return;
    }
    case "download": {
      // The page chose the type; a plain byte stream can only be saved, never opened here.
      const save = () =>
        void downloadBlob(new Blob([request.blob], { type: "application/octet-stream" }), request.name);
      if (request.confirm) {
        askFirst(noticeId, request.name, t("workspaces.preview.attachment.downloadFile"), save);
      } else {
        save();
      }
      return;
    }
    case "escape":
      frame?.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true, cancelable: true }),
      );
      return;
    case "blocked":
      toast.info(t("workspaces.preview.attachment.htmlActionBlocked"), { id: BLOCKED_NOTICE_ID });
  }
}

/** Withdraws the page's pending question once the viewer has left that page. */
export function withdrawHtmlHostRequest(noticeId: string): void {
  toast.dismiss(noticeId);
}

function askFirst(noticeId: string, what: string, label: string, onClick: () => void): void {
  toast.info(t("workspaces.preview.attachment.htmlActionConfirm"), {
    id: noticeId,
    description: what.length > 120 ? `${what.slice(0, 120)}…` : what || undefined,
    duration: 15_000,
    action: { label, onClick },
  });
}
