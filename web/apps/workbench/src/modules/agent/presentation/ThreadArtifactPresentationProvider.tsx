import { useCallback, useMemo, useRef, type ContextType, type ReactNode } from "react";
import { useService } from "@dokod/infra/di";
import { toast } from "@dokod/ui-system/components/sonner";
import {
  AgentMarkdownArtifactCardContext,
  AgentMarkdownArtifactContext,
  AgentMarkdownArtifactFooterContext,
  AgentMarkdownMediaPreviewContext,
  AgentMarkdownPendingArtifactCardContext,
} from "../../../shared/chat/ChatMarkdown";
import { errorMessage } from "../../../shared/errors";
import { useDokodI18n } from "../../../i18n";
import {
  IDriveItemViewer,
  isPreviewImageResource,
  type DriveViewerEntry,
} from "../../drive/contract";
import { preloadDriveItemViewerDialog } from "../../drive/presentation";
import type { RunOutputsService, ThreadService } from "../contract";
import { isLocalRunFileId } from "../domain/localRunFile";
import {
  ArtifactCardFooter,
  InlineArtifactActions,
  InlineArtifactDocumentCard,
  PendingInlineArtifactCard,
} from "./RunDeliverableCards";

const MEDIA_GALLERY_SCOPE_SELECTOR =
  "[data-chat-message], [data-chat-attachment], [data-agent-interaction-id]";

function resolveMediaGalleryScope(element: HTMLElement): HTMLElement | null {
  return element.closest<HTMLElement>(MEDIA_GALLERY_SCOPE_SELECTOR);
}

function scopeRunOutputsToThread(
  outputs: RunOutputsService,
  allowedThreadId: string,
): RunOutputsService {
  return {
    file: (threadId, runId, path) =>
      threadId === allowedThreadId ? outputs.file(threadId, runId, path) : null,
    status: (threadId, runId, path) =>
      threadId === allowedThreadId ? outputs.status(threadId, runId, path) : "unavailable",
    answered: (threadId, runId) => threadId !== allowedThreadId || outputs.answered(threadId, runId),
    subscribe: (listener) => outputs.subscribe(listener),
    watch: (threadId, runId) =>
      threadId === allowedThreadId ? outputs.watch(threadId, runId) : () => {},
    retry: (threadId, runId) => {
      if (threadId === allowedThreadId) outputs.retry(threadId, runId);
    },
    resolve: (threadId, runId, path, signal, options) =>
      threadId === allowedThreadId
        ? outputs.resolve(threadId, runId, path, signal, options)
        : Promise.resolve({ status: "unavailable" }),
  };
}

export interface ThreadArtifactPresentationProviderProps {
  readonly service: ThreadService;
  /** When set, restricts Run output lookups to this Thread ID (used by read-only guest dialogs). */
  readonly allowedThreadId?: string;
  readonly activeAttachmentId?: string;
  readonly canCite?: boolean;
  readonly onCiteAttachment?: (input: { attachmentId: string; name: string; mimeType?: string }) => void;
  readonly onOpenArtifact?: (intent: {
    artifactId: string;
    fileName: string;
    mimeType?: string;
    opener?: HTMLElement | null;
  }) => void;
  readonly onPreloadPreview?: (
    kind: "attachment" | "website" | "lightbox",
    options?: { readonly includeDocumentViewer?: boolean },
  ) => void;
  readonly isImageActive?: NonNullable<
    ContextType<typeof AgentMarkdownMediaPreviewContext>
  >["isImageActive"];
  readonly children: ReactNode;
}

export function ThreadArtifactPresentationProvider({
  service,
  allowedThreadId,
  activeAttachmentId,
  canCite = false,
  onCiteAttachment,
  onOpenArtifact,
  onPreloadPreview,
  isImageActive,
  children,
}: ThreadArtifactPresentationProviderProps) {
  const { t } = useDokodI18n();
  const driveViewer = useService(IDriveItemViewer);
  const attachments = service.historicalAttachments;

  const runOutputs = useMemo(
    () =>
      allowedThreadId
        ? scopeRunOutputsToThread(service.runOutputs, allowedThreadId)
        : service.runOutputs,
    [allowedThreadId, service.runOutputs],
  );

  const peekArtifactContent = useCallback(
    ({ artifactId }: { artifactId: string }) => attachments.peekContent(artifactId),
    [attachments],
  );
  const resolveArtifactContent = useCallback(
    ({ artifactId, signal, forceRefresh }: { artifactId: string; signal: AbortSignal; forceRefresh?: boolean }) =>
      attachments.resolveContent(artifactId, signal, { forceRefresh }),
    [attachments],
  );
  const markArtifactPreviewFailed = useCallback(
    ({ artifactId }: { artifactId: string }) => attachments.markPreviewFailed(artifactId),
    [attachments],
  );
  const preloadPreview = useCallback(
    (
      kind: "attachment" | "website" | "lightbox",
      options?: { readonly includeDocumentViewer?: boolean },
    ) => {
      if (onPreloadPreview) {
        onPreloadPreview(kind, options);
        return;
      }
      preloadDriveItemViewerDialog(options);
    },
    [onPreloadPreview],
  );
  const openArtifactGlobalPreview = useCallback(
    (intent: { artifactId: string; fileName: string; mimeType?: string }) => {
      preloadDriveItemViewerDialog({
        includeDocumentViewer: !isPreviewImageResource(intent.fileName, intent.mimeType),
      });
      const current = attachments.peekContent(intent.artifactId);
      driveViewer.openAttachment({
        attachmentId: intent.artifactId,
        name: intent.fileName,
        mimeType: intent.mimeType || "",
        initialUrl: current?.url || undefined,
        thumbnailUrl: current?.previewUrl === current?.url ? undefined : current?.previewUrl,
        resolver: attachments,
        canSaveToDrive: !isLocalRunFileId(intent.artifactId),
      });
    },
    [attachments, driveViewer],
  );
  const openArtifact = useCallback(
    (intent: { artifactId: string; fileName: string; mimeType?: string; opener?: HTMLElement | null }) => {
      if (onOpenArtifact) {
        onOpenArtifact(intent);
        return;
      }
      openArtifactGlobalPreview(intent);
    },
    [onOpenArtifact, openArtifactGlobalPreview],
  );

  const artifacts = useMemo<NonNullable<ContextType<typeof AgentMarkdownArtifactContext>>>(
    () => ({
      scopeId: "dokod",
      open: async ({ artifactId, fileName, mimeType, opener }) => {
        openArtifact({ artifactId, fileName, mimeType, opener });
      },
      download: ({ artifactId, fileName }) => {
        void driveViewer
          .downloadAttachmentInput({ attachmentId: artifactId, name: fileName, resolver: attachments })
          .catch((error) => toast.error(errorMessage(error, t("agent.deliverables.downloadFailed"))));
      },
      peekContent: peekArtifactContent,
      markPreviewFailed: markArtifactPreviewFailed,
      resolveContent: resolveArtifactContent,
      preloadPreview,
      runOutputs,
      // A guest conversation is never read from the owner's disk.
      localFiles: allowedThreadId ? undefined : service.localRunFiles,
      runComputerId: (runId) =>
        service.store.runs.find(({ run }) => run.id === runId)?.run.workspaceComputerId,
    }),
    [
      allowedThreadId,
      attachments,
      driveViewer,
      markArtifactPreviewFailed,
      openArtifact,
      peekArtifactContent,
      preloadPreview,
      resolveArtifactContent,
      runOutputs,
      service.localRunFiles,
      service.store,
      t,
    ],
  );

  const artifactCard = useCallback<NonNullable<ContextType<typeof AgentMarkdownArtifactCardContext>>>(
    ({ artifactId, fileName, mimeType, title, ...options }) => {
      const file = { artifactId, name: fileName, mimeType, attachments };
      if ("inlineTrigger" in options) {
        return (
          <InlineArtifactActions {...file} title={title} path={options.path}>
            {options.inlineTrigger}
          </InlineArtifactActions>
        );
      }
      return (
        <InlineArtifactDocumentCard
          {...file}
          {...options}
          active={activeAttachmentId === artifactId}
          canCite={canCite}
          onGlobalPreview={
            onOpenArtifact
              ? () => openArtifactGlobalPreview({ artifactId, fileName, mimeType })
              : undefined
          }
          onCite={
            canCite && onCiteAttachment
              ? () => onCiteAttachment({ attachmentId: artifactId, name: fileName, mimeType })
              : undefined
          }
        />
      );
    },
    [activeAttachmentId, attachments, canCite, onCiteAttachment, onOpenArtifact, openArtifactGlobalPreview],
  );

  const pendingArtifactCard = useCallback<
    NonNullable<ContextType<typeof AgentMarkdownPendingArtifactCardContext>>
  >(
    ({ fileName, iconName, status, opening, notice, onOpen, onRetry }) => (
      <PendingInlineArtifactCard
        name={fileName}
        iconName={iconName}
        status={status}
        opening={opening}
        notice={notice}
        onOpen={onOpen}
        onRetry={onRetry}
        canCite={canCite}
      />
    ),
    [canCite],
  );

  const artifactFooter = useCallback<NonNullable<ContextType<typeof AgentMarkdownArtifactFooterContext>>>(
    ({
      artifactId,
      previewArtifactId,
      fileName,
      mimeType,
      sizeBytes,
      onOpen,
      onWarm,
      onOpenInSidebar,
      sidebarActive,
      hideFileMeta,
      publishing,
      local,
      deferMetadata,
      onCollapse,
    }) => {
      const activeId = previewArtifactId ?? artifactId;
      return (
        <ArtifactCardFooter
          artifactId={artifactId}
          name={fileName}
          mimeType={mimeType}
          sizeBytes={sizeBytes}
          attachments={attachments}
          onOpen={onOpen}
          onWarm={onWarm}
          active={Boolean(onOpen && activeId && activeAttachmentId === activeId)}
          onGlobalPreview={
            onOpenArtifact && onOpen && activeId
              ? () => openArtifactGlobalPreview({ artifactId: activeId, fileName, mimeType })
              : undefined
          }
          onOpenInSidebar={onOpenArtifact ? onOpenInSidebar : undefined}
          sidebarActive={
            sidebarActive ??
            Boolean(onOpenArtifact && onOpenInSidebar && activeId && activeAttachmentId === activeId)
          }
          hideFileMeta={hideFileMeta}
          onCollapse={onCollapse}
          publishing={publishing}
          local={local}
          deferMetadata={deferMetadata}
          canCite={canCite}
          onCite={
            canCite && onCiteAttachment && artifactId
              ? () => onCiteAttachment({ attachmentId: artifactId, name: fileName, mimeType })
              : undefined
          }
        />
      );
    },
    [activeAttachmentId, attachments, canCite, onCiteAttachment, onOpenArtifact, openArtifactGlobalPreview],
  );

  const registeredMediaRef = useRef(
    new Map<
      HTMLElement,
      {
        kind: "artifact" | "url";
        artifactId?: string;
        scopeId?: string;
        url?: string;
        fileName: string;
        mimeType?: string;
        longImage?: boolean;
        conversationImage?: boolean;
      }
    >(),
  );

  const mediaPreview = useMemo<NonNullable<ContextType<typeof AgentMarkdownMediaPreviewContext>>>(() => {
    const toEntry = (item: {
      kind: "artifact" | "url";
      artifactId?: string;
      url?: string;
      fileName: string;
      mimeType?: string;
      longImage?: boolean;
      conversationImage?: boolean;
    }): DriveViewerEntry | null => {
      if (item.kind === "artifact" && item.artifactId) {
        return {
          kind: "attachment",
          input: {
            attachmentId: item.artifactId,
            name: item.fileName,
            mimeType: item.mimeType || "image/*",
            initialUrl: item.url,
            longImage: item.longImage,
            showImageName: item.conversationImage,
            resolver: attachments,
            canSaveToDrive: !isLocalRunFileId(item.artifactId),
          },
        };
      }
      if (item.url) {
        return {
          kind: "imageUrl",
          input: {
            external: true,
            url: item.url,
            name: item.fileName,
            longImage: item.longImage,
            showImageName: item.conversationImage,
          },
        };
      }
      return null;
    };

    return {
      registerImage: (element, item) => {
        registeredMediaRef.current.set(element, item);
        return () => {
          registeredMediaRef.current.delete(element);
        };
      },
      openImage: (request) => {
        preloadDriveItemViewerDialog();
        const scopeEl =
          request.opener && request.opener.isConnected
            ? resolveMediaGalleryScope(request.opener)
            : null;
        const connected: Array<{
          element: HTMLElement;
          media: {
            kind: "artifact" | "url";
            artifactId?: string;
            url?: string;
            fileName: string;
            mimeType?: string;
            longImage?: boolean;
            conversationImage?: boolean;
          };
          entry: DriveViewerEntry;
        }> = [];
        for (const [el, mediaItem] of registeredMediaRef.current.entries()) {
          if (!el.isConnected) {
            registeredMediaRef.current.delete(el);
            continue;
          }
          if (!scopeEl || resolveMediaGalleryScope(el) !== scopeEl) {
            continue;
          }
          const entry = toEntry(mediaItem);
          if (entry) connected.push({ element: el, media: mediaItem, entry });
        }
        connected.sort((a, b) => {
          if (a.element === b.element) return 0;
          const pos = a.element.compareDocumentPosition(b.element);
          if (pos & Node.DOCUMENT_POSITION_FOLLOWING) return -1;
          if (pos & Node.DOCUMENT_POSITION_PRECEDING) return 1;
          return 0;
        });
        let targetIndex = request.opener
          ? connected.findIndex((item) => item.element === request.opener)
          : -1;
        if (targetIndex < 0 && scopeEl) {
          targetIndex = connected.findIndex((item) =>
            request.kind === "artifact" && request.artifactId
              ? item.media.kind === "artifact" && item.media.artifactId === request.artifactId
              : Boolean(request.url && item.media.url === request.url),
          );
        }
        if (connected.length > 1 && targetIndex >= 0) {
          driveViewer.openGallery(
            connected.map((item) => item.entry),
            targetIndex,
          );
          return;
        }
        if (request.kind === "artifact" && request.artifactId) {
          driveViewer.openAttachment({
            attachmentId: request.artifactId,
            name: request.fileName,
            mimeType: request.mimeType || "image/*",
            initialUrl: request.url,
            longImage: request.longImage,
            showImageName: request.conversationImage,
            resolver: attachments,
            canSaveToDrive: !isLocalRunFileId(request.artifactId),
          });
          return;
        }
        if (request.url) {
          driveViewer.openImageUrl({
            external: true,
            url: request.url,
            name: request.fileName,
            longImage: request.longImage,
            showImageName: request.conversationImage,
          });
        }
      },
      isImageActive: isImageActive ?? (() => false),
    };
  }, [attachments, driveViewer, isImageActive]);

  return (
    <AgentMarkdownArtifactContext.Provider value={artifacts}>
      <AgentMarkdownArtifactCardContext.Provider value={artifactCard}>
        <AgentMarkdownPendingArtifactCardContext.Provider value={pendingArtifactCard}>
          <AgentMarkdownArtifactFooterContext.Provider value={artifactFooter}>
            <AgentMarkdownMediaPreviewContext.Provider value={mediaPreview}>
              {children}
            </AgentMarkdownMediaPreviewContext.Provider>
          </AgentMarkdownArtifactFooterContext.Provider>
        </AgentMarkdownPendingArtifactCardContext.Provider>
      </AgentMarkdownArtifactCardContext.Provider>
    </AgentMarkdownArtifactContext.Provider>
  );
}
