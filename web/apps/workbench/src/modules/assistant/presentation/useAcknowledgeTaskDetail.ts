import { useEffect, useRef } from "react";
import { useService } from "@dokod/infra/di";
import { IAgentWorkbench } from "../../agent/contract";
import {
  acknowledgeHomeTaskUnread,
  markHomeTaskPeekRead,
  resolveHomeTaskPeekReadToken,
} from "../domain/homeTasksUnread";
import { isHomeTaskUnreadDone, resolveHomeTaskStatus } from "./TaskPeekCard";
import { isDocumentForegroundVisible } from "./homeTaskRailShared";

export function useAcknowledgeTaskDetail(selectedThreadId: string | null | undefined) {
  const workbench = useService(IAgentWorkbench);
  const prevAcknowledgedThreadIdRef = useRef<string | null>(null);
  useEffect(() => {
    const prev = prevAcknowledgedThreadIdRef.current;
    if (!selectedThreadId) {
      prevAcknowledgedThreadIdRef.current = null;
      return;
    }
    if (!isDocumentForegroundVisible()) return;
    if (selectedThreadId === prev) return;
    prevAcknowledgedThreadIdRef.current = selectedThreadId;
    acknowledgeHomeTaskUnread(selectedThreadId);
    const openedThread = workbench.peekThread(selectedThreadId);
    if (
      openedThread &&
      isHomeTaskUnreadDone(openedThread, resolveHomeTaskStatus(openedThread))
    ) {
      markHomeTaskPeekRead(selectedThreadId, resolveHomeTaskPeekReadToken(openedThread));
    }
    if (openedThread?.progress?.canMarkDone) {
      void workbench.taskProgress.markDone(openedThread, true);
    }
  }, [selectedThreadId, workbench]);
}
