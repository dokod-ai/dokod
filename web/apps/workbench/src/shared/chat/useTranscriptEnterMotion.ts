import { useEffect, useLayoutEffect, useMemo, useRef, type RefObject } from "react";
import { prefersReducedMotion } from "@dokod/ui-system/motion";
import { escapeCssAttrValue, type ConversationMessagesProps } from "./ConversationMessagesContext";
import type { ConversationMessageInsertRowMeta } from "./ConversationMessagesInsertFlipBoundary";
import { isSystemNoticeMessage } from "./ConversationRunViews";
import type { DokodTranscriptMessage } from "./conversation";
import {
  collectUserSendEnterAnimations,
  createUserSendEnterTracker,
  type UserSendMotionKind,
} from "./sendMotion";
import {
  collectLiveTailEnterTargets,
  createLiveTailEnterTracker,
  type LiveTailRowMeta,
} from "./tailEnterMotion";
import type { useTranscriptRows } from "./useTranscriptRows";
import type { useTranscriptSlidingWindow } from "./useTranscriptSlidingWindow";

type TranscriptSendEnterMotionOptions = Pick<ConversationMessagesProps, "historyFocused"> & {
  threadId: string;
  list: RefObject<HTMLDivElement | null>;
  messages: readonly DokodTranscriptMessage[];
};

export function useTranscriptSendEnterMotion({
  threadId,
  list,
  messages,
  historyFocused,
}: TranscriptSendEnterMotionOptions) {
  const sendMotionStateRef = useRef(createUserSendEnterTracker());
  const lastSendAnimatedIdsRef = useRef<Set<string> | null>(null);
  const activeSendSpringCleanupsRef = useRef<Set<() => void>>(new Set());
  useEffect(
    () => () => {
      for (const cleanup of activeSendSpringCleanupsRef.current) cleanup();
      activeSendSpringCleanupsRef.current.clear();
    },
    [],
  );
  useLayoutEffect(() => {
    const toAnimate = collectUserSendEnterAnimations(sendMotionStateRef.current, {
      threadId: threadId,
      messages,
      historyFocused: Boolean(historyFocused),
    });
    lastSendAnimatedIdsRef.current = toAnimate.length
      ? new Set(toAnimate.map((item) => item.id))
      : null;

    if (!toAnimate.length) return;
    if (prefersReducedMotion()) return;

    const triggerSendEnter = (
      id: string,
      kind: UserSendMotionKind,
      allowRetry = true,
    ) => {
      const row = list.current?.querySelector<HTMLElement>(
        `[data-chat-message="${escapeCssAttrValue(id)}"]`,
      );
      if (!row) {
        if (!allowRetry || typeof requestAnimationFrame !== "function") return;
        const rafId = window.requestAnimationFrame(() => {
          activeSendSpringCleanupsRef.current.delete(cancelRetry);
          triggerSendEnter(id, kind, false);
        });
        const cancelRetry = () => {
          window.cancelAnimationFrame(rafId);
          activeSendSpringCleanupsRef.current.delete(cancelRetry);
        };
        activeSendSpringCleanupsRef.current.add(cancelRetry);
        return;
      }
      row.setAttribute("data-chat-send-enter", kind);
      const expectedAnimationName =
        kind === "settle" ? "chat-user-send-settle" : "chat-user-send-spring";
      const fallbackCleanupMs = kind === "settle" ? 380 : 320;
      let cleaned = false;
      const cleanup = () => {
        if (cleaned) return;
        cleaned = true;
        row.removeAttribute("data-chat-send-enter");
        row.removeEventListener("animationend", onAnimationEnd);
        window.clearTimeout(timer);
        activeSendSpringCleanupsRef.current.delete(cleanup);
      };
      const onAnimationEnd = (event: AnimationEvent) => {
        if (
          event.target === row &&
          event.animationName === expectedAnimationName
        ) {
          cleanup();
        }
      };
      const timer = window.setTimeout(cleanup, fallbackCleanupMs);
      row.addEventListener("animationend", onAnimationEnd);
      activeSendSpringCleanupsRef.current.add(cleanup);
    };

    for (const item of toAnimate) {
      triggerSendEnter(item.id, item.kind);
    }
  }, [threadId, messages, historyFocused]);

  return lastSendAnimatedIdsRef;
}

type TranscriptEnterMotionOptions = TranscriptSendEnterMotionOptions & Pick<
  ConversationMessagesProps,
  "enteringMessageIds" | "tailEnterBaselineRevision"
> & Pick<
  ReturnType<typeof useTranscriptRows>,
  "layout" | "rows"
> & Pick<
  ReturnType<typeof useTranscriptSlidingWindow>,
  "windowBounds" | "windowJumpRevision"
> & {
  messagesRootRef: RefObject<HTMLDivElement | null>;
  paneVisible: boolean;
  isTailEnterBaselineReady: boolean;
  expanded: ReadonlySet<string>;
  expandedLiveRuns: ReadonlySet<string>;
  expandedMemorySync: ReadonlySet<string>;
  lastSendAnimatedIdsRef: ReturnType<typeof useTranscriptSendEnterMotion>;
};

export function useTranscriptEnterMotion({
  threadId,
  list,
  messagesRootRef,
  messages,
  historyFocused,
  enteringMessageIds,
  tailEnterBaselineRevision,
  layout,
  rows,
  windowBounds,
  windowJumpRevision,
  paneVisible,
  isTailEnterBaselineReady,
  expanded,
  expandedLiveRuns,
  expandedMemorySync,
  lastSendAnimatedIdsRef,
}: TranscriptEnterMotionOptions) {
  const insertExpansionKey = useMemo(
    () =>
      `${[...expanded].join(",")}|${[...expandedLiveRuns].join(",")}|${[...expandedMemorySync].join(",")}`,
    [expanded, expandedLiveRuns, expandedMemorySync],
  );

  const insertRowMetas = useMemo<ConversationMessageInsertRowMeta[]>(
    () =>
      rows.map((row) => {
        if (row.kind === "message") {
          const m = messages[row.index]!;
          const beforeAtts = layout.before.get(row.index);
          const atAtts = layout.at.get(row.index);
          const attachmentIds: string[] = [];
          if (beforeAtts) {
            for (const att of beforeAtts) attachmentIds.push(att.id);
          }
          if (atAtts) {
            for (const att of atAtts) attachmentIds.push(att.id);
          }
          return {
            key: row.key,
            kind: "message",
            role:
              m.role === "user" && !isSystemNoticeMessage(m)
                ? "user"
                : m.role === "assistant"
                  ? "assistant"
                  : m.role === "system"
                    ? "system"
                    : "other",
            runId: m.runId,
            attachmentIds,
          };
        }
        const runId =
          row.kind === "tool-group"
            ? messages[row.indices[0]!]?.runId ?? ""
            : row.runId;
        return {
          key: row.key,
          kind: row.kind,
          role: "assistant",
          runId,
          attachmentIds: [],
        };
      }),
    [layout.at, layout.before, messages, rows],
  );
  const liveTailRowMetas = useMemo<LiveTailRowMeta[]>(
    () =>
      rows.map((row) => {
        if (row.kind === "message") {
          const m = messages[row.index]!;
          const beforeAtts = layout.before.get(row.index);
          const atAtts = layout.at.get(row.index);
          const attachmentIds: string[] = [];
          if (beforeAtts) {
            for (const att of beforeAtts) attachmentIds.push(att.id);
          }
          if (atAtts) {
            for (const att of atAtts) attachmentIds.push(att.id);
          }
          return {
            key: row.key,
            kind: "message",
            role:
              m.role === "user" && !isSystemNoticeMessage(m)
                ? "user"
                : m.role === "assistant"
                  ? "assistant"
                  : m.role === "system"
                    ? "system"
                    : "other",
            messageIds: [m.id],
            attachmentIds,
          };
        }
        const messageIds =
          row.kind === "tool-group" ||
          row.kind === "live-work" ||
          row.kind === "memory-sync"
            ? row.indices.map((idx) => messages[idx]!.id)
            : [];
        return {
          key: row.key,
          kind: row.kind,
          role: "assistant",
          messageIds,
          attachmentIds: [],
        };
      }),
    [layout.at, layout.before, messages, rows],
  );
  const trailingTailAttachmentIds = useMemo<readonly string[]>(() => {
    const endAtts = layout.at.get(messages.length);
    const beforeActivityAtts = layout.beforeActivity;
    if (!endAtts?.length && !beforeActivityAtts.length) return [];
    const ids: string[] = [];
    if (endAtts) {
      for (const att of endAtts) ids.push(att.id);
    }
    for (const att of beforeActivityAtts) ids.push(att.id);
    return ids;
  }, [layout.at, layout.beforeActivity, messages.length]);
  const tailEnterTrackerRef = useRef(createLiveTailEnterTracker());
  const activeTailEnterCleanupsRef = useRef<Set<() => void>>(new Set());
  useEffect(
    () => () => {
      for (const cleanup of activeTailEnterCleanupsRef.current) cleanup();
      activeTailEnterCleanupsRef.current.clear();
    },
    [],
  );
  useLayoutEffect(() => {
    const clearActiveTailEnters = () => {
      for (const cleanup of activeTailEnterCleanupsRef.current) cleanup();
      activeTailEnterCleanupsRef.current.clear();
    };
    if (!paneVisible || tailEnterTrackerRef.current.threadId !== threadId) {
      clearActiveTailEnters();
    }

    const localSendIds = lastSendAnimatedIdsRef.current;
    lastSendAnimatedIdsRef.current = null;
    let excludedMessageIds: ReadonlySet<string> | undefined;
    if (localSendIds && enteringMessageIds?.size) {
      const merged = new Set(enteringMessageIds);
      for (const id of localSendIds) merged.add(id);
      excludedMessageIds = merged;
    } else if (localSendIds) {
      excludedMessageIds = localSendIds;
    } else if (enteringMessageIds?.size) {
      excludedMessageIds = enteringMessageIds;
    }

    const targets = collectLiveTailEnterTargets(tailEnterTrackerRef.current, {
      threadId: threadId,
      visible: paneVisible,
      baselineReady: isTailEnterBaselineReady,
      baselineRevision: tailEnterBaselineRevision,
      historyFocused: Boolean(historyFocused),
      expansionKey: insertExpansionKey,
      windowStart: windowBounds.start,
      windowEnd: windowBounds.end,
      laterCount: windowBounds.laterCount,
      windowJumpRevision,
      rows: liveTailRowMetas,
      trailingAttachmentIds: trailingTailAttachmentIds,
      excludedMessageIds,
    });

    if (!targets.length || prefersReducedMotion()) return;

    const listEl = list.current;
    const rootEl = messagesRootRef.current ?? listEl;
    if (!rootEl) return;

    for (const target of targets) {
      const el =
        target.kind === "row"
          ? listEl?.querySelector<HTMLElement>(
              `:scope > [data-row-key="${escapeCssAttrValue(target.key)}"]`,
            ) ?? null
          : rootEl.querySelector<HTMLElement>(
              `[data-chat-attachment="${escapeCssAttrValue(target.id)}"]`,
            );
      if (!el) continue;
      if (
        el.hasAttribute("data-chat-tail-enter") ||
        el.hasAttribute("data-chat-insert-motion") ||
        el.hasAttribute("data-hydrated-tail-enter")
      ) {
        continue;
      }
      if (
        target.kind === "row" &&
        el.querySelector(":scope > .chat-row[data-chat-send-enter]") !== null
      ) {
        continue;
      }
      if (target.kind === "attachment") {
        const ownerRow = el.closest<HTMLElement>("[data-row-key]");
        if (
          ownerRow &&
          (ownerRow.hasAttribute("data-chat-tail-enter") ||
            ownerRow.hasAttribute("data-chat-insert-motion") ||
            ownerRow.hasAttribute("data-hydrated-tail-enter") ||
            ownerRow.querySelector(":scope > .chat-row[data-chat-send-enter]") !==
              null)
        ) {
          continue;
        }
      }

      el.setAttribute("data-chat-tail-enter", "true");
      if (target.staggerIndex > 0) {
        el.setAttribute(
          "data-chat-tail-enter-stagger",
          String(target.staggerIndex),
        );
      }
      const fallbackCleanupMs = 340 + target.staggerIndex * 36;
      let cleaned = false;
      const cleanup = () => {
        if (cleaned) return;
        cleaned = true;
        el.removeAttribute("data-chat-tail-enter");
        el.removeAttribute("data-chat-tail-enter-stagger");
        el.removeEventListener("animationend", onAnimationEnd);
        window.clearTimeout(timer);
        activeTailEnterCleanupsRef.current.delete(cleanup);
      };
      const onAnimationEnd = (event: AnimationEvent) => {
        if (
          event.target === el &&
          event.animationName === "chat-live-tail-enter"
        ) {
          cleanup();
        }
      };
      const timer = window.setTimeout(cleanup, fallbackCleanupMs);
      el.addEventListener("animationend", onAnimationEnd);
      activeTailEnterCleanupsRef.current.add(cleanup);
    }
  }, [
    windowJumpRevision,
    threadId,
    insertExpansionKey,
    isTailEnterBaselineReady,
    liveTailRowMetas,
    enteringMessageIds,
    historyFocused,
    tailEnterBaselineRevision,
    paneVisible,
    trailingTailAttachmentIds,
    windowBounds.end,
    windowBounds.laterCount,
    windowBounds.start,
  ]);
  const mountedInsertRowMetas = useMemo(
    () => insertRowMetas.slice(windowBounds.start, windowBounds.end),
    [insertRowMetas, windowBounds.end, windowBounds.start],
  );

  return { insertExpansionKey, mountedInsertRowMetas };
}
