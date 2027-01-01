import type { ReactNode } from "react";
import { useService } from "@dokod/infra/di";
import { playUiSound } from "@dokod/ui-system/sound";
import { toast } from "@dokod/ui-system/components/sonner";
import { useDokodI18n } from "../../../i18n";
import { usePaneSnapshot } from "../../../shared/useVisibleSnapshot";
import { IAgentWorkbench, workbenchSidebarScopeKey } from "../../agent/contract";
import { IAssistantMatters, IAssistantService } from "../contract";
import { HomeTaskDetailPane } from "./HomeTaskDetailPane";
import {
  buildHomeTaskAgentMeta,
  resolveHomeTaskStatus,
  taskHandoffMention,
  useHomeTaskComputers,
} from "./TaskPeekCard";
import { useAcknowledgeTaskDetail } from "./useAcknowledgeTaskDetail";
import { useTaskArchive } from "./useTaskArchive";
import "./taskDetailDrawer.css";

export default function MatterTaskDetail({
  threadId,
  backButton,
}: {
  threadId: string;
  backButton: ReactNode;
}) {
  const { t } = useDokodI18n();
  const workbench = useService(IAgentWorkbench);
  const assistant = useService(IAssistantService);
  const matters = useService(IAssistantMatters);
  const { surface, assistantThreadId, threadsById } = usePaneSnapshot(workbench.store);
  const { detailById, selectedMatterId, detailTaskLocate } = usePaneSnapshot(matters.store);
  const detail = detailById[selectedMatterId];
  const roundLocate = detailTaskLocate?.threadId === threadId ? detailTaskLocate : undefined;
  const computers = useHomeTaskComputers(true);
  const { actions, dialog } = useTaskArchive(workbench, { layer: "nested" });
  useAcknowledgeTaskDetail(threadId);

  const back = () => matters.controller?.selectTaskDetail();
  const locate = async (id: string, inputId?: string) => {
    const step = detail?.milestones.findLast(
      (item) => item.taskThreadId === id && (!inputId || item.sourceInputId === inputId),
    );
    try {
      if (!step || (await matters.controller?.locateMilestoneInSlice(selectedMatterId, step)) === "missing") {
        toast(t("assistant.tasksRail.actions.locateUnavailable"));
      }
    } catch {
      toast.error(t("assistant.tasksRail.actions.locateFailed"));
    }
  };

  return (
    <>
      <HomeTaskDetailPane
        threadId={threadId}
        bodyReady
        knownThread={threadsById[threadId] ?? detail?.tasks.find((task) => task.id === threadId)}
        canPinSplit={false}
        backButton={backButton}
        roundLocate={roundLocate}
        onConsumeRoundLocate={(nonce) => matters.controller?.consumeTaskDetailLocate(nonce)}
        computerScopeKey={workbenchSidebarScopeKey({ surface, assistantThreadId })}
        resolveAgentMeta={(thread) => buildHomeTaskAgentMeta(thread, { ...computers, management: workbench.management, t })}
        onSelectThread={(id) => matters.controller?.selectTaskDetail(id)}
        onLocateInConversation={locate}
        onHandoffTask={(id, title, draft) => {
          const mention = taskHandoffMention(id, title);
          if (mention) assistant.stageMention(draft ? `${mention} ${draft}` : mention);
        }}
        onTogglePinned={(id) => {
          playUiSound("tick");
          void workbench.toggleThreadPinned(id);
        }}
        onToggleArchive={(id, archived) => {
          if (archived) {
            void actions.unarchive([id]);
            return;
          }
          const thread = workbench.peekThread(id);
          actions.confirmThen(thread ? resolveHomeTaskStatus(thread) : undefined, () => {
            void actions.archive([id]);
            back();
          });
        }}
        onClose={back}
      />
      {dialog}
    </>
  );
}
