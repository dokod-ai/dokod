import { isPreviewableVideoAttachment, peekVideoPoster } from "../../shared/chat/videoPosterCache";
import { workbenchSidebarScopeKey, type AgentWorkbenchService } from "../agent/contract";
import type { ICompanionSidebar } from "../companion-sidebar/contract";
import { isPreviewImageResource, type IDriveItemViewer } from "../drive/contract";
import type { IWebPreview } from "../web-preview/contract";
import { HomeOutputsService } from "./application/home-outputs-service";
import type { HomeOutputItem } from "./contract";
import type {
  HomeOutputsActionsPort,
  HomeOutputsApiPort,
  HomeOutputsThumbnailsPort,
} from "./ports/home-outputs";
import { requestLocateAssistantConversation } from "./presentation/locateAssistantConversationIntent";

/** The Workbench services the Outputs tab reads, previews and opens outputs with. */
export interface HomeOutputsHost {
  readonly api: HomeOutputsApiPort;
  readonly workbench: AgentWorkbenchService;
  readonly sidebar: ICompanionSidebar;
  readonly openDesktopBrowserPanel: (sidebar: ICompanionSidebar, scopeKey: string, url: string) => boolean;
  readonly driveViewer: IDriveItemViewer;
  readonly webPreview: IWebPreview;
}

const MAX_DIRECT_SCREENSHOT_PREVIEW_BYTES = 512 * 1024;
const extractImageThumb = (
  resolved: { readonly previewUrl?: string; readonly topPreviewUrl?: string } | null | undefined,
): string | null => resolved?.topPreviewUrl || resolved?.previewUrl || null;
const extractScreenshotThumb = (
  resolved: {
    readonly url?: string;
    readonly previewUrl?: string;
    readonly topPreviewUrl?: string;
    readonly mimeType?: string;
    readonly sizeBytes?: string;
  } | null | undefined,
): string | null => {
  if (!resolved) return null;
  const preview = resolved.topPreviewUrl || resolved.previewUrl;
  if (preview) return preview;
  const mime = resolved.mimeType?.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  const parsedSize = resolved.sizeBytes ? Number(resolved.sizeBytes) : NaN;
  if (
    resolved.url &&
    (mime === "image/webp" ||
      (mime.startsWith("image/") &&
        Number.isFinite(parsedSize) &&
        parsedSize > 0 &&
        parsedSize <= MAX_DIRECT_SCREENSHOT_PREVIEW_BYTES))
  ) {
    return resolved.url;
  }
  return null;
};

/** Downloaded with the Outputs panel; only type imports may reach this file from Home or the shell. */
export function createHomeOutputs({
  api,
  workbench,
  sidebar,
  openDesktopBrowserPanel,
  driveViewer,
  webPreview,
}: HomeOutputsHost): HomeOutputsService {
  const attachments = workbench.previewAttachments;
  const resolveScopeKey = (): string | null =>
    sidebar.store.scopeKey ||
    workbenchSidebarScopeKey({
      surface: workbench.store.surface,
      assistantThreadId: workbench.store.assistantThreadId,
    });
  const peekThumbnailUrl = (item: HomeOutputItem): string | null => {
    if (item.kind === "pull-request") return null;
    if (item.kind !== "image" && item.screenshotAttachmentId) {
      const shot = extractScreenshotThumb(
        attachments.peekContent(item.screenshotAttachmentId),
      );
      if (shot) return shot;
    }
    if (item.kind === "image" && item.attachmentId) {
      return extractImageThumb(attachments.peekContent(item.attachmentId));
    }
    if (
      item.kind === "drive" &&
      item.driveItemId &&
      isPreviewImageResource(item.title, item.mimeType)
    ) {
      return extractImageThumb(driveViewer.peekItemPreview?.(item.driveItemId));
    }
    if (isPreviewableVideoAttachment(item.title, item.mimeType)) {
      const artifactKey = item.attachmentId ? `dokod:${item.attachmentId}` : undefined;
      const cachedUrl = item.attachmentId
        ? attachments.peekContent(item.attachmentId)?.url
        : item.driveItemId
          ? driveViewer.peekItemPreview?.(item.driveItemId)?.url
          : undefined;
      return peekVideoPoster(cachedUrl, artifactKey)?.posterUrl ?? null;
    }
    return null;
  };
  const thumbnails: HomeOutputsThumbnailsPort = {
    canResolveThumbnail: (item) => {
      if (item.kind === "pull-request") return false;
      if (item.kind !== "image" && item.screenshotAttachmentId) return true;
      if (item.kind === "image" && item.attachmentId) return true;
      if (
        item.kind === "drive" &&
        item.driveItemId &&
        isPreviewImageResource(item.title, item.mimeType)
      ) {
        return true;
      }
      return false;
    },
    peekThumbnailUrl,
    resolveThumbnailUrl: async (item, signal) => {
      const cached = peekThumbnailUrl(item);
      if (cached) return cached;
      if (item.kind !== "image" && item.screenshotAttachmentId) {
        const resolved = await attachments.resolveContent(
          item.screenshotAttachmentId,
          signal,
        );
        return extractScreenshotThumb(resolved);
      }
      if (item.kind === "image" && item.attachmentId) {
        const resolved = await attachments.resolveContent(
          item.attachmentId,
          signal,
        );
        return extractImageThumb(resolved);
      }
      if (
        item.kind === "drive" &&
        item.driveItemId &&
        isPreviewImageResource(item.title, item.mimeType)
      ) {
        const resolved = await driveViewer.resolveItemPreview(item.driveItemId, signal);
        return extractImageThumb(resolved);
      }
      return null;
    },
    markThumbnailFailed: (item) => {
      if (item.kind !== "image" && item.screenshotAttachmentId) {
        attachments.markPreviewFailed(item.screenshotAttachmentId);
      } else if (item.kind === "image" && item.attachmentId) {
        attachments.markPreviewFailed(item.attachmentId);
      }
    },
  };
  const actions: HomeOutputsActionsPort = {
    openDriveItem: (driveItemId) => driveViewer.openById(driveItemId),
    openAttachment: (item) => {
      if (!item.attachmentId) return;
      const scopeKey = resolveScopeKey();
      if (item.kind === "html" && scopeKey) {
        webPreview.openAttachment({
          scopeKey,
          attachmentId: item.attachmentId,
          name: item.title,
          mimeType: item.mimeType || "text/html",
          resolver: attachments,
        });
        return;
      }
      const cached = attachments.peekContent(item.attachmentId);
      driveViewer.openAttachment({
        attachmentId: item.attachmentId,
        name: item.title || cached?.fileName || item.attachmentId,
        mimeType: item.mimeType || cached?.mimeType || "",
        resolver: attachments,
      });
    },
    openWebPreview: (url) => {
      const scopeKey = resolveScopeKey();
      if (!scopeKey) return false;
      if (openDesktopBrowserPanel(sidebar, scopeKey, url)) return true;
      return !webPreview.open(url, scopeKey);
    },
    openExternalUrl: (url) => {
      if (typeof window !== "undefined") {
        window.open(url, "_blank", "noopener,noreferrer");
      }
    },
    locateConversation: (target) => {
      workbench.closeTaskDrawer();
      requestLocateAssistantConversation(target);
    },
  };
  return new HomeOutputsService(api, actions, thumbnails);
}
