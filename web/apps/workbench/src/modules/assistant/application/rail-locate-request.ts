import { subscribeKey } from "valtio/vanilla/utils";
import { DEFAULT_TASK_LOCATE_BUDGET } from "../domain/taskLocateBudget";
import type { AgentWorkbenchService } from "../../agent/contract";
import type { RouterConversationsController } from "../contract";

/** The selected tab may change once as part of this lookup. Any other switch,
 * including switching away and back, or a new drawer supersedes the request. */
export function startRailLocateRequest(
  taskThreadId: string,
  tabs: Pick<RouterConversationsController["store"], "activeTabId">,
  workbench: Pick<AgentWorkbenchService["store"], "taskDrawerOpenSeq">,
  onCancel: () => void,
  onTimeout: () => void,
) {
  const controller = new AbortController();
  const { signal } = controller;
  const drawerSeq = workbench.taskDrawerOpenSeq;
  let selected = tabs.activeTabId;
  let opening: string | undefined;
  const cancel = () => controller.abort();
  const timeout = setTimeout(() => {
    cancel();
    onTimeout();
  }, DEFAULT_TASK_LOCATE_BUDGET.timeoutMs);
  const releaseTab = subscribeKey(tabs, "activeTabId", id => {
    if (opening === id) {
      selected = id;
      opening = undefined;
    } else cancel();
  }, true);
  const releaseDrawer = subscribeKey(workbench, "taskDrawerOpenSeq", cancel, true);
  signal.addEventListener("abort", () => {
    clearTimeout(timeout);
    releaseTab();
    releaseDrawer();
    onCancel();
  }, { once: true });
  return {
    taskThreadId, signal, cancel,
    expectTab(id: string) { opening = selected === id ? undefined : id; },
    isCurrent: () => !signal.aborted && tabs.activeTabId === selected && workbench.taskDrawerOpenSeq === drawerSeq,
  };
}
