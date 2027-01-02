import { DriveSaveAction } from "../../drive/presentation";
import { useShortcuts } from "../../../shared/useShortcuts";
import "./inboxDetailDrawer.css";
import { useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { useSnapshot } from "valtio";
import { useService } from "@dokod/infra/di";
import { useNavigate } from "react-router";
import { toast } from "@dokod/ui-system/components/sonner";
import { playUiSound } from "@dokod/ui-system/sound";
import { Button } from "@dokod/ui-system/components/button";
import { BareIconButton } from "@dokod/ui-system/components/bare-icon-button";
import { ImageWithFallback } from "@dokod/ui-system/components/image-with-fallback";
import { Skeleton } from "@dokod/ui-system/components/skeleton";
import { CopyStateIcon } from "@dokod/ui-system/components/copy-feedback";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@dokod/ui-system/components/dropdown-menu";
import { Drawer, DrawerClose, DrawerContent, DrawerDescription, DrawerHeader, DrawerTitle } from "@dokod/ui-system/components/drawer";
import { isImeKeyboardEvent } from "@dokod/ui-system/utils";
import {
  CheckAllLinedIcon,
  CheckIcon,
  CollapseLinedIcon,
  CopyIcon,
  DownloadIcon,
  FileIcon,
  GroupLinedIcon,
  ImageFileIcon,
  LocateCrosshairLinedIcon,
  MoreHorizontalIcon,
  OpenLinkLinedIcon,
  PinIcon,
  RecentLinedIcon,
  RefreshIcon,
  SendToChatLinedIcon,
  SplitDockLinedIcon,
} from "@dokod/ui-system/icons/system-icons";
import type { InboxAsset, InboxChatContextMessage, InboxItem, InboxPullRequestCheck, InboxQuoteAttachment } from "@dokod/sdk";
import { parseRichTextMentionHref } from "@dokod/ui-rich-text/core";
import { formatLocaleDateTime, useDokodI18n, type DokodLocale } from "../../../i18n";
import { WorkbenchError } from "../../../shared/WorkbenchError";
import { IAgentWorkbench } from "../../agent/contract";
import { IComputers } from "../../computers/contract";
import { IDriveItemViewer, isMediaResource } from "../../drive/contract";
import { ICompanionSidebar } from "../../companion-sidebar/contract";
import { openDesktopBrowserPanel } from "../../browser/application/openPanel";
import { IWorkspaceLiveThreads } from "../../workspaces/contract";
import { useActionPreview, type ShowActionPreview } from "../../../shared/actionPreview";
import { AgentMessageMarkdown, AgentMarkdownWorkspaceFileContext } from "../../../shared/chat/ChatMarkdown";
import {
  MarkdownPullRequestContext,
  parseGitHubPullRequestUrl,
} from "../../../shared/chat/MarkdownPullRequestContext";
import { isSelectableDocumentFile } from "../../../shared/chat/previewOrigin";
import { previewInComposer } from "../../../shared/chat/composerPreview";
import { stripMarkdownForPlainText } from "../../../shared/chat/textPreview";
import { ListLoadingSkeleton } from "../../../shared/LoadingSkeleton";
import { DelayedDocumentLoader } from "../../../shared/PortalDocumentLoader";
import { OverflowTooltip } from "@dokod/ui-system/components/tooltip";
import { QuickTooltip } from "../../../shared/QuickTooltip";
import {
  RIGHT_PANEL_MAIN_HARD_MIN_WIDTH,
  RIGHT_PANEL_MAX_VIEWPORT_RATIO,
  RIGHT_PANEL_TIERS,
  resolveRightPanelSplitDefaultWidth,
} from "../../../shared/companionLayoutGeometry";
import { openInNativeAppOr } from "../../../shared/desktopNativeApps";
import { formatFileSize } from "../../../shared/formatFileSize";
import { evictDecodedImage, markImageDecoded } from "../../../shared/chat/imagePreloadCache";
import { useCopyFeedback } from "../../../shared/useCopyFeedback";
import { useVisibleInterval } from "../../../shared/useVisibleInterval";
import { useSplitDrawerEdgeMotion, useWorkbenchShell } from "../../workbench-shell/presentation";
import { IAssistantInbox, ILocalGitDiffDrawer, IPullRequestViewerService } from "../contract";
import { navigableInboxItems, pullRequestRefKey, summarizePullRequestState } from "../domain/inbox";
import { ResizableDrawerHandle, useResizableDrawerWidth } from "../../../shared/ResizableDrawerHandle";
import { InboxPullRequestDetail, InboxPullRequestLoadError, InboxPullRequestTabs, type InboxPullRequestTab } from "./InboxPullRequestDetail";
import {
  buildPullRequestInboxNote,
  parsePullRequestAssetLocation,
  type CapturedPullRequestQuote,
  type PullRequestQuoteTarget,
  type QuotedPullRequest,
} from "./pullRequestQuoteSelection";
import { InboxDetailNav } from "./InboxDetailNav";
import { inboxHandoffContent } from "./inboxHandoff";
import { inboxQuoteSource, locateInboxQuoteSource, type OpenRouterThread } from "./inboxQuoteSource";
import { InboxPullRequestFooter } from "./InboxPullRequestFooter";
import { InboxPullRequestMenu } from "./InboxPullRequestMenu";
import { InboxOriginLinkActions } from "./InboxOriginLinkActions";
import { InboxChatText } from "./InboxChatText";
import { OwnerNoteRemarkInput } from "./OwnerNoteRemarkInput";
import { describeInboxItem, describePullRequest, INBOX_ORIGIN_ASSET_ID, INBOX_ORIGIN_OTHER_ASSET_ID } from "./inboxCard";
import { PaywallActions } from "../../account-credits/presentation/PaywallActions";
import {
  assetIcon,
  assetLabel,
  githubAvatarUrl,
  InboxPersonAvatar,
  formatInboxTime,
  inboxItemAllowsUpcomingTime,
  originMeta,
  PullRequestBranches,
  PullRequestDiffStat,
  pullRequestGlyphIcon,
  PullRequestTarget,
  safeHttpsUrl,
} from "./inboxOrigin";

function formatChatTimelineTime(raw: string | undefined, nowMs: number, locale: DokodLocale): { label: string; full: string } {
  if (!raw) return { label: "", full: "" };
  const ms = Date.parse(raw);
  if (!Number.isFinite(ms)) return { label: "", full: "" };
  const date = new Date(ms);
  const now = new Date(nowMs);
  const full = formatLocaleDateTime(date, { dateStyle: "medium", timeStyle: "short" }, locale);
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  const label = sameDay
    ? formatLocaleDateTime(date, { hour: "2-digit", minute: "2-digit", hour12: false }, locale)
    : formatLocaleDateTime(date, { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }, locale);
  return { label, full };
}

const INBOX_PREVIEW_IMAGE_WAIT_MS = 12_000;

/** Stands behind its loader until the picture is decoded, so an open preview is never blank. */
function InboxPreviewImage({
  url,
  preview,
  onLoaded,
  onFailed,
}: {
  url: string;
  preview: {
    readonly name: string;
    readonly mimeType?: string;
    readonly width?: number;
    readonly height?: number;
  };
  onLoaded(): void;
  onFailed(): void;
}) {
  const [shown, setShown] = useState(false);
  const image = useRef<HTMLImageElement>(null);
  const failed = useRef(onFailed);
  failed.current = onFailed;
  useEffect(() => {
    if (shown) return;
    // A picture that is coming in shows as far as it is; one that sent nothing has failed.
    const timer = window.setTimeout(() => {
      if (image.current?.naturalWidth) setShown(true);
      else failed.current();
    }, INBOX_PREVIEW_IMAGE_WAIT_MS);
    return () => window.clearTimeout(timer);
  }, [shown]);
  return (
    <>
      <img
        ref={image}
        src={url}
        alt={preview.name}
        width={preview.width}
        height={preview.height}
        hidden={!shown}
        referrerPolicy="no-referrer"
        className="dokod-inbox-preview-image"
        onLoad={(event) => {
          const el = event.currentTarget;
          markImageDecoded(
            url,
            el.naturalWidth > 0 && el.naturalHeight > 0
              ? { width: el.naturalWidth, height: el.naturalHeight }
              : null,
          );
          onLoaded();
          void el.decode().catch(() => undefined).then(() => setShown(true));
        }}
        onError={() => {
          evictDecodedImage(url);
          onFailed();
        }}
      />
      {shown ? null : (
        <DelayedDocumentLoader
          kind="image"
          delayMs={150}
          fileName={preview.name}
          mimeType={preview.mimeType}
        />
      )}
    </>
  );
}

function ChatTimelineImage({
  url,
  label,
  unavailable,
  onOpen,
}: {
  url: string | null | undefined;
  label: string;
  unavailable: string;
  onOpen(): void;
}) {
  if (url === undefined) return <Skeleton className="dokod-inbox-timeline-image-skeleton" />;
  const fallback = <span className="dokod-inbox-timeline-image-unavailable">{unavailable}</span>;
  if (!url) return fallback;

  return (
    <Button
      type="button"
      variant="ghost"
      className="dokod-inbox-timeline-image-button"
      aria-label={label}
      onClick={onOpen}
    >
      <ImageWithFallback
        src={url}
        alt=""
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        retryCount={0}
        fallback={fallback}
      />
    </Button>
  );
}

export function ChatTimeline({
  itemId,
  messages,
  previews,
  onOpenImage,
  nowMs,
  locale,
  selfLabel,
}: {
  itemId?: string;
  messages: readonly InboxChatContextMessage[];
  previews?: Readonly<Partial<Record<string, string | null>>>;
  onOpenImage(assetId: string): void;
  nowMs: number;
  locale: DokodLocale;
  selfLabel: string;
}) {
  const { t } = useDokodI18n();
  const imageLabel = t("assistant.tasksRail.peek.openImage");
  const imageUnavailable = t("assistant.inbox.errors.assetUnavailable");
  return (
    <ol className="dokod-inbox-timeline">
      {messages.map((msg, index) => {
        const mine = Boolean(msg.isSelf);
        const speaker = mine ? selfLabel : (msg.senderName?.trim() || "");
        const time = formatChatTimelineTime(msg.sentAt, nowMs, locale);
        const parts = msg.parts?.length ? msg.parts : undefined;
        const imageOnly = parts?.every(part => Boolean(part.imageAssetId));
        return (
          <li
            key={`${msg.sentAt ?? ""}-${index}`}
            className="dokod-inbox-timeline-msg"
            data-mine={mine || undefined}
            data-structured={Boolean(parts) || undefined}
          >
            {speaker || time.label ? (
              <p className="dokod-inbox-timeline-meta">
                {speaker ? <span className="dokod-inbox-timeline-speaker">{speaker}</span> : null}
                {time.label ? (
                  <QuickTooltip label={time.full} disabled={!time.full}>
                    <time className="dokod-inbox-timeline-time" dateTime={msg.sentAt}>
                      {time.label}
                    </time>
                  </QuickTooltip>
                ) : null}
              </p>
            ) : null}
            {parts ? (
              <div className="dokod-inbox-timeline-text dokod-inbox-timeline-content" data-image-only={imageOnly || undefined}>
                {parts.map((part, partIndex) => {
                  const assetId = part.imageAssetId;
                  return assetId ? (
                    <span key={`${assetId}-${partIndex}`} className="inline-flex items-center gap-1">
                      <ChatTimelineImage
                        url={previews?.[assetId]}
                        label={imageLabel}
                        unavailable={imageUnavailable}
                        onOpen={() => onOpenImage(assetId)}
                      />
                      {itemId ? <DriveSaveAction input={{ kind: "inbox", itemId, assetId }} /> : null}
                    </span>
                  ) : (
                    <span key={partIndex}><InboxChatText text={part.text ?? ""} /></span>
                  );
                })}
              </div>
            ) : (
              <p className="dokod-inbox-timeline-text"><InboxChatText text={msg.text ?? ""} /></p>
            )}
          </li>
        );
      })}
    </ol>
  );
}

function isEditableEventTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  if (target.isContentEditable) return true;
  return Boolean(
    target.closest(
      '[contenteditable="true"], [contenteditable=""], [role="textbox"], [role="combobox"], [role="menu"], [role="listbox"], .dokod-inbox-pr-unified-diff',
    ),
  );
}

function pullRequestFilesURL(raw?: string): string | undefined {
  if (!raw) return undefined;
  const url = new URL(raw);
  if (!/\/pull\/\d+\/?$/.test(url.pathname)) return undefined;
  return `${url.origin}${url.pathname.replace(/\/$/, "")}/files`;
}

function pullRequestRepoBaseURL(
  rawUrls: readonly (string | undefined)[],
  repository?: string,
): string | undefined {
  for (const raw of rawUrls) {
    const safe = safeHttpsUrl(raw);
    if (!safe) continue;
    try {
      const parsed = new URL(safe);
      const prMatch = /^\/([^/]+\/[^/]+)\/pull\/\d+(?:\/.*)?$/.exec(parsed.pathname);
      if (prMatch?.[1]) {
        return `${parsed.origin}/${prMatch[1]}`;
      }
      const segments = parsed.pathname.split("/").filter(Boolean);
      if (segments.length === 2) {
        return `${parsed.origin}/${segments[0]}/${segments[1]}`;
      }
    } catch {
      // ignore invalid URL candidates
    }
  }
  const repoSegments = repository?.trim().replace(/^\/+|\/+$/g, "").split("/").filter(Boolean) ?? [];
  if (repoSegments.length === 2) {
    return `https://github.com/${repoSegments.map(encodeURIComponent).join("/")}`;
  }
  return undefined;
}

function pullRequestBranchURL(
  branch: string | undefined,
  rawUrls: readonly (string | undefined)[],
  repository?: string,
): string | undefined {
  const trimmedBranch = branch?.trim();
  if (!trimmedBranch) return undefined;
  const repoBaseUrl = pullRequestRepoBaseURL(rawUrls, repository);
  if (!repoBaseUrl) return undefined;
  const encodedBranch = trimmedBranch.split("/").map(encodeURIComponent).join("/");
  return `${repoBaseUrl}/tree/${encodedBranch}`;
}

/**
 * Shared Inbox item detail and image preview drawers mounted at the workbench
 * level so clicking an inbox-item mention works from Home or any other surface.
 */
export function InboxItemDetailDrawer({
  onHandoff,
  onPullRequestHandoff,
  onOpenRouterThread,
  pullRequestQuoteTarget,
}: {
  onHandoff(
    item: InboxItem,
    title: string,
    promptTemplate?: (mention: string) => string,
    options?: { readonly dismissRightPane?: boolean },
  ): void;
  onPullRequestHandoff(url: string, prompt?: string, options?: { readonly dismissRightPane?: boolean }): void;
  onOpenRouterThread?: OpenRouterThread;
  pullRequestQuoteTarget?: PullRequestQuoteTarget;
}) {
  const { t, locale } = useDokodI18n();
  const inbox = useService(IAssistantInbox);
  const pullRequestViewer = useService(IPullRequestViewerService);
  const workbench = useService(IAgentWorkbench);
  const computers = useService(IComputers);
  const driveViewer = useService(IDriveItemViewer);
  const sidebar = useService(ICompanionSidebar);
  const pullRequestBridge = useContext(MarkdownPullRequestContext);
  const liveThreads = useService(IWorkspaceLiveThreads);
  const navigate = useNavigate();
  const state = useSnapshot(inbox.store);
  const prState = useSnapshot(pullRequestViewer.store);
  const workbenchState = useSnapshot(workbench.store);
  const liveOverviewOpen = useSnapshot(liveThreads.store).open;
  const driveViewerOpen = useSnapshot(driveViewer.store).open;
  const activePR = prState.active;
  const detailOpen = Boolean(state.selectedId || activePR);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const detailDrawerId = useId();
  const [pullRequestTab, setPullRequestTab] = useState<InboxPullRequestTab>("summary");
  const [focusedCheckName, setFocusedCheckName] = useState<string | null>(null);
  const previewDrawerId = useId();
  const {
    detailDrawerPinned,
    toggleDetailDrawerPinned,
    workbenchColumnWidth,
    detailSplitSlot,
    setActiveDetailDrawerWidth,
    setLiveDetailDrawerWidth,
  } = useWorkbenchShell();
  const prRequestKey = activePR?.key ?? null;
  const drawerContentKey = prRequestKey ?? state.selectedId;
  const activePRDetail = prRequestKey && prState.detail?.key === prRequestKey ? prState.detail : null;
  const prErrorReason = activePRDetail?.status === "error" ? activePRDetail.reason : undefined;
  useEffect(() => {
    if (prErrorReason === "GITHUB_REAUTH_REQUIRED") void computers.loadGitHubConnection({ force: true });
  }, [computers, prErrorReason]);
  const sourceInboxItemId = activePR?.sourceInboxItemId ?? null;
  const relatedItem = activePRDetail?.detail?.item;
  const inboxContextId = state.selectedId ?? sourceInboxItemId;
  const selectedId = inboxContextId ?? relatedItem?.id;
  const selectedEntry = selectedId ? state.byId[selectedId] : undefined;
  const selectedItem = selectedEntry?.item ?? state.items.find(item => item.id === selectedId) ?? relatedItem ?? null;
  const selectedItemId = selectedItem?.id;
  const selectedChatMessages = selectedItem?.facts.chatMessage?.contextMessages;
  useEffect(() => {
    if (selectedItemId && selectedChatMessages) {
      return inbox.watchChatImages(selectedItemId, selectedChatMessages);
    }
  }, [inbox, selectedItemId, selectedChatMessages]);

  useVisibleInterval(() => setNowMs(Date.now()), 60_000, {
    enabled: Boolean(selectedId),
    immediateOnResume: true,
  });

  useEffect(() => {
    if (!selectedId) return;
    setNowMs(Date.now());
  }, [selectedId, selectedItem?.displayAt, selectedItem?.updatedAt]);

  const [retainedItem, setRetainedItem] = useState<InboxItem | null>(selectedItem);
  useEffect(() => {
    if (selectedItem) {
      setRetainedItem(selectedItem);
      return;
    }
    if (!detailOpen && retainedItem) {
      const timer = window.setTimeout(() => setRetainedItem(null), 550);
      return () => window.clearTimeout(timer);
    }
  }, [retainedItem, selectedItem, detailOpen]);

  const [retainedPreview, setRetainedPreview] = useState(state.preview);
  useEffect(() => {
    if (state.preview) {
      setRetainedPreview(state.preview);
      return;
    }
    if (retainedPreview) {
      const timer = window.setTimeout(() => setRetainedPreview(null), 550);
      return () => window.clearTimeout(timer);
    }
  }, [retainedPreview, state.preview]);

  const displayItem = selectedItem ?? (!detailOpen ? retainedItem : null);
  const itemPR = displayItem?.facts.pullRequest;
  const loadedPR = activePRDetail?.detail?.pullRequest;
  const latestClose = itemPR?.state === "open" && loadedPR?.state === "closed" &&
    Date.parse(loadedPR.updatedAt ?? "") >= Date.parse(itemPR.updatedAt ?? "");
  const displayPR = latestClose ? loadedPR : itemPR ?? loadedPR;
  const detailTier = RIGHT_PANEL_TIERS["code-preview"];
  const previewTier = RIGHT_PANEL_TIERS["code-preview"];

  const workbenchSurface = workbenchState.surface;
  const splitAvailableWidth =
    workbenchSurface === "home" && workbenchColumnWidth > 0
      ? Math.max(0, workbenchColumnWidth - RIGHT_PANEL_MAIN_HARD_MIN_WIDTH)
      : 0;
  const canPinSplit = splitAvailableWidth >= detailTier.minWidth;
  const previewCanPinSplit = splitAvailableWidth >= previewTier.minWidth;
  const maxSplitWidth = detailDrawerPinned ? splitAvailableWidth : 0;
  const canSplit = maxSplitWidth >= detailTier.minWidth;
  const previewCanSplit = maxSplitWidth >= previewTier.minWidth;
  const detailSplitDocked = canSplit && Boolean(detailSplitSlot);
  const previewSplitDocked = previewCanSplit && Boolean(detailSplitSlot);
  const taskDrawerActive = Boolean(workbenchState.taskDrawerThreadId || liveOverviewOpen);
  const localDiffOpen = useSnapshot(useService(ILocalGitDiffDrawer).store).open;
  const detailSplitEdge = useSplitDrawerEdgeMotion({
    open: detailOpen,
    canSplit: detailSplitDocked,
    hasOtherRightPane: Boolean(state.preview) || taskDrawerActive || localDiffOpen,
  });
  const previewSplitEdge = useSplitDrawerEdgeMotion({
    open: Boolean(state.preview),
    canSplit: previewSplitDocked,
    hasOtherRightPane: detailOpen || taskDrawerActive || localDiffOpen,
  });
  const handleLiveWidthChange = useCallback(
    (nextWidth: number | null) => {
      setLiveDetailDrawerWidth(canSplit ? nextWidth : null);
    },
    [canSplit, setLiveDetailDrawerWidth],
  );
  const handleLivePreviewWidthChange = useCallback(
    (nextWidth: number | null) => {
      setLiveDetailDrawerWidth(previewCanSplit ? nextWidth : null);
    },
    [previewCanSplit, setLiveDetailDrawerWidth],
  );
  const responsiveDetailDefaultWidth = canPinSplit
    ? resolveRightPanelSplitDefaultWidth(detailTier.tier, workbenchColumnWidth)
    : detailTier.overlayDefaultWidth;
  const detailDrawerSize = useResizableDrawerWidth({
    storageKey: detailTier.storageKey,
    defaultWidth: detailTier.overlayDefaultWidth,
    minWidth: detailTier.minWidth,
    maxViewportRatio: RIGHT_PANEL_MAX_VIEWPORT_RATIO,
    responsiveDefaultWidth: responsiveDetailDefaultWidth,
    maxWidthOverride: canSplit ? maxSplitWidth : undefined,
    onLiveWidthChange: handleLiveWidthChange,
  });
  const responsivePreviewDefaultWidth = previewCanPinSplit
    ? resolveRightPanelSplitDefaultWidth("code-preview", workbenchColumnWidth)
    : previewTier.overlayDefaultWidth;
  const previewDrawerSize = useResizableDrawerWidth({
    storageKey: previewTier.storageKey,
    defaultWidth: previewTier.overlayDefaultWidth,
    minWidth: previewTier.minWidth,
    maxViewportRatio: RIGHT_PANEL_MAX_VIEWPORT_RATIO,
    responsiveDefaultWidth: responsivePreviewDefaultWidth,
    maxWidthOverride: previewCanSplit ? maxSplitWidth : undefined,
    onLiveWidthChange: handleLivePreviewWidthChange,
  });
  useLayoutEffect(() => {
    if (!detailOpen || !canSplit) return;
    setActiveDetailDrawerWidth(detailDrawerSize.width, "inbox");
    return () => {
      setActiveDetailDrawerWidth(0, "inbox");
      setLiveDetailDrawerWidth(null);
    };
  }, [canSplit, detailDrawerSize.width, detailOpen, setActiveDetailDrawerWidth, setLiveDetailDrawerWidth]);
  useLayoutEffect(() => {
    if (!state.preview || !previewCanSplit) return;
    setActiveDetailDrawerWidth(previewDrawerSize.width, "inbox-preview");
    return () => {
      setActiveDetailDrawerWidth(0, "inbox-preview");
      setLiveDetailDrawerWidth(null);
    };
  }, [previewCanSplit, previewDrawerSize.width, setActiveDetailDrawerWidth, setLiveDetailDrawerWidth, state.preview]);

  const displayView = displayItem
    ? describeInboxItem(
        latestClose ? { ...displayItem, facts: { ...displayItem.facts, pullRequest: displayPR } } : displayItem,
        t, locale, nowMs,
      )
    : displayPR ? describePullRequest(displayPR, t) : null;
  const directPR = activePR;
  const directURL = directPR && `https://github.com/${directPR.repository}/pull/${directPR.number}`;
  const closeDetail = useCallback(() => {
    if (inbox.store.selectedId) inbox.select(null);
    if (pullRequestViewer.store.active) pullRequestViewer.close();
  }, [inbox, pullRequestViewer]);
  const showHandoffPreview: ShowActionPreview | null =
    displayItem && displayView
      ? (trigger) => {
          const content = inboxHandoffContent(displayItem, displayView.title, t);
          return content ? previewInComposer(content, trigger) : undefined;
        }
      : null;
  const handoffPreview = useActionPreview(showHandoffPreview);
  const displayPreview = state.preview ?? retainedPreview;
  const reopenPreview = (mode: "inline" | "download") => {
    if (!displayPreview) return;
    if (displayPreview.quote) void inbox.openQuoteAttachment(displayPreview.itemId, displayPreview.quote, mode);
    else void inbox.openResourceAsset(displayPreview.itemId, displayPreview.asset, mode);
  };
  const previewImageUrl =
    (!displayPreview?.previewFailed && displayPreview?.previewUrl) || displayPreview?.url || "";

  const bodyRef = useRef<HTMLDivElement | null>(null);
  const detailContentRef = useRef<HTMLDivElement | null>(null);
  const lastSelectedIdRef = useRef<string | null>(null);
  const suppressCloseFocusRestoreRef = useRef(false);
  if (detailOpen) {
    lastSelectedIdRef.current = inboxContextId;
    suppressCloseFocusRestoreRef.current = false;
  }

  const detailDrawerRef = detailDrawerSize.drawerRef;
  const setDetailContentRef = useCallback(
    (node: HTMLDivElement | null) => {
      detailContentRef.current = node;
      detailDrawerRef(node);
    },
    [detailDrawerRef],
  );

  // Where the user was in each tab of this pull request, until it changes or gets another commit.
  // The files scroll in an area of their own, which remembers its place itself.
  const pullRequestVersion = activePRDetail?.detail?.headSha ?? "";
  const tabScrollRef = useRef<{ version: string; tops: Partial<Record<InboxPullRequestTab, number>> }>({
    version: "",
    tops: {},
  });
  useLayoutEffect(() => {
    tabScrollRef.current = { version: "", tops: {} };
  }, [drawerContentKey]);
  useLayoutEffect(() => {
    if (bodyRef.current) {
      const { version, tops } = tabScrollRef.current;
      bodyRef.current.scrollTop =
        pullRequestTab !== "files" && version === pullRequestVersion ? (tops[pullRequestTab] ?? 0) : 0;
    }
    // A new commit alone does not move what the user reads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drawerContentKey, pullRequestTab]);

  useLayoutEffect(() => {
    if (drawerContentKey) {
      setPullRequestTab(directPR?.initialTab ?? "summary");
      setFocusedCheckName(null);
    }
  }, [directPR, drawerContentKey]);

  const {
    copy: copyWithFeedback,
    isCopied: isCopyFeedbackActive,
    reset: resetCopyFeedback,
  } = useCopyFeedback();

  useEffect(() => {
    resetCopyFeedback();
  }, [drawerContentKey, resetCopyFeedback]);

  const copyToClipboard = useCallback(
    async (
      value: string,
      successMessage: string,
      anchor?: HTMLElement | null,
      failureMessage?: string,
    ): Promise<boolean> => {
      const trimmed = value.trim();
      if (!trimmed) return false;
      return copyWithFeedback(trimmed, {
        anchor,
        copiedLabel: successMessage,
        failedLabel: failureMessage,
        playSound: anchor == null,
      });
    },
    [copyWithFeedback],
  );

  const copyPrLink = useCallback((url: string, source: "origin" | "title") => {
    if (source === "title" && typeof window !== "undefined" && window.getSelection()?.toString().trim()) {
      return;
    }
    void copyWithFeedback(url, {
      key: source,
      copiedLabel: t("assistant.inbox.pullRequestDetail.linkCopied"),
      playSound: false,
    });
  }, [copyWithFeedback, t]);
  const originLinkCopied = isCopyFeedbackActive("origin");
  const titleLinkCopied = isCopyFeedbackActive("title");

  const activeNavId = selectedId ?? displayItem?.id ?? null;
  const lockedNavIdsRef = useRef<string[] | null>(null);
  const navItems = useMemo(() => {
    if (!selectedId) {
      lockedNavIdsRef.current = null;
      return navigableInboxItems(state.items, activeNavId);
    }
    const fresh = navigableInboxItems(state.items, activeNavId);
    if (lockedNavIdsRef.current === null || !lockedNavIdsRef.current.includes(selectedId)) {
      lockedNavIdsRef.current = fresh.some(item => item.id === selectedId)
        ? fresh.map(item => item.id)
        : null;
      return fresh;
    }
    const byId = new Map(state.items.map(item => [item.id, item]));
    const stabilized: InboxItem[] = [];
    for (const id of lockedNavIdsRef.current) {
      const item = byId.get(id);
      if (item) stabilized.push(item);
    }
    return stabilized;
  }, [activeNavId, selectedId, state.items]);
  const navIndex = useMemo(
    () => (activeNavId ? navItems.findIndex(item => item.id === activeNavId) : -1),
    [activeNavId, navItems],
  );
  const prCollection = prState.collection;
  const activePRKey = directPR?.key ?? null;
  const prCollectionIndex = useMemo(
    () =>
      activePRKey && prCollection.length > 1
        ? prCollection.findIndex(pr => `${pr.repository.toLowerCase()}#${pr.number}` === activePRKey)
        : -1,
    [activePRKey, prCollection],
  );
  const usingPRCollectionNav = Boolean(directPR && prCollection.length > 1 && prCollectionIndex >= 0);
  const effectiveNavIndex = usingPRCollectionNav ? prCollectionIndex : navIndex;
  const effectiveNavLength = usingPRCollectionNav ? prCollection.length : navItems.length;
  const hasNav = effectiveNavIndex >= 0 && effectiveNavLength > 1;
  const activeNavFolded = navItems[navIndex]?.folded ?? displayItem?.folded ?? false;
  const navIdentityKey = usingPRCollectionNav
    ? `pr:${prCollection.map(pr => `${pr.repository.toLowerCase()}#${pr.number}`).join(",")}`
    : `inbox:${state.itemState}:${activeNavFolded ? "later" : "latest"}`;
  const hasPrev = (usingPRCollectionNav || Boolean(selectedId)) && hasNav && effectiveNavIndex > 0;
  const hasNext =
    (usingPRCollectionNav || Boolean(selectedId)) && hasNav && effectiveNavIndex < effectiveNavLength - 1;

  const selectRelative = useCallback((delta: -1 | 1) => {
    if (usingPRCollectionNav) {
      const target = prCollection[prCollectionIndex + delta];
      if (!target) return;
      pullRequestViewer.open(target.repository, target.number, "summary", {
        collection: prCollection,
        fromLink: directPR?.fromLink,
      });
      return;
    }
    if (!selectedId || navIndex < 0) return;
    const target = navItems[navIndex + delta];
    if (target) inbox.select(target.id);
  }, [directPR?.fromLink, inbox, navIndex, navItems, prCollection, prCollectionIndex, pullRequestViewer, selectedId, usingPRCollectionNav]);

  const shortcuts = useShortcuts();
  useEffect(() => {
    if ((!selectedId && !usingPRCollectionNav) || state.preview || driveViewerOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || isImeKeyboardEvent(event)) return;
      if (isEditableEventTarget(event.target)) return;
      if (event.target instanceof HTMLElement) {
        const dialog = event.target.closest('[role="dialog"]');
        if (dialog && dialog.id !== detailDrawerId) return;
      }
      const action = shortcuts.action(event);
      const plain = !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey;
      if (plain && event.key === "ArrowUp") {
        if (!hasPrev) return;
        event.preventDefault();
        selectRelative(-1);
        return;
      }
      if (plain && event.key === "ArrowDown") {
        if (!hasNext) return;
        event.preventDefault();
        selectRelative(1);
        return;
      }
      if (action === "archiveItem") {
        if (!selectedItem || selectedItem.state === "archived") {
          return;
        }
        event.preventDefault();
        void inbox.archive(selectedItem.id, selectedItem.group?.groupKey);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    shortcuts,
    detailDrawerId,
    driveViewerOpen,
    hasNext,
    hasPrev,
    inbox,
    selectRelative,
    selectedItem,
    state.preview,
    selectedId,
    usingPRCollectionNav,
  ]);

  const handleSummaryLinkClick = useCallback(
    (href: string) => {
      const mention = parseRichTextMentionHref(href);
      if (mention) {
        if (mention.providerId === "agent-session" && mention.entityId) {
          suppressCloseFocusRestoreRef.current = true;
          closeDetail();
          void workbench.openById(mention.entityId);
          return;
        }
        if (mention.providerId === "drive-item" && mention.entityId) {
          driveViewer.openById(mention.entityId);
          return;
        }
        if (mention.providerId === "inbox-item" && mention.entityId) {
          inbox.select(mention.entityId);
          return;
        }
        if (mention.providerId === "automation" && mention.entityId) {
          suppressCloseFocusRestoreRef.current = true;
          closeDetail();
          void navigate(`/automations?automation=${encodeURIComponent(mention.entityId)}`);
          return;
        }
        if (mention.providerId === "web-preview") {
          try {
            const targetUrl = new URL(href).searchParams.get("url");
            const safe = targetUrl ? safeHttpsUrl(targetUrl) : null;
            if (safe) {
              if (openDesktopBrowserPanel(sidebar, sidebar.store.scopeKey, safe)) return;
              if (typeof window !== "undefined") window.open(safe, "_blank", "noopener,noreferrer");
            }
          } catch {
            // ignore malformed preview mention URL
          }
          return;
        }
        return;
      }
      const safe = safeHttpsUrl(href);
      if (!safe) return;
      if (openDesktopBrowserPanel(sidebar, sidebar.store.scopeKey, safe)) return;
      if (typeof window !== "undefined") window.open(safe, "_blank", "noopener,noreferrer");
    },
    [closeDetail, driveViewer, inbox, navigate, sidebar, workbench],
  );

  const openInBrowser = (url: string) => {
    if (openDesktopBrowserPanel(sidebar, sidebar.store.scopeKey, url)) return;
    if (typeof window !== "undefined") window.open(url, "_blank", "noopener,noreferrer");
  };

  const openAsset = (item: InboxItem, asset: InboxAsset, mode: "inline" | "download" = "inline") => {
    const trustedDocumentLocateText = (name: string, mimeType?: string): string | undefined => {
      const noteBody = item.facts.ownerNote?.body?.trim();
      if (!noteBody || !isSelectableDocumentFile(name, mimeType)) return undefined;
      return noteBody;
    };
    if (asset.type === "resource") {
      const name = asset.name || asset.label || t("assistant.inbox.previewFallbackName");
      const mimeType = asset.mimeType ?? "";
      if (mode === "inline" && !inbox.isImageAsset(name, mimeType)) {
        void inbox.markRead(item.id);
        const locateText = trustedDocumentLocateText(name, mimeType);
        driveViewer.openAttachment({
          attachmentId: `inbox:${item.id}:${asset.id}`,
          name,
          mimeType: mimeType || undefined,
          resolver: inbox.createAssetPreviewResolver(item.id, asset),
          saveSource: { kind: "inbox", itemId: item.id, assetId: asset.id },
          ...(locateText ? { locateText } : {}),
        });
        return;
      }
      void inbox.openResourceAsset(item.id, asset, mode);
      return;
    }
    if (asset.type === "external_link") {
      const safe = safeHttpsUrl(asset.url);
      if (safe) {
        const assetExcerpt = asset.excerpt?.trim() ?? "";
        const linkedPr = item.facts.ownerNote && assetExcerpt ? parseGitHubPullRequestUrl(safe) : null;
        if (linkedPr && pullRequestBridge && !new URL(safe).hash) {
          const location = parsePullRequestAssetLocation(asset.label, linkedPr.repository, linkedPr.number);
          const opened = pullRequestBridge.openPullRequest(
            linkedPr.repository,
            linkedPr.number,
            linkedPr.tab,
            {
              externalUrl: safe,
              locate: {
                text: assetExcerpt,
                ...(location ? { location } : {}),
              },
            },
          );
          if (opened) return;
        }
        openInNativeAppOr(safe, () => openInBrowser(safe));
      }
      return;
    }
    if (asset.type === "drive_item") {
      if (asset.driveItemId) {
        void inbox.markRead(item.id);
        const name = asset.name || asset.label || "";
        const locateText =
          asset.driveItemKind !== "folder" ? trustedDocumentLocateText(name, asset.mimeType) : undefined;
        driveViewer.openById(asset.driveItemId, undefined, locateText ? { locateText } : undefined);
      } else {
        suppressCloseFocusRestoreRef.current = true;
        closeDetail();
        workbench.navigate("assets");
      }
      return;
    }
    if (asset.type === "entity" && asset.entityId) {
      suppressCloseFocusRestoreRef.current = true;
      closeDetail();
      if (asset.entityKind === "thread") {
        void workbench.openById(asset.entityId);
      } else if (asset.entityKind === "workspace") {
        void workbench.restoreLocation({ surface: "workspaces", computerId: asset.entityId, tab: "status" });
      } else if (asset.entityKind === "automation") {
        void navigate(`/automations?automation=${encodeURIComponent(asset.entityId)}`);
      }
    }
  };

  const handleSavePullRequestExcerpt = useCallback(
    (captured: CapturedPullRequestQuote, pullRequest: QuotedPullRequest) => {
      const note = buildPullRequestInboxNote(pullRequest, captured);
      if (!note) return false;
      playUiSound("tick", { volume: 0.65 });
      void inbox.createNote(note).then((saved) => {
        if (!saved) return;
        toast.success(t("agent.conversation.savedToInboxToast"), {
          action: {
            label: t("common.actions.view"),
            onClick: () => inbox.select(saved.id),
          },
        });
      });
      return true;
    },
    [inbox, t],
  );

  const relativeTitle = (delta: -1 | 1): string => {
    if (usingPRCollectionNav) {
      const target = prCollection[prCollectionIndex + delta];
      return target ? target.title || `${target.repository}#${target.number}` : "";
    }
    const target = navItems[navIndex + delta];
    return target ? describeInboxItem(target, t, locale, nowMs).title : "";
  };

  const navControls = hasNav ? (
    <InboxDetailNav
      index={effectiveNavIndex}
      length={effectiveNavLength}
      identityKey={navIdentityKey}
      hasPrev={hasPrev}
      hasNext={hasNext}
      titleOf={relativeTitle}
      onPreload={delta => {
        if (usingPRCollectionNav || !selectedId || navIndex < 0) return;
        const target = navItems[navIndex + delta];
        // PR detail reads can reconcile the Inbox on the server. Leave those to explicit opens.
        if (target && !target.facts.pullRequest) inbox.preloadItem(target.id);
      }}
      onSelect={selectRelative}
    />
  ) : null;

  const pinSplitButton = canPinSplit ? (
    <QuickTooltip label={t(detailDrawerPinned ? "assistant.inbox.unpinSplit" : "assistant.inbox.pinSplit")}>
      <BareIconButton
        aria-label={t(detailDrawerPinned ? "assistant.inbox.unpinSplit" : "assistant.inbox.pinSplit")}
        aria-pressed={detailDrawerPinned}
        title=""
        className={
          detailDrawerPinned
            ? "rounded-full bg-[var(--nav-active-bg)] text-[var(--text-primary-strong,var(--text-primary))] hover:bg-[var(--nav-active-bg)]"
            : undefined
        }
        onClick={toggleDetailDrawerPinned}
      >
        <SplitDockLinedIcon aria-hidden size={15} />
      </BareIconButton>
    </QuickTooltip>
  ) : null;

  const closeButton = (
    <QuickTooltip label={t("common.actions.collapse")}>
      <DrawerClose asChild>
        <BareIconButton
          aria-label={t("assistant.layout.collapseRail", { label: t("assistant.inbox.title") })}
          title=""
        >
          <CollapseLinedIcon aria-hidden size={15} />
        </BareIconButton>
      </DrawerClose>
    </QuickTooltip>
  );

  return <>
    <Drawer
      direction="right"
      modal={false}
      handleOnly
      open={detailOpen}
      onOpenChange={open => { if (!open) closeDetail(); }}
      onAnimationEnd={open => { if (!open && !detailOpen) setRetainedItem(null); }}
    >
      <DrawerContent
        ref={setDetailContentRef}
        id={detailDrawerId}
        tabIndex={-1}
        withOverlay={false}
        data-split-mode={detailSplitDocked ? "true" : undefined}
        data-split-edge={detailSplitEdge ? "true" : undefined}
        className="dokod-inbox-detail-drawer"
        portalContainer={detailSplitDocked && detailSplitSlot ? detailSplitSlot : undefined}
        style={{ "--drawer-width": `${detailDrawerSize.width}px` } as CSSProperties}
        onEscapeKeyDown={(event) => {
          if (driveViewerOpen || document.querySelector(".drive-lightbox-shell")) {
            event.preventDefault();
          }
        }}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          detailContentRef.current?.focus({ preventScroll: true });
        }}
        onCloseAutoFocus={(event) => {
          if (suppressCloseFocusRestoreRef.current) {
            suppressCloseFocusRestoreRef.current = false;
            event.preventDefault();
            return;
          }
          const lastId = lastSelectedIdRef.current;
          if (!lastId || typeof document === "undefined") return;
          const card = document.querySelector<HTMLElement>(
            `[data-inbox-item-id="${CSS.escape(lastId)}"]`,
          );
          if (card) {
            event.preventDefault();
            card.focus({ preventScroll: true });
          }
        }}
      >
        <ResizableDrawerHandle
          className="dokod-drawer-resize-handle"
          label={t("assistant.inbox.title")}
          controls={detailDrawerId}
          resizing={detailDrawerSize.resizing}
          width={detailDrawerSize.width}
          minWidth={detailDrawerSize.minWidth}
          maxWidth={detailDrawerSize.maxWidth}
          onToggle={closeDetail}
          onDragCollapse={() => {
            detailDrawerSize.onResizeCancel();
            closeDetail();
          }}
          onResizeStart={detailDrawerSize.onResizeStart}
          onResize={detailDrawerSize.onResize}
          onResizeEnd={detailDrawerSize.onResizeEnd}
          onResetWidth={detailDrawerSize.onResetWidth}
        />
        {displayView ? (() => {
          const item = displayItem;
          const meta = item && originMeta(item, t);
          const view = displayView;
          const prDetail = activePRDetail;
          const detailPR = prDetail?.detail?.pullRequest;
          const pr = view.pullRequest
            ? {
                ...view.pullRequest,
                headBranch: detailPR?.headBranch?.trim() || view.pullRequest.headBranch,
                baseBranch: detailPR?.baseBranch?.trim() || view.pullRequest.baseBranch,
              }
            : undefined;
          const prCopyBranch = pr?.headBranch || pr?.baseBranch || "";
          const prView = pr && prRequestKey && { id: detailDrawerId, pr, detail: prDetail?.detail, tab: pullRequestTab };
          const prStatus = prDetail?.status ?? "loading";
          const diagnostic = pr ? summarizePullRequestState(displayPR, prDetail?.detail) : null;
          const knownPR = detailPR ?? displayPR ?? directPR;
          const prRef = knownPR ? pullRequestRefKey(knownPR.repository, knownPR.number) : "";
          const writing = prState.writingRefs.includes(prRef);
          const createdRevert = prState.createdReverts[prRef];
          const prTimestamp = item?.displayAt ?? displayPR?.updatedAt ?? displayPR?.mergedAt ?? displayPR?.closedAt;
          const displayTime = item
            ? formatInboxTime(item.displayAt, nowMs, t, locale, {
                allowUpcoming: inboxItemAllowsUpcomingTime(item),
              })
            : prTimestamp
              ? formatInboxTime(prTimestamp, nowMs, t, locale)
              : null;
          const isArchived = item?.state === "archived";
          const showRelated = !pr || pullRequestTab === "summary";
          const chat = view.chat;
          const mail = view.mail;
          const calendar = view.calendar;
          const isConflict = Boolean(calendar?.kind === "conflict" && calendar.slots && calendar.slots.length > 0);
          const primaryLink =
            view.assets.find(
              asset => asset.type === "external_link" && asset.id === INBOX_ORIGIN_ASSET_ID && Boolean(safeHttpsUrl(asset.url)),
            ) ?? null;
          const prUrl = safeHttpsUrl(detailPR?.url) || safeHttpsUrl(primaryLink?.url) || directURL || undefined;
          const prBranchUrl = pullRequestBranchURL(
            prCopyBranch,
            [detailPR?.url, prUrl],
            detailPR?.repository || pr?.repository,
          );
          const detailAssets = view.assets.filter(asset => {
            if (isConflict && (asset.id === INBOX_ORIGIN_ASSET_ID || asset.id === INBOX_ORIGIN_OTHER_ASSET_ID) && !asset.excerpt) {
              return false;
            }
            if (primaryLink && asset.id === primaryLink.id && !asset.excerpt) {
              return false;
            }
            return true;
          });
          const chatContextMessages = item?.facts.chatMessage?.contextMessages ?? [];
          const hasChatTimeline = chatContextMessages.length >= 2 ||
            chatContextMessages.some(message => message.parts?.some(part => part.imageAssetId));
          const ownerNote = item?.facts.ownerNote;
          const ownerQuote = ownerNote?.quote;
          const canEditOwnerNoteBody = Boolean(item && ownerNote && !isArchived);
          const showBodySummary = Boolean(
            view.summary && !pr && !calendar && !hasChatTimeline && !canEditOwnerNoteBody && !ownerQuote,
          );
          const showAssets = item && showRelated && detailAssets.length > 0;
          const hasBody = Boolean(
            prView ||
              isConflict ||
              hasChatTimeline ||
              showBodySummary ||
              ownerQuote ||
              canEditOwnerNoteBody ||
              (item?.group && showRelated) ||
              showAssets,
          );
          const isPullRequestFilesLayout = Boolean(prView && prRequestKey && diagnostic && pullRequestTab === "files");
          const guestNote = item?.facts.guestNote;
          const openQuoteAttachment = (attachment: InboxQuoteAttachment, mode: "inline" | "download") => {
            if (!item) return;
            const name = attachment.name || t("assistant.inbox.previewFallbackName");
            const mimeType = attachment.mimeType ?? "";
            if (mode === "inline" && !inbox.isImageAsset(name, mimeType)) {
              driveViewer.openAttachment({
                attachmentId: `inbox-quote-att:${attachment.id}`,
                name,
                mimeType: mimeType || undefined,
                resolver: inbox.createQuoteAttachmentPreviewResolver(attachment),
                saveSource: { kind: "attachment", id: attachment.id },
              });
              return;
            }
            void inbox.openQuoteAttachment(item.id, attachment, mode);
          };
          const locateQuoteSource = () => {
            suppressCloseFocusRestoreRef.current = true;
            locateInboxQuoteSource(item, { inbox, workbench, onOpenRouterThread });
          };

          const jumpToPullRequestTab = (nextTab: InboxPullRequestTab) => {
            setPullRequestTab(nextTab);
            document.getElementById(`${detailDrawerId}-tab-${nextTab}`)?.focus();
          };

          const triggerPullRequestHandoff = (
            promptBuilder?: (reference: string) => string,
            options?: { readonly dismissRightPane?: boolean },
          ) => {
            if (options?.dismissRightPane !== false) {
              suppressCloseFocusRestoreRef.current = true;
              closeDetail();
            }
            if (item) {
              onHandoff(item, view.title, promptBuilder, options);
            } else if (prUrl) {
              onPullRequestHandoff(prUrl, promptBuilder ? promptBuilder(prUrl) : undefined, options);
            }
          };

          // Opened from Inbox or a conversation link, the pull request stays readable beside the
          // conversation while the request is typed. Floating over it, it would cover the composer.
          const keepOpenOnHandoff = detailSplitDocked && Boolean(state.selectedId || directPR?.sourceInboxItemId || directPR?.fromLink);
          const handOffFromFooter = (promptBuilder?: (reference: string) => string) =>
            triggerPullRequestHandoff(promptBuilder, { dismissRightPane: !keepOpenOnHandoff });

          const previewPullRequestHandoff = (promptBuilder: (reference: string) => string): ShowActionPreview => trigger => {
            const content = item
              ? inboxHandoffContent(item, view.title, t, promptBuilder)
              : prUrl ? { kind: "prompt" as const, text: promptBuilder(prUrl) } : null;
            return content ? previewInComposer(content, trigger) : undefined;
          };

          const buildConflictPrompt = (reference: string) =>
            pr?.headBranch && pr?.baseBranch
              ? t("assistant.inbox.pullRequestDetail.conflictHandoffPromptWithBranches", {
                  reference,
                  head: pr.headBranch,
                  base: pr.baseBranch,
                })
              : t("assistant.inbox.pullRequestDetail.conflictHandoffPrompt", { reference });

          const buildChecksPrompt = (reference: string) => {
            const failedNames = diagnostic?.failedChecks.map(check => check.name).filter(Boolean) ?? [];
            return failedNames.length > 0
              ? t("assistant.inbox.pullRequestDetail.checksHandoffPromptWithNames", {
                  reference,
                  checks: failedNames.join(t("assistant.inbox.listSeparator")),
                })
              : t("assistant.inbox.pullRequestDetail.checksHandoffPrompt", { reference });
          };

          const buildSingleCheckPrompt = (check: InboxPullRequestCheck) => (reference: string) =>
            t("assistant.inbox.pullRequestDetail.singleCheckHandoffPrompt", {
              reference,
              name: check.name,
            });

          return <>
            <DrawerHeader className="dokod-inbox-detail-header" data-empty-body={!hasBody || undefined} data-pr-header={pr ? "true" : undefined}>
              <div className="dokod-inbox-detail-header-row">
                <div className="dokod-inbox-detail-header-meta">
                  {pr ? (
                    prUrl ? (
                      <QuickTooltip
                        label={
                          originLinkCopied
                            ? t("assistant.inbox.pullRequestDetail.linkCopied")
                            : `${pr.target} (${t("assistant.inbox.pullRequestDetail.copyPrLink")})`
                        }
                      >
                        <button
                          type="button"
                          className="dokod-inbox-pr-origin dokod-inbox-pr-origin--copyable"
                          data-pr-state={pr.glyph}
                          data-copied={originLinkCopied || undefined}
                          aria-label={
                            originLinkCopied
                              ? t("assistant.inbox.pullRequestDetail.linkCopied")
                              : `${pr.target} (${t("assistant.inbox.pullRequestDetail.copyPrLink")})`
                          }
                          onClick={() => copyPrLink(prUrl, "origin")}
                        >
                          {pullRequestGlyphIcon(pr.glyph, 14)}
                          <PullRequestTarget pr={pr} />
                          <span className="dokod-inbox-pr-origin-copy" aria-hidden="true">
                            <CopyStateIcon
                              copied={originLinkCopied}
                              idleIcon={<CopyIcon size={11} />}
                              copiedIcon={<CheckIcon size={11} />}
                            />
                          </span>
                        </button>
                      </QuickTooltip>
                    ) : (
                      <OverflowTooltip label={pr.target} targetSelector=".dokod-inbox-pr-repo">
                        <span className="dokod-inbox-pr-origin" data-pr-state={pr.glyph}>
                          {pullRequestGlyphIcon(pr.glyph, 14)}
                          <PullRequestTarget pr={pr} />
                        </span>
                      </OverflowTooltip>
                    )
                  ) : meta ? (
                    <span className="dokod-inbox-origin" data-tone={meta.tone}>
                      {meta.icon}
                      <span>{meta.label}</span>
                    </span>
                  ) : null}
                  {!pr && view.badge ? <span className="dokod-inbox-badge" data-tone={view.badge.tone || undefined}>{view.badge.label}</span> : null}
                  {displayTime?.label ? (
                    <QuickTooltip label={displayTime.full}>
                      <time
                        className={displayTime.upcoming ? "dokod-inbox-time dokod-inbox-time--upcoming" : "dokod-inbox-time"}
                        dateTime={prTimestamp}
                      >
                        {displayTime.label}
                      </time>
                    </QuickTooltip>
                  ) : null}
                </div>
                {pr && prRequestKey ? (
                  <BareIconButton
                    aria-label={t("assistant.inbox.pullRequestDetail.refresh")}
                    title=""
                    className="-ml-1"
                    disabled={prStatus === "loading" || writing}
                    onClick={() => pullRequestViewer.refresh(prRequestKey, true)}
                  >
                    <RefreshIcon
                      aria-hidden
                      size={15}
                      className={prDetail?.status === "loading" && prDetail.manual ? "animate-spin motion-reduce:animate-none" : undefined}
                    />
                  </BareIconButton>
                ) : null}
                <div className="dokod-inbox-detail-header-tools">
                  {navControls}
                  {pr && prRequestKey ? (
                    <InboxPullRequestMenu
                      key={prRequestKey}
                      item={item}
                      pr={pr}
                      detail={prDetail?.detail}
                      prUrl={prUrl}
                      isArchived={Boolean(isArchived)}
                      writing={writing}
                      createdRevert={createdRevert}
                      status={prStatus}
                      onTogglePin={() => {
                        if (item) void inbox.setPinned(item);
                      }}
                      onCopyLink={url => void copyToClipboard(url, t("assistant.inbox.pullRequestDetail.linkCopied"))}
                      onCopyBranch={branch =>
                        void copyToClipboard(
                          branch,
                          t("assistant.inbox.pullRequestDetail.branchCopied"),
                          null,
                          t("assistant.tasksRail.toast.branchCopyFailed"),
                        )
                      }
                      onClosePullRequest={() => pullRequestViewer.closePullRequest(prRequestKey)}
                      onRevertPullRequest={() => pullRequestViewer.revertPullRequest(prRequestKey)}
                    />
                  ) : null}
                  {hasNav || (pr && prRequestKey) ? (
                    <span aria-hidden className="mx-0.5 h-4 w-px bg-[var(--border-1)]" />
                  ) : null}
                  {pinSplitButton}
                  {closeButton}
                </div>
              </div>
              {chat?.isGroup ? (
                <DrawerTitle className="dokod-inbox-detail-title dokod-inbox-detail-title--with-lead">
                  <span className="dokod-inbox-group-glyph dokod-inbox-group-glyph--lg" aria-hidden="true">
                    <GroupLinedIcon size={15} />
                  </span>
                  <span>{view.title}</span>
                </DrawerTitle>
              ) : chat?.isDirect ? (
                <DrawerTitle className="dokod-inbox-detail-title dokod-inbox-detail-title--with-lead">
                  <InboxPersonAvatar name={view.title} avatarUrl={chat.senderAvatarUrl} size={20} />
                  <span>{view.title}</span>
                </DrawerTitle>
              ) : (
                <DrawerTitle className={guestNote && !guestNote.title ? "sr-only" : "dokod-inbox-detail-title"}>{view.title}</DrawerTitle>
              )}
              {pr && prRequestKey ? (
                <div className="dokod-inbox-pr-identity-meta">
                  <span className="dokod-inbox-pr-state-badge" data-pr-state={pr.glyph}>
                    {t(`assistant.inbox.cards.pullRequest.badges.${pr.glyph}`)}
                  </span>
                  {pr.authorLogin ? (
                    <span className="dokod-inbox-pr-detail-author">
                      <InboxPersonAvatar
                        name={pr.authorLogin}
                        avatarUrl={githubAvatarUrl(pr.authorLogin)}
                        size={16}
                      />
                      <span>@{pr.authorLogin}</span>
                    </span>
                  ) : null}
                  {pr.headBranch || pr.baseBranch ? (
                    <PullRequestBranches
                      headBranch={pr.headBranch}
                      baseBranch={pr.baseBranch}
                      copyTooltip={
                        prBranchUrl
                          ? (prCopyBranch
                              ? t("assistant.inbox.pullRequestDetail.copyBranchLinkWithBranch", { branch: prCopyBranch })
                              : t("assistant.inbox.pullRequestDetail.copyBranchLink"))
                          : (prCopyBranch
                              ? t("assistant.tasksRail.peek.copyBranchWithName", { branch: prCopyBranch })
                              : t("assistant.inbox.pullRequestDetail.copyBranchHint"))
                      }
                      copiedTooltip={t(
                        prBranchUrl
                          ? "assistant.inbox.pullRequestDetail.branchLinkCopied"
                          : "assistant.inbox.pullRequestDetail.branchCopied",
                      )}
                      onCopy={(branch, anchor) => {
                        const branchUrl = pullRequestBranchURL(
                          branch,
                          [detailPR?.url, prUrl],
                          detailPR?.repository || pr?.repository,
                        );
                        return copyToClipboard(
                          branchUrl || branch,
                          t(
                            branchUrl
                              ? "assistant.inbox.pullRequestDetail.branchLinkCopied"
                              : "assistant.inbox.pullRequestDetail.branchCopied",
                          ),
                          anchor,
                          t(
                            branchUrl
                              ? "assistant.inbox.pullRequestDetail.branchLinkCopyFailed"
                              : "assistant.tasksRail.toast.branchCopyFailed",
                          ),
                        );
                      }}
                    />
                  ) : null}
                  {pr.diff ? (
                    <PullRequestDiffStat
                      diff={pr.diff}
                      identityKey={prRequestKey ?? item?.id}
                      files={pr.diff.changedFiles ? {
                        label: t("assistant.inbox.cards.pullRequest.filesChanged", { count: pr.diff.changedFiles }),
                        onSelect: () => jumpToPullRequestTab("files"),
                      } : undefined}
                    />
                  ) : null}
                </div>
              ) : mail ? (
                <div className="dokod-inbox-detail-actor">
                  <InboxPersonAvatar name={mail.senderName} size={18} />
                  <span className="dokod-inbox-detail-actor-name">{mail.senderName}</span>
                  {mail.senderEmail ? (
                    <span className="dokod-inbox-detail-actor-email">{mail.senderEmail}</span>
                  ) : null}
                </div>
              ) : chat && view.speaker ? (
                <div className="dokod-inbox-detail-actor">
                  <InboxPersonAvatar name={view.speaker} avatarUrl={chat.senderAvatarUrl} size={18} />
                  <span className="dokod-inbox-detail-actor-name">{view.speaker}</span>
                </div>
              ) : calendar?.kind === "invitation" && calendar.primaryTime ? (
                <div className="dokod-inbox-calendar-schedule">
                  <RecentLinedIcon aria-hidden size={13} className="dokod-inbox-calendar-schedule-icon" />
                  <span className="dokod-inbox-calendar-schedule-time">{calendar.primaryTime}</span>
                  {calendar.duration ? <span className="dokod-inbox-calendar-duration">{calendar.duration}</span> : null}
                </div>
              ) : view.subtitle ? (
                <p className="m-0 mt-1 type-meta text-[var(--text-secondary)]">{view.subtitle}</p>
              ) : null}
              <DrawerDescription className="sr-only">{t("assistant.inbox.detailDescriptionSr")}</DrawerDescription>
            </DrawerHeader>

            {prView ? (
              <InboxPullRequestTabs
                {...prView}
                onTabChange={nextTab => {
                  setPullRequestTab(nextTab);
                  if (nextTab !== "checks") setFocusedCheckName(null);
                }}
              />
            ) : null}

            {hasBody && <div
              ref={bodyRef}
              className="dokod-inbox-detail-body"
              data-pr-files-layout={isPullRequestFilesLayout ? "true" : undefined}
              onScroll={(event) => {
                if (!prView) return;
                if (tabScrollRef.current.version !== pullRequestVersion) {
                  tabScrollRef.current = { version: pullRequestVersion, tops: {} };
                }
                tabScrollRef.current.tops[pullRequestTab] = event.currentTarget.scrollTop;
              }}
              data-quote-selection-bounds={isPullRequestFilesLayout ? undefined : "true"}
            >
              {prView && prRequestKey && diagnostic ? (
                <InboxPullRequestDetail
                  key={prRequestKey}
                  {...prView}
                  rawPr={displayPR}
                  summary={view.summary}
                  diagnostic={diagnostic}
                  status={prStatus}
                  requestKey={prRequestKey}
                  errorReason={prErrorReason}
                  url={prUrl}
                  filesUrl={pullRequestTab === "files" ? pullRequestFilesURL(prUrl) : undefined}
                  focusedCheckName={focusedCheckName}
                  onOpenFiles={() => jumpToPullRequestTab("files")}
                  onOpenChecks={() => jumpToPullRequestTab("checks")}
                  onInspectCheck={checkName => {
                    setFocusedCheckName(checkName);
                    jumpToPullRequestTab("checks");
                  }}
                  onTroubleshootCheck={check => triggerPullRequestHandoff(buildSingleCheckPrompt(check))}
                  troubleshootCheckPreview={check => previewPullRequestHandoff(buildSingleCheckPrompt(check))}
                  quoteTarget={pullRequestQuoteTarget}
                  onSaveExcerptToInbox={handleSavePullRequestExcerpt}
                  locate={directPR?.locate}
                  locateRevision={directPR?.locateRevision}
                  locateTab={
                    directPR?.initialTab === "files" || directPR?.initialTab === "summary"
                      ? directPR.initialTab
                      : undefined
                  }
                />
              ) : null}
              {isConflict ? (
                <div className="dokod-inbox-detail-conflict-list">
                  {calendar?.slots?.map((slot, idx) => {
                    const safeSlotUrl = safeHttpsUrl(slot.url);
                    return (
                      <div key={`${slot.title}-${idx}`} className="dokod-inbox-detail-conflict-card">
                        <div className="dokod-inbox-detail-conflict-main">
                          <p className="dokod-inbox-detail-conflict-title">{slot.title}</p>
                          {slot.timeRange ? (
                            <div className="dokod-inbox-calendar-schedule">
                              <RecentLinedIcon aria-hidden size={12.5} className="dokod-inbox-calendar-schedule-icon" />
                              <span className="dokod-inbox-calendar-schedule-time">{slot.timeRange}</span>
                              {slot.duration ? <span className="dokod-inbox-calendar-duration">{slot.duration}</span> : null}
                            </div>
                          ) : null}
                        </div>
                        {safeSlotUrl ? (
                          <Button
                            size="xs"
                            variant="outline"
                            onClick={() => {
                              if (openDesktopBrowserPanel(sidebar, sidebar.store.scopeKey, safeSlotUrl)) return;
                              if (typeof window !== "undefined") window.open(safeSlotUrl, "_blank", "noopener,noreferrer");
                            }}
                          >
                            <OpenLinkLinedIcon aria-hidden size={13} />
                            {t("assistant.inbox.openAsset")}
                          </Button>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              ) : null}

              {item && hasChatTimeline ? (
                <ChatTimeline
                  itemId={item.id}
                  messages={chatContextMessages}
                  previews={state.chatImages?.itemId === item.id ? state.chatImages.previews : undefined}
                  onOpenImage={assetId => void inbox.openResourceAsset(item.id, {
                    id: assetId,
                    type: "resource",
                    mimeType: "image/*",
                  }, "inline")}
                  nowMs={nowMs}
                  locale={locale}
                  selfLabel={t("assistant.conversation.selfFallbackName")}
                />
              ) : null}

              {showBodySummary ? (
                chat ? (
                  <p className="dokod-inbox-detail-summary">
                    <InboxChatText text={view.summary} />
                  </p>
                ) : (
                  <div className="dokod-inbox-detail-summary dokod-inbox-detail-summary--markdown">
                    <AgentMessageMarkdown
                      content={view.summary}
                      onLinkClick={handleSummaryLinkClick}
                    />
                  </div>
                )
              ) : null}

              {item && ownerQuote ? (() => {
                const quoteTime = ownerQuote.messageCreatedAt
                  ? formatInboxTime(ownerQuote.messageCreatedAt, nowMs, t, locale)
                  : null;
                const quoteRoleLabel =
                  ownerQuote.role === "assistant"
                    ? t("assistant.inbox.quoteRoleAssistant")
                    : t("assistant.inbox.quoteRoleMessage");
                const quoteAttachments = ownerQuote.attachments ?? [];
                return (
                  <section className="dokod-inbox-quote-card" aria-label={t("assistant.inbox.quoteSectionAria")}>
                    <div className="dokod-inbox-quote-header">
                      <div className="dokod-inbox-quote-meta">
                        <span className="dokod-inbox-quote-role">{quoteRoleLabel}</span>
                        {quoteTime?.label ? (
                          <QuickTooltip label={quoteTime.full} disabled={!quoteTime.full}>
                            <time className="dokod-inbox-time" dateTime={ownerQuote.messageCreatedAt}>
                              {quoteTime.label}
                            </time>
                          </QuickTooltip>
                        ) : null}
                      </div>
                      {inboxQuoteSource(item) ? (
                        <Button
                          type="button"
                          size="xs"
                          variant="ghost"
                          className="dokod-inbox-quote-locate-btn"
                          onClick={locateQuoteSource}
                        >
                          <LocateCrosshairLinedIcon aria-hidden size={13} />
                          <span>{t("assistant.inbox.locateOriginalMessage")}</span>
                        </Button>
                      ) : null}
                    </div>
                    {ownerQuote.text ? (
                      ownerQuote.scope === "message" ? (
                        <div className="dokod-inbox-quote-body dokod-inbox-detail-summary--markdown">
                          <AgentMarkdownWorkspaceFileContext.Provider
                            value={{
                              threadId: item.originThreadId || "",
                              runId: item.originRunId || undefined,
                            }}
                          >
                            <AgentMessageMarkdown
                              content={ownerQuote.text}
                              onLinkClick={handleSummaryLinkClick}
                            />
                          </AgentMarkdownWorkspaceFileContext.Provider>
                        </div>
                      ) : (
                        <p className="dokod-inbox-quote-excerpt">{ownerQuote.text}</p>
                      )
                    ) : null}
                    {ownerQuote.truncated ? (
                      <p className="dokod-inbox-quote-truncated">
                        {t("assistant.inbox.quoteTruncatedHint")}
                      </p>
                    ) : null}
                    {quoteAttachments.length > 0 ? (
                      <div className="dokod-inbox-detail-asset-list">
                        {quoteAttachments.map((att) => {
                          const name = att.name || t("assistant.inbox.previewFallbackName");
                          const isImage = att.mimeType?.startsWith("image/");
                          const busyInline = state.assetBusyKey === `quote:${item.id}:${att.id}:inline`;
                          const busyDownload = state.assetBusyKey === `quote:${item.id}:${att.id}:download`;
                          return (
                            <div key={att.id} className="dokod-inbox-detail-asset">
                              <div className="dokod-inbox-detail-asset-main">
                                <span className="dokod-inbox-detail-asset-icon">
                                  {isImage ? <ImageFileIcon aria-hidden size={12} /> : <FileIcon aria-hidden size={12} />}
                                </span>
                                <div className="min-w-0 flex-1">
                                  <p className="dokod-inbox-detail-asset-name">{name}</p>
                                  {att.mimeType ? (
                                    <p className="dokod-inbox-detail-asset-meta">{att.mimeType}</p>
                                  ) : null}
                                </div>
                              </div>
                              <div className="dokod-inbox-detail-asset-actions">
                                <DriveSaveAction input={{ kind: "attachment", id: att.id }} />
                                <Button
                                  size="xs"
                                  variant="outline"
                                  disabled={busyInline}
                                  onClick={() => openQuoteAttachment(att, "inline")}
                                >
                                  <OpenLinkLinedIcon aria-hidden size={13} />
                                  {t("assistant.inbox.viewAsset")}
                                </Button>
                                <Button
                                  size="xs"
                                  variant="outline"
                                  disabled={busyDownload}
                                  onClick={() => openQuoteAttachment(att, "download")}
                                >
                                  <DownloadIcon aria-hidden size={13} />
                                  {t("assistant.inbox.downloadAsset")}
                                </Button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    ) : null}
                  </section>
                );
              })() : null}

              {canEditOwnerNoteBody && item && ownerNote ? (
                <OwnerNoteRemarkInput
                  key={item.id}
                  itemId={item.id}
                  savedBody={ownerNote.body ?? ""}
                  onSave={(nextBody) => inbox.updateNoteBody(item.id, nextBody)}
                />
              ) : isArchived && ownerQuote && ownerNote?.body ? (
                <p className="dokod-inbox-note-remark-readonly">{ownerNote.body}</p>
              ) : null}

              {item?.group && showRelated ? (
                <section className="dokod-inbox-detail-assets">
                  <h4 className="dokod-inbox-detail-section-title">{t("assistant.inbox.groupMembers")}</h4>
                  {item.group.members ? (
                    <ul className="dokod-inbox-detail-asset-list m-0 list-none p-0">
                      {item.group.members.map(member => {
                        const memberMeta = originMeta(member, t);
                        const memberView = describeInboxItem(member, t, locale, nowMs);
                        const link = memberView.assets.find(asset => asset.id === INBOX_ORIGIN_ASSET_ID);
                        const time = formatInboxTime(member.displayAt, nowMs, t, locale, {
                          allowUpcoming: inboxItemAllowsUpcomingTime(member),
                        });
                        return (
                          <li key={member.id} className="dokod-inbox-detail-asset dokod-inbox-detail-member">
                            <div className="dokod-inbox-detail-asset-main">
                              <span className="dokod-inbox-detail-asset-icon">{memberMeta.icon}</span>
                              <div className="min-w-0 flex-1">
                                <p className="dokod-inbox-detail-asset-name">{memberView.title}</p>
                                <p className="dokod-inbox-detail-asset-meta flex flex-wrap gap-x-2">
                                  <span>{memberMeta.label}</span>
                                  <QuickTooltip label={time.full}>
                                    <time dateTime={member.displayAt}>{time.label}</time>
                                  </QuickTooltip>
                                </p>
                              </div>
                            </div>
                            {link && safeHttpsUrl(link.url) ? (
                              <Button size="xs" variant="outline" onClick={() => openAsset(member, link, "inline")}>
                                <OpenLinkLinedIcon aria-hidden size={13} />
                                {t("assistant.inbox.openAsset")}
                              </Button>
                            ) : null}
                          </li>
                        );
                      })}
                    </ul>
                  ) : selectedEntry?.status === "error" ? (
                    <WorkbenchError
                      scene="mail"
                      title={t("assistant.inbox.errors.loadFailed")}
                      onRetry={() => inbox.select(item.id)}
                    />
                  ) : (
                    <ListLoadingSkeleton label={t("assistant.inbox.loading")} rows={2} />
                  )}
                </section>
              ) : null}

              {item && showAssets ? <section className="dokod-inbox-detail-assets" aria-label={t("assistant.inbox.relatedContent")}>
                <h4 className="dokod-inbox-detail-section-title">{t("assistant.inbox.relatedContent")}</h4>
                <div className="dokod-inbox-detail-asset-list">
                  {detailAssets.map(asset => {
                    // Links, folders and entities also report 0; only an uploaded file is known to be empty.
                    const size = asset.sizeBytes === "0" && asset.type !== "resource" ? "" : formatFileSize(asset.sizeBytes);
                    const busyInline = state.assetBusyKey === `${item.id}:${asset.id}:inline`;
                    const busyDownload = state.assetBusyKey === `${item.id}:${asset.id}:download`;
                    return (
                      <div key={asset.id} className="dokod-inbox-detail-asset">
                        <div className="dokod-inbox-detail-asset-main">
                          <span className="dokod-inbox-detail-asset-icon">{assetIcon(asset)}</span>
                          <div className="min-w-0 flex-1">
                            <p className="dokod-inbox-detail-asset-name">{assetLabel(asset, t)}</p>
                            {asset.excerpt && asset.excerpt.trim() !== view.summary.trim() ? (
                              <p className="dokod-inbox-detail-asset-excerpt">
                                {asset.excerpt.includes("](")
                                  ? stripMarkdownForPlainText(asset.excerpt, { stripFencedCode: false }) || asset.excerpt
                                  : asset.excerpt}
                              </p>
                            ) : null}
                            {size || asset.mimeType ? <p className="dokod-inbox-detail-asset-meta">{[asset.mimeType, size].filter(Boolean).join(", ")}</p> : null}
                          </div>
                        </div>
                        <div className="dokod-inbox-detail-asset-actions">
                          {asset.type === "resource" ? <DriveSaveAction input={{ kind: "inbox", itemId: item.id, assetId: asset.id }} /> : null}
                          <Button
                            size="xs"
                            variant="outline"
                            disabled={busyInline}
                            onPointerEnter={() => {
                              if (asset.type === "resource") {
                                inbox.prefetchResourceAsset(item.id, asset, "intent");
                              } else if (asset.type === "drive_item" && asset.driveItemId) {
                                driveViewer.prefetchItemPreview(asset.driveItemId, {
                                  preloadContent: true,
                                  priority: "intent",
                                });
                              }
                            }}
                            onPointerDown={(event) => {
                              if (event.pointerType === "mouse" && event.button !== 0) return;
                              if (asset.type === "resource") {
                                inbox.prefetchResourceAsset(item.id, asset, "high");
                              } else if (asset.type === "drive_item" && asset.driveItemId) {
                                driveViewer.prefetchItemPreview(asset.driveItemId, {
                                  preloadContent: true,
                                  priority: "high",
                                });
                              }
                            }}
                            onFocus={() => {
                              if (asset.type === "resource") {
                                inbox.prefetchResourceAsset(item.id, asset, "intent");
                              } else if (asset.type === "drive_item" && asset.driveItemId) {
                                driveViewer.prefetchItemPreview(asset.driveItemId, {
                                  preloadContent: true,
                                  priority: "intent",
                                });
                              }
                            }}
                            onClick={() => openAsset(item, asset, "inline")}
                          >
                            <OpenLinkLinedIcon aria-hidden size={13} />
                            {asset.type === "resource" ? t("assistant.inbox.viewAsset") : t("assistant.inbox.openAsset")}
                          </Button>
                          {asset.type === "resource" ? (
                            <Button size="xs" variant="outline" disabled={busyDownload} onClick={() => openAsset(item, asset, "download")}>
                              <DownloadIcon aria-hidden size={13} />
                              {t("assistant.inbox.downloadAsset")}
                            </Button>
                          ) : null}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section> : null}
            </div>}

            {pr && prRequestKey && diagnostic ? (
              <InboxPullRequestFooter
                key={prRequestKey}
                item={item}
                detail={prDetail?.detail}
                diagnostic={diagnostic}
                prUrl={prUrl}
                requestKey={prRequestKey}
                isArchived={Boolean(isArchived)}
                writing={writing}
                createdRevert={createdRevert}
                status={prStatus}
                onArchive={() => {
                  if (item) void inbox.archive(item.id, item.group?.groupKey);
                }}
                onMerge={input => pullRequestViewer.mergePullRequest(prRequestKey, input)}
                onDisableAutoMerge={() => pullRequestViewer.disablePullRequestAutoMerge(prRequestKey)}
                onOpenRevertPullRequest={() => pullRequestViewer.openRevertPullRequest(prRequestKey)}
                onHandoffDefault={() => handOffFromFooter()}
                defaultHandoffPreview={showHandoffPreview}
                onHandoffResolveConflict={() => handOffFromFooter(buildConflictPrompt)}
                onHandoffTroubleshootChecks={() => handOffFromFooter(buildChecksPrompt)}
                troubleshootChecksPreview={previewPullRequestHandoff(buildChecksPrompt)}
                resolveConflictPreview={previewPullRequestHandoff(buildConflictPrompt)}
              />
            ) : (
              <div className="dokod-inbox-detail-footer">
                <Button size="sm" {...handoffPreview} onClick={() => {
                  suppressCloseFocusRestoreRef.current = true;
                  closeDetail();
                  if (item) onHandoff(item, view.title);
                  else if (directURL) onPullRequestHandoff(directURL);
                }}>
                  <SendToChatLinedIcon aria-hidden size={14} />
                  {t("assistant.inbox.handoffAction")}
                </Button>
                {view.paywall ? <PaywallActions from="inbox_item" offers={[view.paywall]} /> : null}
                {primaryLink && !isConflict ? (
                  <InboxOriginLinkActions
                    url={primaryLink.url ?? ""}
                    linkLabel={assetLabel(primaryLink, t)}
                    onOpenInBrowser={openInBrowser}
                  />
                ) : null}
                {item && !isArchived && <Button size="sm" variant="outline" aria-pressed={item.pinned} onClick={() => void inbox.setPinned(item)}>
                  <PinIcon aria-hidden size={14} className={item.pinned ? "text-[var(--brand-ink)]" : undefined} />{t(item.pinned ? "assistant.inbox.unpin" : "assistant.inbox.pin")}
                </Button>}
                {item && !isArchived ? (
                  <Button size="sm" variant="outline" onClick={() => void inbox.archive(item.id, item.group?.groupKey)}>
                    <CheckAllLinedIcon aria-hidden size={14} />
                    {t("assistant.inbox.archiveTooltip")}
                  </Button>
                ) : null}
              </div>
            )}
          </>;
        })() : detailOpen ? (
          <>
            <DrawerHeader className="dokod-inbox-detail-header">
              <div className="dokod-inbox-detail-header-row">
                <DrawerTitle className="dokod-inbox-detail-title mr-auto">
                  {directPR && directURL ? (
                    <QuickTooltip
                      label={
                        titleLinkCopied
                          ? t("assistant.inbox.pullRequestDetail.linkCopied")
                          : t("assistant.inbox.pullRequestDetail.copyPrLink")
                      }
                    >
                      <button
                        type="button"
                        className="dokod-inbox-pr-title-copy"
                        data-copied={titleLinkCopied || undefined}
                        aria-label={
                          titleLinkCopied
                            ? t("assistant.inbox.pullRequestDetail.linkCopied")
                            : `${directPR.repository} #${directPR.number} (${t("assistant.inbox.pullRequestDetail.copyPrLink")})`
                        }
                        onClick={() => copyPrLink(directURL, "title")}
                      >
                        <span>{`${directPR.repository} #${directPR.number}`}</span>
                        <span className="dokod-inbox-pr-title-copy-icon" aria-hidden="true">
                          <CopyStateIcon
                            copied={titleLinkCopied}
                            idleIcon={<CopyIcon size={13} />}
                            copiedIcon={<CheckIcon size={13} />}
                          />
                        </span>
                      </button>
                    </QuickTooltip>
                  ) : directPR ? `${directPR.repository} #${directPR.number}` : t("assistant.inbox.title")}
                </DrawerTitle>
                <div className="dokod-inbox-detail-header-tools">
                  {navControls}
                  {hasNav ? (
                    <span aria-hidden className="mx-0.5 h-4 w-px bg-[var(--border-1)]" />
                  ) : null}
                  {pinSplitButton}
                  {closeButton}
                </div>
              </div>
              <DrawerDescription className="sr-only">{t("assistant.inbox.detailDescriptionSr")}</DrawerDescription>
            </DrawerHeader>
            <div ref={bodyRef} className="dokod-inbox-detail-body">
              {activePRDetail?.status === "error" && directPR && directURL ? (
                <InboxPullRequestLoadError
                  reason={activePRDetail.reason}
                  url={directURL}
                  onRetry={() => pullRequestViewer.refresh(directPR.key)}
                />
              ) : selectedEntry?.status === "not-found" ? (
                <p className="type-small text-[var(--text-secondary)]">{t("assistant.inbox.errors.itemNotFound")}</p>
              ) : selectedEntry?.status === "error" ? (
                <WorkbenchError
                  layout="block"
                  scene="mail"
                  title={t("assistant.inbox.errors.loadFailed")}
                  onRetry={() => { if (state.selectedId) inbox.ensureItem(state.selectedId); }}
                />
              ) : (
                <ListLoadingSkeleton label={t("assistant.inbox.loading")} rows={3} />
              )}
            </div>
          </>
        ) : null}
      </DrawerContent>
    </Drawer>

    <Drawer
      direction="right"
      modal={false}
      handleOnly
      open={!!state.preview}
      onOpenChange={open => { if (!open) inbox.closePreview(); }}
      onAnimationEnd={open => { if (!open && !state.preview) setRetainedPreview(null); }}
    >
      <DrawerContent
        ref={previewDrawerSize.drawerRef}
        id={previewDrawerId}
        withOverlay={false}
        data-split-mode={previewSplitDocked ? "true" : undefined}
        data-split-edge={previewSplitEdge ? "true" : undefined}
        className="dokod-inbox-preview-drawer"
        portalContainer={previewSplitDocked && detailSplitSlot ? detailSplitSlot : undefined}
        style={{ "--drawer-width": `${previewDrawerSize.width}px` } as CSSProperties}
      >
        <ResizableDrawerHandle
          className="dokod-drawer-resize-handle"
          label={t("assistant.inbox.previewAsset")}
          controls={previewDrawerId}
          resizing={previewDrawerSize.resizing}
          width={previewDrawerSize.width}
          minWidth={previewDrawerSize.minWidth}
          maxWidth={previewDrawerSize.maxWidth}
          onToggle={() => inbox.closePreview()}
          onDragCollapse={() => {
            previewDrawerSize.onResizeCancel();
            inbox.closePreview();
          }}
          onResizeStart={previewDrawerSize.onResizeStart}
          onResize={previewDrawerSize.onResize}
          onResizeEnd={previewDrawerSize.onResizeEnd}
          onResetWidth={previewDrawerSize.onResetWidth}
        />
        {displayPreview ? <>
          <DrawerHeader className="dokod-inbox-detail-header">
            <div className="dokod-inbox-detail-header-row">
              <DrawerTitle className="dokod-inbox-detail-title min-w-0 flex-1 truncate">{displayPreview.name}</DrawerTitle>
              <div className="dokod-inbox-detail-header-tools">
                <DropdownMenu modal={false}>
                  <DropdownMenuTrigger asChild>
                    <BareIconButton aria-label={t("assistant.inbox.moreAria")} title="">
                      <MoreHorizontalIcon aria-hidden size={15} />
                    </BareIconButton>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="min-w-[152px] p-1">
                    <DriveSaveAction variant="menu" input={displayPreview.quote
                      ? { kind: "attachment", id: displayPreview.quote.id }
                      : { kind: "inbox", itemId: displayPreview.itemId, assetId: displayPreview.asset.id }} />
                    <DropdownMenuItem
                      onSelect={() => reopenPreview("download")}
                    >
                      <DownloadIcon aria-hidden size={14} />
                      {t("assistant.inbox.downloadAsset")}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
                <span aria-hidden className="mx-0.5 h-4 w-px bg-[var(--border-1)]" />
                {previewCanPinSplit ? (
                  <QuickTooltip label={t(detailDrawerPinned ? "assistant.inbox.unpinSplit" : "assistant.inbox.pinSplit")}>
                    <BareIconButton
                      aria-label={t(detailDrawerPinned ? "assistant.inbox.unpinSplit" : "assistant.inbox.pinSplit")}
                      aria-pressed={detailDrawerPinned}
                      title=""
                      className={
                        detailDrawerPinned
                          ? "rounded-full bg-[var(--nav-active-bg)] text-[var(--text-primary-strong,var(--text-primary))] hover:bg-[var(--nav-active-bg)]"
                          : undefined
                      }
                      onClick={toggleDetailDrawerPinned}
                    >
                      <SplitDockLinedIcon aria-hidden size={15} />
                    </BareIconButton>
                  </QuickTooltip>
                ) : null}
                <QuickTooltip label={t("common.actions.collapse")}>
                  <DrawerClose asChild>
                    <BareIconButton
                      aria-label={t("assistant.layout.collapseRail", { label: t("assistant.inbox.previewAsset") })}
                      title=""
                    >
                      <CollapseLinedIcon aria-hidden size={15} />
                    </BareIconButton>
                  </DrawerClose>
                </QuickTooltip>
              </div>
            </div>
            <DrawerDescription className="sr-only">{t("assistant.inbox.previewDescriptionSr")}</DrawerDescription>
          </DrawerHeader>
          <div className="dokod-inbox-preview-body">
            {displayPreview.unsupported ? (
              <div className="flex flex-col items-center justify-center gap-3 p-6 text-center">
                <div className="space-y-1">
                  <p className="m-0 type-small-strong text-[var(--text-primary)]">
                    {isMediaResource(displayPreview.name, displayPreview.mimeType)
                      ? t("drive.preview.unsupportedMediaTitle")
                      : t("drive.preview.unsupportedTitle")}
                  </p>
                  <p className="m-0 type-small text-[var(--text-secondary)]">
                    {t("drive.preview.unsupportedDescription")}
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => reopenPreview("download")}
                >
                  <DownloadIcon aria-hidden size={14} />
                  {t("assistant.inbox.downloadAsset")}
                </Button>
              </div>
            ) : displayPreview.loading ? (
              <DelayedDocumentLoader
                kind="image"
                delayMs={150}
                fileName={displayPreview.name}
                mimeType={displayPreview.mimeType}
              />
            ) : displayPreview.loadFailed ? (
              <WorkbenchError
                layout="block"
                title={t("assistant.inbox.errors.openAssetFailed")}
                message={displayPreview.error}
                onRetry={() => reopenPreview("inline")}
              />
            ) : (
              <InboxPreviewImage
                key={previewImageUrl}
                url={previewImageUrl}
                preview={displayPreview}
                onLoaded={() =>
                  inbox.reportAssetPreviewLoaded(displayPreview.itemId, displayPreview.asset.id)
                }
                onFailed={() =>
                  inbox.reportAssetPreviewLoadError(
                    displayPreview.itemId,
                    displayPreview.asset.id,
                    previewImageUrl,
                  )
                }
              />
            )}
          </div>
        </> : null}
      </DrawerContent>
    </Drawer>
  </>;
}
