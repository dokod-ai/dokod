import { useCallback, useEffect, useRef, useState } from "react";
import { useService } from "@dokod/infra/di";
import { playUiSound } from "@dokod/ui-system/sound";
import { IHandoffsApi } from "../../handoffs/contract";
import { IAssistantService } from "../contract";
import { requestLocateAssistantConversation } from "./locateAssistantConversationIntent";
import { useTaskLocateFeedback } from "./useTaskConversationLocate";

export interface DetailLocateTarget {
  readonly threadId: string;
  readonly inputId?: string;
}

/**
 * Takes the owner from an open Task to its message in the Router conversation:
 * the Task's latest one, or the one that sent `inputId`. The detail stays open
 * until the message is known, so a failed lookup leaves the page as it was.
 */
export function useDetailConversationLocate(openThreadId: string | null, showConversation: () => void) {
  const assistant = useService(IAssistantService);
  const handoffApi = useService(IHandoffsApi);
  const feedback = useTaskLocateFeedback();
  const [locating, setLocating] = useState<DetailLocateTarget | null>(null);
  const readRef = useRef<AbortController | null>(null);

  useEffect(() => () => {
    readRef.current?.abort();
    setLocating(null);
  }, [openThreadId]);

  const locate = useCallback(async (threadId: string, inputId?: string) => {
    if (!threadId) return;
    playUiSound("tick");
    readRef.current?.abort();
    const read = (readRef.current = new AbortController());
    setLocating(null);
    try {
      let location = inputId ? null : assistant.resolveLoadedHandoffMessageLocation(threadId);
      if (!location) {
        setLocating({ threadId, ...(inputId ? { inputId } : {}) });
        location = await handoffApi.locate(threadId, read.signal, inputId);
      }
      if (read.signal.aborted) return;
      if (!location) return feedback("missing");
      showConversation();
      requestLocateAssistantConversation({
        taskThreadId: threadId,
        routerConversationId: location.routerConversationId,
        messageId: location.messageId,
        ...(location.replyId ? { replyId: location.replyId } : {}),
        ...(location.routerRunId ? { runId: location.routerRunId } : {}),
      });
    } catch {
      if (!read.signal.aborted) feedback("failed");
    } finally {
      if (readRef.current === read && !read.signal.aborted) setLocating(null);
    }
  }, [assistant, feedback, handoffApi, showConversation]);

  return { locating, locate };
}
