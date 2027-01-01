import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "@dokod/ui-system/components/sonner";
import { useDokodI18n } from "../../../i18n";
import { subscribeStoreFields } from "../../../shared/valtioFieldSubscribe";
import type { ThreadService } from "../../agent/contract";
import { DEFAULT_TASK_LOCATE_BUDGET, startTaskLocate, type TaskLocateResult } from "../domain/taskLocateBudget";
import { directLocateMessageId, revealTaskConversationTarget } from "../domain/taskConversationTarget";

export function useTaskLocateFeedback() {
  const { t } = useDokodI18n();
  return useCallback((result: TaskLocateResult) => {
    if (result === "missing") toast.info(t("assistant.tasksRail.actions.locateUnavailable"));
    if (result === "failed") toast.error(t("assistant.tasksRail.actions.locateFailed"));
  }, [t]);
}

type Target = Omit<Parameters<typeof revealTaskConversationTarget>[0], "thread" | "localOnly" | "signal">;

export function useTaskConversationLocate(input: Target & {
  nonce?: number;
  thread?: ThreadService | null;
  failed: boolean;
  ready: boolean;
  prepareReply?(signal: AbortSignal): Promise<void>;
  onAsyncStart?(): void;
  cancelledBy?: AbortSignal;
  isCurrent(): boolean;
  complete(result: TaskLocateResult): void;
}) {
  const { nonce, thread, cancelledBy } = input;
  const [fallbackToOlderForNonce, setFallbackToOlderForNonce] = useState<number | undefined>(undefined);
  const canFallbackToRunSearch = !input.anchor.messageId && Boolean(input.anchor.runId);
  const skipDirectLocate = fallbackToOlderForNonce === nonce && canFallbackToRunSearch;
  const isDirectMessageLookup = Boolean(directLocateMessageId(input.anchor)) && !skipDirectLocate;
  const feedback = useTaskLocateFeedback();
  const latest = useRef({ input, feedback });
  latest.current = { input, feedback };
  const search = useRef<ReturnType<typeof startTaskLocate> | null>(null);
  const directRunRef = useRef<{
    started: boolean;
    done: boolean;
    abort: AbortController;
    settle: (result: TaskLocateResult) => void;
  } | null>(null);
  const [, refresh] = useState(0);

  useEffect(() => {
    if (nonce === undefined || cancelledBy?.aborted) return;
    if (isDirectMessageLookup) {
      const abort = new AbortController();
      const state = {
        started: false,
        done: false,
        abort,
        settle: (result: TaskLocateResult) => {
          if (state.done || abort.signal.aborted) return;
          state.done = true;
          clearTimeout(timer);
          const { input: cur, feedback: fb } = latest.current;
          if (cur.nonce !== nonce || !cur.isCurrent()) return;
          cur.complete(result);
          fb(result);
        },
      };
      directRunRef.current = state;
      const timer = setTimeout(() => state.settle("failed"), DEFAULT_TASK_LOCATE_BUDGET.timeoutMs);
      const cancel = () => {
        clearTimeout(timer);
        state.done = true;
        abort.abort();
      };
      cancelledBy?.addEventListener("abort", cancel);
      return () => {
        cancelledBy?.removeEventListener("abort", cancel);
        cancel();
        if (directRunRef.current === state) directRunRef.current = null;
      };
    }

    const current = startTaskLocate(result => {
      const { input: cur, feedback: fb } = latest.current;
      if (cur.nonce !== nonce || !cur.isCurrent()) return;
      cur.complete(result);
      fb(result);
    }, () => refresh(v => v + 1));
    search.current = current;
    cancelledBy?.addEventListener("abort", current.cancel);
    return () => {
      cancelledBy?.removeEventListener("abort", current.cancel);
      current.cancel();
      search.current = null;
    };
  }, [nonce, cancelledBy, isDirectMessageLookup]);

  useEffect(() => {
    if (nonce === undefined || !thread) return;
    return subscribeStoreFields(thread.store,
      isDirectMessageLookup
        ? ["phase", "snapshotAuthoritative", "error", "messages"]
        : ["phase", "snapshotAuthoritative", "error", "messages", "conversationRuns", "loadingOlder", "olderError", "hasMore"],
      () => refresh(v => v + 1));
  }, [nonce, thread, isDirectMessageLookup]);

  // Direct messageId lookups bypass the 6-page older() pagination budget entirely:
  // hit locally when already in window, otherwise fetch reply metadata (if any) and
  // jump straight via MessageContext(around: true).
  useEffect(() => {
    if (isDirectMessageLookup) {
      const state = directRunRef.current;
      if (!state || state.done || state.started || !input.isCurrent()) return;
      if (input.failed || thread?.store.phase === "error" || (thread?.store.error && !thread.store.snapshotAuthoritative)) {
        state.settle("failed");
        return;
      }
      if (!thread || !input.ready || thread.store.phase !== "ready") return;
      if (revealTaskConversationTarget({ ...input, thread, localOnly: true, signal: state.abort.signal }) === true) {
        state.settle("found");
        return;
      }
      if (!thread.store.snapshotAuthoritative) return;
      state.started = true;
      void (async () => {
        try {
          if (input.prepareReply) {
            input.onAsyncStart?.();
            await input.prepareReply(state.abort.signal);
            if (state.abort.signal.aborted) return;
          }
          const hit = revealTaskConversationTarget({
            ...latest.current.input,
            thread,
            localOnly: false,
            signal: state.abort.signal,
          });
          const found = typeof hit === "boolean" ? hit : (input.onAsyncStart?.(), await hit);
          if (state.abort.signal.aborted) return;
          if (!found && canFallbackToRunSearch && nonce !== undefined) {
            state.done = true;
            setFallbackToOlderForNonce(nonce);
            return;
          }
          state.settle(found ? "found" : "missing");
        } catch {
          state.settle("failed");
        }
      })();
      return;
    }

    const current = search.current;
    if (!current || !input.isCurrent()) return;
    if (input.failed || thread?.store.phase === "error" || (thread?.store.error && !thread.store.snapshotAuthoritative)) {
      void current.check("failed");
    } else if (thread && input.ready && thread.store.phase === "ready") {
      const { messages, loadingOlder, olderError, hasMore, snapshotAuthoritative } = thread.store;
      const hasLocalRun = !input.anchor.runId ||
        messages.some(m => m.runId === input.anchor.runId) ||
        thread.store.conversationRuns.some(({ run }) => run.id === input.anchor.runId);
      void current.check({
        count: messages.length,
        loadingOlder,
        olderError,
        hasMore,
        authoritative: snapshotAuthoritative,
        prepareReply: hasLocalRun ? input.prepareReply : undefined,
        refreshLatest: () => thread.refresh(),
        onAsyncStart: input.onAsyncStart,
        older: () => thread.older(),
        revealCached: signal => revealTaskConversationTarget({
          ...input,
          thread,
          localOnly: true,
          skipDirectLocate,
          signal,
        }) === true,
        reveal: signal => revealTaskConversationTarget({
          ...input,
          thread,
          skipDirectLocate,
          signal,
        }),
      });
    }
  });
}
