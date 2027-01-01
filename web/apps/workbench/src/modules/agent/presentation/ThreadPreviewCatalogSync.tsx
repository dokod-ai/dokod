import { memo, useLayoutEffect, useMemo, useRef } from "react";
import { useDokodI18n } from "../../../i18n";
import { usePaneSnapshot } from "../../../shared/useVisibleSnapshot";
import type { CompanionSidebarCatalogItem } from "../../companion-sidebar/contract";
import type { HistoricalAttachmentService } from "../contract";
import { samePreviewCatalogSources } from "../domain/threadTaskTraceProjection";
import type { ConversationMessage } from "../domain/models";
import { extractThreadPreviewCatalog, type PreviewCatalogChannelReply, type ThreadPreviewCatalogSource } from "../domain/previewCatalog";
import type { AttachmentPreviewIntent } from "./HistoricalUserInput";

const EMPTY_COMPANION_CATALOG_ITEMS: CompanionSidebarCatalogItem[] = [];

interface ThreadPreviewCatalogBuilderProps {
  readonly historicalAttachments: HistoricalAttachmentService;
  readonly messages: readonly ConversationMessage[];
  readonly channelReplies: readonly PreviewCatalogChannelReply[];
  readonly fallbackThreadTitle: string;
  readonly threadTitlesById: ReadonlyMap<string, string>;
  readonly replyTaskTitles: Readonly<Record<string, string>>;
  readonly resolvedRunTaskTitles: ReadonlyMap<string, string>;
  readonly locateCatalogMessage: (messageId: string) => void;
  readonly openWebsiteInSidebar: (url: string) => void;
  readonly onOpenAttachmentInSidebar: (intent: AttachmentPreviewIntent) => void;
  readonly onOpenImageUrlInSidebar: (intent: { url: string; name: string; opener?: HTMLElement | null }) => void;
  readonly onOpenDriveItemInSidebar: (intent: { itemId: string; name?: string; mimeType?: string; opener?: HTMLElement | null }) => void;
}

function useBuiltThreadPreviewCatalogItems({
  historicalAttachments,
  messages,
  channelReplies,
  fallbackThreadTitle,
  threadTitlesById,
  replyTaskTitles,
  resolvedRunTaskTitles,
  locateCatalogMessage,
  openWebsiteInSidebar,
  onOpenAttachmentInSidebar,
  onOpenImageUrlInSidebar,
  onOpenDriveItemInSidebar,
}: ThreadPreviewCatalogBuilderProps): CompanionSidebarCatalogItem[] {
  const { t } = useDokodI18n();
  const prevPreviewCatalogRef = useRef<readonly ThreadPreviewCatalogSource[]>([]);
  const previewCatalogSources = useMemo(() => {
    const next = extractThreadPreviewCatalog(
      messages,
      channelReplies,
      window.location.origin,
    );
    if (samePreviewCatalogSources(prevPreviewCatalogRef.current, next)) {
      return prevPreviewCatalogRef.current;
    }
    prevPreviewCatalogRef.current = next;
    return next;
  }, [channelReplies, messages]);
  const catalogAttachments = usePaneSnapshot(historicalAttachments.store.items);
  return useMemo<CompanionSidebarCatalogItem[]>(() => {
    if (previewCatalogSources.length === 0) return EMPTY_COMPANION_CATALOG_ITEMS;
    const resolveTaskTitle = (item: { readonly runId?: string; readonly replyId?: string }) =>
      (item.replyId ? replyTaskTitles[item.replyId] : "") ||
      (item.runId ? resolvedRunTaskTitles.get(item.runId) : "") ||
      fallbackThreadTitle;
    return previewCatalogSources.map((item) => {
      const taskTitle = resolveTaskTitle(item);
      const messageId = item.messageId;
      const locate = messageId ? () => locateCatalogMessage(messageId) : undefined;
      const commonMeta = {
        ...(messageId ? { messageId } : {}),
        ...(item.createdAtMs !== undefined ? { createdAtMs: item.createdAtMs } : {}),
        ...(locate ? { canLocate: true, locate } : {}),
      };
      if ("url" in item) {
        const title =
          item.title && item.title !== item.subtitle
            ? item.title
            : taskTitle || item.title;
        return {
          key: item.key,
          kind: item.kind,
          title,
          subtitle: item.url,
          ...commonMeta,
          open: () => openWebsiteInSidebar(item.url),
        };
      }
      if ("attachmentId" in item) {
        const fallbackTitle =
          item.kind === "image"
            ? t("common.chat.markdown.imageFallback")
            : t("agent.conversation.attachmentFallbackName");
        const attachment = catalogAttachments[item.attachmentId];
        const peeked =
          attachment?.status === "ready" ? null : historicalAttachments.peekContent(item.attachmentId);
        const rawName = attachment?.name || peeked?.fileName || item.title || fallbackTitle;
        const docTitle = attachment?.documentTitle || peeked?.documentTitle;
        const sourceTitle = threadTitlesById.get(attachment?.threadId || peeked?.threadId || "");
        const title = item.kind === "image"
          ? sourceTitle || taskTitle || fallbackTitle
          : docTitle || taskTitle || rawName;
        const subtitle = title !== rawName ? rawName : taskTitle !== title ? taskTitle : "";
        const imageUrl =
          item.kind === "image"
            ? (attachment?.url || peeked?.url || undefined)
            : undefined;
        return {
          key: item.key,
          kind: item.kind,
          title,
          subtitle,
          attachmentId: item.attachmentId,
          fileName: rawName,
          mimeType: item.mimeType,
          ...(imageUrl ? { imageUrl } : {}),
          ...commonMeta,
          open: () =>
            onOpenAttachmentInSidebar({
              attachmentId: item.attachmentId,
              name: rawName,
              mimeType: item.mimeType,
            }),
        };
      }
      if ("imageUrl" in item) {
        const title = taskTitle || t("common.chat.markdown.imageFallback");
        return {
          key: item.key,
          kind: item.kind,
          title,
          subtitle: item.title || item.subtitle,
          fileName: item.title || undefined,
          imageUrl: item.imageUrl,
          ...commonMeta,
          open: () => onOpenImageUrlInSidebar({ url: item.imageUrl, name: item.title || title }),
        };
      }
      return {
        key: item.key,
        kind: item.kind,
        title: taskTitle || item.title,
        subtitle: taskTitle ? item.title : item.subtitle || t("agent.deliverables.drive"),
        fileName: item.title,
        ...commonMeta,
        open: () => onOpenDriveItemInSidebar({ itemId: item.driveItemId, name: item.title }),
      };
    });
  }, [
    catalogAttachments,
    fallbackThreadTitle,
    threadTitlesById,
    historicalAttachments,
    locateCatalogMessage,
    onOpenAttachmentInSidebar,
    onOpenDriveItemInSidebar,
    onOpenImageUrlInSidebar,
    openWebsiteInSidebar,
    previewCatalogSources,
    replyTaskTitles,
    resolvedRunTaskTitles,
    t,
  ]);
}

export default memo(function ThreadPreviewCatalogSync({
  onSync,
  ...builderProps
}: ThreadPreviewCatalogBuilderProps & {
  readonly onSync: (items: readonly CompanionSidebarCatalogItem[]) => void;
}) {
  const items = useBuiltThreadPreviewCatalogItems(builderProps);
  useLayoutEffect(() => {
    onSync(items);
  }, [items, onSync]);
  return null;
});
