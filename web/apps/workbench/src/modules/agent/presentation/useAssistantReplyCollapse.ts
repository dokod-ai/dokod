import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type Dispatch, type ReactNode, type RefObject, type SetStateAction } from "react";
import type { useDokodI18n } from "../../../i18n";
import type { ChatReplyCollapseControl } from "../../../shared/chat/ChatMarkdown";
import { conversationMessageText, type DokodTranscriptMessage } from "../../../shared/chat/conversation";
import { replyOpensFolded, resolveProtectedLatestReplyId } from "../../../shared/chat/replyCollapseThreshold";
import { useDetachedCallback } from "../../../shared/useDetachedCallback";
import type { ConversationMessage, ThreadService } from "../contract";
import { extractCollapsedReplyDeliverableClues } from "../domain/collapsedReplyClues";
import type { PublishedReply } from "../domain/publishedReplies";
import type { RunDeliverable } from "../domain/runDeliverables";
import { renderCollapsedReplyClues } from "./ThreadInlineViews";
import type { ThreadConversationFollowEndMode } from "./useThreadConversationScroll";

interface AssistantReplyCollapseInput {
  readonly channelReplies: readonly PublishedReply[];
  readonly deliverableRunCacheRef: RefObject<ReadonlyMap<string, { readonly deliverables: readonly RunDeliverable[] }> | null>;
  readonly dialogueOnly: boolean;
  readonly effectiveFollowEndMode: ThreadConversationFollowEndMode;
  readonly renderedMessages: readonly DokodTranscriptMessage[];
  readonly scrollViewportRef: RefObject<HTMLElement | null>;
  readonly scrollVisible: boolean;
  /** Replies with their own default: true opens folded even as the latest, false opens in full. */
  readonly foldDefaults: ReadonlyMap<string, boolean>;
  readonly state: Pick<ThreadService["store"], "thread" | "pendingInputs" | "phase" | "historyFocus">;
  readonly t: ReturnType<typeof useDokodI18n>["t"];
}

// Module-level because cached reply elements keep the collapsed clues, and with them
// this toggle: written in the hook, it would keep that render's messages alive.
function createCollapseToggle(
  replyId: string,
  collapsed: boolean,
  setReadingExpandedIds: Dispatch<SetStateAction<ReadonlySet<string>>>,
  setManualReplyExpand: Dispatch<SetStateAction<ReadonlyMap<string, boolean>>>,
) {
  return () => {
    if (!collapsed) {
      setReadingExpandedIds((prev) => {
        if (!prev.has(replyId)) return prev;
        const next = new Set(prev);
        next.delete(replyId);
        return next;
      });
    }
    setManualReplyExpand((prev) => {
      const next = new Map(prev);
      next.set(replyId, collapsed);
      return next;
    });
  };
}

export function useAssistantReplyCollapse({
  channelReplies,
  deliverableRunCacheRef,
  dialogueOnly,
  effectiveFollowEndMode,
  foldDefaults,
  renderedMessages,
  scrollViewportRef,
  scrollVisible,
  state,
  t,
}: AssistantReplyCollapseInput) {
  const { latestAutoExpandedReplyId, latestAnyReplyId } = useMemo(() => {
    const channelReplyIds = new Set(channelReplies.map((reply) => reply.id));
    let lastUserIndex = -1;
    let lastReplyId: string | null = null;
    let lastReplyIndex = -1;
    const msgs = renderedMessages;
    for (let i = 0; i < msgs.length; i += 1) {
      const m = msgs[i]!;
      if (m.child?.agentSessionId) continue;
      if (m.role === "user") {
        lastUserIndex = i;
      } else if (m.role === "assistant" && m.kind === "text" && !m.notice) {
        lastReplyId = m.id;
        lastReplyIndex = i;
      } else if (
        m.kind === "reference" &&
        m.reference?.refKind === "router_reply" &&
        m.reference.refId &&
        channelReplyIds.has(m.reference.refId)
      ) {
        lastReplyId = `channel-reply:${m.reference.refId}`;
        lastReplyIndex = i;
      }
    }
    if (!dialogueOnly || state.pendingInputs.length > 0) {
      return { latestAutoExpandedReplyId: null, latestAnyReplyId: lastReplyId };
    }
    const latestAfterUser =
      lastReplyId !== null && lastReplyIndex > lastUserIndex ? lastReplyId : null;
    return {
      latestAutoExpandedReplyId: latestAfterUser,
      latestAnyReplyId: lastReplyId,
    };
  }, [channelReplies, dialogueOnly, renderedMessages, state.pendingInputs.length]);
  const protectedLatestReplyId = useMemo(
    () => resolveProtectedLatestReplyId(latestAutoExpandedReplyId, latestAnyReplyId),
    [latestAnyReplyId, latestAutoExpandedReplyId],
  );
  const [manualReplyExpand, setManualReplyExpand] = useState<ReadonlyMap<string, boolean>>(() => new Map());
  const [readingExpandedIds, setReadingExpandedIds] = useState<ReadonlySet<string>>(() => new Set());
  const [collapseThreadId, setCollapseThreadId] = useState(state.thread.id);
  const [prevLatestAutoExpanded, setPrevLatestAutoExpanded] = useState<string | null>(
    protectedLatestReplyId,
  );
  if (collapseThreadId !== state.thread.id) {
    setCollapseThreadId(state.thread.id);
    setPrevLatestAutoExpanded(protectedLatestReplyId);
    if (manualReplyExpand.size > 0) setManualReplyExpand(new Map());
    if (readingExpandedIds.size > 0) setReadingExpandedIds(new Set());
  } else if (prevLatestAutoExpanded !== protectedLatestReplyId) {
    if (prevLatestAutoExpanded && !foldDefaults.get(prevLatestAutoExpanded)) {
      setReadingExpandedIds((prev) => {
        if (prev.has(prevLatestAutoExpanded)) return prev;
        const next = new Set(prev);
        next.add(prevLatestAutoExpanded);
        return next;
      });
    }
    setPrevLatestAutoExpanded(protectedLatestReplyId);
  }
  const knownReplyTrackerRef = useRef<{
    threadId: string;
    baselineSettled: boolean;
    knownMessageIds: Set<string>;
    knownReplyIds: Set<string>;
  }>({
    threadId: "",
    baselineSettled: false,
    knownMessageIds: new Set(),
    knownReplyIds: new Set(),
  });
  useLayoutEffect(() => {
    if (!dialogueOnly) return;
    const tracker = knownReplyTrackerRef.current;
    if (tracker.threadId !== state.thread.id) {
      tracker.threadId = state.thread.id;
      tracker.baselineSettled = false;
      tracker.knownMessageIds = new Set();
      tracker.knownReplyIds = new Set();
    }
    const msgs = renderedMessages;
    const channelReplyIds = new Set(channelReplies.map((reply) => reply.id));
    const toKeepExpanded: string[] = [];

    if (!tracker.baselineSettled) {
      for (const m of msgs) {
        tracker.knownMessageIds.add(m.id);
        if (
          m.kind === "reference" &&
          m.reference?.refKind === "router_reply" &&
          m.reference.refId
        ) {
          tracker.knownReplyIds.add(`channel-reply:${m.reference.refId}`);
          continue;
        }
        if (
          !m.child?.agentSessionId &&
          m.role === "assistant" &&
          m.kind === "text" &&
          !m.notice
        ) {
          tracker.knownReplyIds.add(m.id);
          if (m.status === "running") {
            toKeepExpanded.push(m.id);
          }
        }
      }
      if (state.phase === "ready") {
        tracker.baselineSettled = true;
        if (latestAnyReplyId && latestAnyReplyId !== latestAutoExpandedReplyId) {
          toKeepExpanded.push(latestAnyReplyId);
        }
      }
    } else {
      let firstKnownIdx = -1;
      for (let i = 0; i < msgs.length; i += 1) {
        if (tracker.knownMessageIds.has(msgs[i]!.id)) {
          firstKnownIdx = i;
          break;
        }
      }
      for (let i = 0; i < msgs.length; i += 1) {
        const m = msgs[i]!;
        const isPrepended = firstKnownIdx > 0 && i < firstKnownIdx;
        tracker.knownMessageIds.add(m.id);
        if (
          m.kind === "reference" &&
          m.reference?.refKind === "router_reply" &&
          m.reference.refId
        ) {
          const replyId = `channel-reply:${m.reference.refId}`;
          if (isPrepended) {
            tracker.knownReplyIds.add(replyId);
          } else if (channelReplyIds.has(m.reference.refId) && !tracker.knownReplyIds.has(replyId)) {
            tracker.knownReplyIds.add(replyId);
            toKeepExpanded.push(replyId);
          }
          continue;
        }
        if (
          m.child?.agentSessionId ||
          m.role !== "assistant" ||
          m.kind !== "text" ||
          m.notice
        ) {
          continue;
        }
        const isStreaming = m.status === "running";
        const isNewLiveReply = !isPrepended && !tracker.knownReplyIds.has(m.id);
        tracker.knownReplyIds.add(m.id);
        if (isNewLiveReply || isStreaming) {
          toKeepExpanded.push(m.id);
        }
      }
    }

    if (toKeepExpanded.length === 0) return;
    setReadingExpandedIds((prev) => {
      let changed = false;
      const next = new Set(prev);
      for (const id of toKeepExpanded) {
        if (!next.has(id)) {
          next.add(id);
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [
    channelReplies,
    dialogueOnly,
    latestAnyReplyId,
    latestAutoExpandedReplyId,
    renderedMessages,
    state.phase,
    state.thread.id,
  ]);
  useEffect(() => {
    if (!dialogueOnly || !scrollVisible || readingExpandedIds.size === 0) return;
    const viewport = scrollViewportRef.current;
    if (!viewport) return;
    const SCROLL_SETTLE_DELAY_MS = 180;
    const OFFSCREEN_MARGIN_PX = 24;
    let settleTimer: number | null = null;
    const isDetached = effectiveFollowEndMode === "detached";
    const pruneOffscreen = () => {
      if (viewport.clientHeight <= 0 || viewport.clientWidth <= 0) return;
      const vpRect = viewport.getBoundingClientRect();
      if (vpRect.height <= 0 || vpRect.width <= 0) return;
      const hasRenderedRows =
        viewport.querySelector("[data-message-id], [data-chat-message], [data-chat-attachment]") !== null;
      const toRemove: string[] = [];
      for (const id of readingExpandedIds) {
        if (id === protectedLatestReplyId) continue;
        const selector = id.startsWith("channel-reply:")
          ? `[data-chat-message="${CSS.escape(id)}"], [data-chat-attachment="${CSS.escape(id)}"]`
          : `[data-message-id="${CSS.escape(id)}"]`;
        const el = viewport.querySelector<HTMLElement>(selector);
        if (!el) {
          if (hasRenderedRows) toRemove.push(id);
          continue;
        }
        const rect = el.getBoundingClientRect();
        if (rect.height <= 0) continue;
        const aboveViewport = rect.bottom <= vpRect.top - OFFSCREEN_MARGIN_PX;
        const belowViewport = rect.top >= vpRect.bottom + OFFSCREEN_MARGIN_PX;
        if (aboveViewport) {
          if (!isDetached) toRemove.push(id);
        } else if (belowViewport) {
          toRemove.push(id);
        }
      }
      if (toRemove.length === 0) return;
      setReadingExpandedIds((prev) => {
        let changed = false;
        const next = new Set(prev);
        for (const id of toRemove) {
          if (next.delete(id)) changed = true;
        }
        return changed ? next : prev;
      });
    };
    const clearSettleTimer = () => {
      if (settleTimer !== null) {
        window.clearTimeout(settleTimer);
        settleTimer = null;
      }
    };
    // Defer offscreen collapse until scrolling settles so shrinking above-fold
    // replies never mutates scrollTop during active trackpad/wheel inertia.
    const schedulePruneAfterScroll = () => {
      clearSettleTimer();
      settleTimer = window.setTimeout(() => {
        settleTimer = null;
        pruneOffscreen();
      }, SCROLL_SETTLE_DELAY_MS);
    };
    const handleScrollEnd = () => {
      clearSettleTimer();
      pruneOffscreen();
    };
    schedulePruneAfterScroll();
    viewport.addEventListener("scroll", schedulePruneAfterScroll, { passive: true });
    viewport.addEventListener("scrollend", handleScrollEnd);
    const resizeObserver =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(schedulePruneAfterScroll)
        : null;
    resizeObserver?.observe(viewport);
    return () => {
      clearSettleTimer();
      viewport.removeEventListener("scroll", schedulePruneAfterScroll);
      viewport.removeEventListener("scrollend", handleScrollEnd);
      resizeObserver?.disconnect();
    };
  }, [
    channelReplies.length,
    dialogueOnly,
    effectiveFollowEndMode,
    protectedLatestReplyId,
    readingExpandedIds,
    renderedMessages.length,
    scrollViewportRef,
    scrollVisible,
  ]);
  const expandAssistantReply = useCallback((replyId: string) => {
    if (!replyId) return;
    setManualReplyExpand((prev) => {
      if (prev.get(replyId) === true) return prev;
      const next = new Map(prev);
      next.set(replyId, true);
      return next;
    });
  }, []);
  const historyFocusReplyId = useMemo(() => {
    if (!state.historyFocus) return null;
    const focused = renderedMessages.find((item) => item.id === state.historyFocus);
    if (
      focused?.kind === "reference" &&
      focused.reference?.refKind === "router_reply" &&
      focused.reference.refId
    ) {
      return `channel-reply:${focused.reference.refId}`;
    }
    return state.historyFocus;
  }, [renderedMessages, state.historyFocus]);
  const isAssistantReplyCollapsed = useDetachedCallback(
    (replyId: string) => {
      const manual = manualReplyExpand.get(replyId);
      if (manual !== undefined) return !manual;
      if (!replyOpensFolded(replyId === protectedLatestReplyId, foldDefaults.get(replyId))) return false;
      if (readingExpandedIds.has(replyId)) return false;
      if (historyFocusReplyId && replyId === historyFocusReplyId) return false;
      return true;
    },
    [foldDefaults, historyFocusReplyId, manualReplyExpand, protectedLatestReplyId, readingExpandedIds],
  );
  const isAssistantReplyCollapsedRef = useRef(isAssistantReplyCollapsed);
  isAssistantReplyCollapsedRef.current = isAssistantReplyCollapsed;
  const renderedMessagesRef = useRef(renderedMessages);
  renderedMessagesRef.current = renderedMessages;
  const handleLoadMessageBodyRef = useRef<((id: string, version: string) => Promise<string | null>) | null>(null);
  const ensureReplyExpandedForLocate = useCallback(
    (replyId: string): boolean => {
      if (!dialogueOnly || !replyId) return false;
      let effectiveReplyId = replyId;
      if (!replyId.startsWith("channel-reply:")) {
        const msg = renderedMessagesRef.current.find((item) => item.id === replyId);
        if (
          msg?.kind === "reference" &&
          msg.reference?.refKind === "router_reply" &&
          msg.reference.refId
        ) {
          effectiveReplyId = `channel-reply:${msg.reference.refId}`;
        } else if (msg && (msg.role !== "assistant" || msg.notice || msg.kind !== "text")) {
          return false;
        }
      }
      const viewport = scrollViewportRef.current;
      if (viewport) {
        const selector = `[data-chat-message="${CSS.escape(effectiveReplyId)}"]`;
        const el = viewport.querySelector<HTMLElement>(selector);
        if (
          el &&
          !el.querySelector(
            '.chat-markdown-collapsible[data-collapsed="true"], .chat-markdown-collapsible[data-reply-collapsed="true"]',
          )
        ) {
          return false;
        }
      }
      const isCollapsed = isAssistantReplyCollapsedRef.current(effectiveReplyId);
      if (!isCollapsed) return false;
      expandAssistantReply(effectiveReplyId);
      return true;
    },
    [dialogueOnly, expandAssistantReply, scrollViewportRef],
  );
  const hydrateTruncatedReply = useCallback(
    async (targetId: string, signal: AbortSignal): Promise<boolean> => {
      const msg = renderedMessagesRef.current.find((item) => item.id === targetId);
      if (
        !msg ||
        msg.role !== "assistant" ||
        msg.kind !== "text" ||
        msg.notice ||
        !msg.bodyTruncated
      ) {
        return false;
      }
      const loadBody = handleLoadMessageBodyRef.current;
      if (!loadBody) return false;
      try {
        const text = await loadBody(msg.id, msg.detailVersion || msg.version);
        return text !== null && !signal.aborted;
      } catch {
        return false;
      }
    },
    [],
  );
  const buildAssistantCollapseControl = useDetachedCallback(
    (replyId: string, content?: string, runId?: string): ChatReplyCollapseControl => {
      const collapsed = isAssistantReplyCollapsed(replyId);
      const toggle = createCollapseToggle(replyId, collapsed, setReadingExpandedIds, setManualReplyExpand);
      let collapsedClues: ReactNode;
      if (collapsed && content) {
        const externalDeliverables = runId
          ? deliverableRunCacheRef.current?.get(runId)?.deliverables
          : undefined;
        const clues = extractCollapsedReplyDeliverableClues(content, externalDeliverables);
        if (clues.totalCount > 0) {
          collapsedClues = renderCollapsedReplyClues(clues, t, toggle);
        }
      }
      return {
        collapsed,
        onToggle: toggle,
        ...(collapsedClues ? { collapsedClues } : {}),
      };
    },
    [deliverableRunCacheRef, isAssistantReplyCollapsed, t],
  );
  const resolveAssistantCollapse = useDetachedCallback(
    (message: ConversationMessage) => {
      if (!dialogueOnly || message.bodyTruncated || message.kind !== "text") {
        return undefined;
      }
      return buildAssistantCollapseControl(
        message.id,
        conversationMessageText(message) ?? undefined,
        message.runId || undefined,
      );
    },
    [buildAssistantCollapseControl, dialogueOnly],
  );

  return {
    buildAssistantCollapseControl,
    ensureReplyExpandedForLocate,
    expandAssistantReply,
    handleLoadMessageBodyRef,
    hydrateTruncatedReply,
    renderedMessagesRef,
    resolveAssistantCollapse,
  };
}
