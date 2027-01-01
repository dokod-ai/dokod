import type { Computer } from "@dokod/sdk";
import { useService } from "@dokod/infra/di";
import { memo, useCallback, useEffect, useMemo, useState } from "react";
import { usePaneSnapshot, usePaneVisibility, useVisibleSnapshot } from "../../../shared/useVisibleSnapshot";
import { IAssistantInbox } from "../../assistant/contract";
import { IComputerDirectory } from "../../computer-directory/contract";
import { acquirePinHubPinnedVisibility } from "../application/pinHubVisibility";
import { IAgentWorkbench, type ListedThreads } from "../contract";
import { resolvePinHubInboxHintMode, resolvePinnedTaskTotalCount } from "../domain/pinHubAggregation";
import { ThreadPinnedBar, type ThreadPinnedBarProps } from "./ThreadPinnedBar";
import { useListedThreads } from "./useListedThreads";

const selectPinnedTasks = ({ byId, sections }: ListedThreads) =>
  sections.pinned.ids.flatMap((id) => byId.get(id) ?? []);

export const ConnectedThreadPinHub = memo(function ConnectedThreadPinHub({
  onOpenTask,
  readOnly,
  ...rest
}: Omit<
  ThreadPinnedBarProps,
  | "pinnedTasks"
  | "pinnedTasksLoaded"
  | "pinnedTasksTotalCount"
  | "pinnedTasksHasMore"
  | "pinnedTasksNextCursor"
  | "pinnedTasksLoading"
  | "pinnedTasksError"
  | "workspaces"
  | "onOpenTask"
  | "onUnpinTask"
  | "onLoadMoreTasks"
  | "pinnedInboxItems"
  | "onOpenInbox"
  | "onUnpinInbox"
  | "onOpenHub"
  | "onOpenChange"
> & {
  readonly onOpenTask: (threadId: string) => void;
}) {
  const paneVisible = usePaneVisibility();
  const [hubOpen, setHubOpen] = useState(false);
  const activeHubOpen = paneVisible && hubOpen;
  const account = useService(IAgentWorkbench);
  const inbox = useService(IAssistantInbox);
  const computerDirectoryService = useService(IComputerDirectory);
  const taskProgressSnap = usePaneSnapshot(account.taskProgress.store);
  const workspaceCatalogSnap = useVisibleSnapshot(computerDirectoryService.store, activeHubOpen);
  const inboxStoreSnap = usePaneSnapshot(inbox.store);
  const pinnedTasksSection = taskProgressSnap.sections.pinned;

  const pinnedTasks = useListedThreads(selectPinnedTasks, paneVisible);

  const activePinnedTaskCount = useMemo(() => {
    if (readOnly) return 0;
    let count = 0;
    for (const task of pinnedTasks) {
      if (task.status !== "closed" && task.status !== "deleted" && task.pinned === true) {
        count += 1;
      }
    }
    return resolvePinnedTaskTotalCount(
      taskProgressSnap.counts.pinned,
      count,
      Boolean(pinnedTasksSection.cursor),
    );
  }, [
    pinnedTasks,
    pinnedTasksSection.cursor,
    readOnly,
    taskProgressSnap.counts.pinned,
  ]);
  const activePinnedInboxCount = useMemo(() => {
    if (readOnly) return 0;
    let count = 0;
    for (const item of inboxStoreSnap.pinnedItems) {
      if (item.state === "active" && item.pinned === true) {
        count += 1;
      }
    }
    return count;
  }, [inboxStoreSnap.pinnedItems, readOnly]);
  const totalPinnedCount = activePinnedTaskCount + activePinnedInboxCount;
  const inboxHintMode = resolvePinHubInboxHintMode({
    readOnly,
    paneVisible,
    hubOpen,
    totalPinnedCount,
  });

  useEffect(() => {
    if (readOnly || !paneVisible) return;
    account.taskProgress.activateCounts();
    void inbox.ensurePinnedLoaded();
  }, [account.taskProgress, inbox, paneVisible, readOnly]);

  useEffect(() => {
    if (readOnly || !activeHubOpen) return;
    return acquirePinHubPinnedVisibility(account.taskProgress);
  }, [account.taskProgress, activeHubOpen, readOnly]);

  useEffect(() => {
    if (inboxHintMode === "none") return;
    let deferredUntilVisible = false;
    const releaseProbeWatcher =
      inboxHintMode === "closed-empty-probe"
        ? inbox.acquirePinnedProbeWatcher()
        : null;
    const triggerRefresh = () => {
      if (inboxHintMode === "open-full-reload") {
        void inbox.reloadPinnedItems();
      } else {
        void inbox.probePinnedPresenceFromRealtime();
      }
    };
    const handleInboxChanged = () => {
      if (document.visibilityState === "visible") {
        deferredUntilVisible = false;
        triggerRefresh();
        return;
      }
      deferredUntilVisible = true;
    };
    const handleVisibilityChange = () => {
      if (deferredUntilVisible && document.visibilityState === "visible") {
        deferredUntilVisible = false;
        triggerRefresh();
      }
    };
    const unsubHint = account.onRealtimeHint("dokod.inbox.changed", {
      apply: handleInboxChanged,
      reread: handleInboxChanged,
    });
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      unsubHint();
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      releaseProbeWatcher?.();
    };
  }, [account, inbox, inboxHintMode]);

  const handleOpenHub = useCallback(() => {
    if (readOnly) return;
    if (account.taskProgress.store.sections.pinned.loaded) {
      account.taskProgress.reloadPinned();
    }
    void inbox.reloadPinnedItems();
  }, [account.taskProgress, inbox, readOnly]);

  const handleUnpinTask = useCallback(
    (threadId: string) => {
      void account.setThreadPinned(threadId, false);
    },
    [account],
  );

  const handleLoadMoreTasks = useCallback(() => {
    void account.taskProgress.loadMore("pinned");
  }, [account.taskProgress]);

  const handleOpenInbox = useCallback(
    (itemId: string) => {
      inbox.select(itemId);
    },
    [inbox],
  );

  const handleUnpinInbox = useCallback(
    (item: Parameters<typeof inbox.setPinned>[0]) => {
      void inbox.setPinned(item);
    },
    [inbox],
  );

  return (
    <ThreadPinnedBar
      {...rest}
      readOnly={readOnly}
      pinnedTasks={readOnly ? undefined : pinnedTasks}
      pinnedTasksLoaded={pinnedTasksSection.loaded}
      pinnedTasksTotalCount={readOnly ? undefined : taskProgressSnap.counts.pinned}
      pinnedTasksHasMore={readOnly ? false : Boolean(pinnedTasksSection.cursor)}
      pinnedTasksNextCursor={readOnly ? "" : pinnedTasksSection.cursor}
      pinnedTasksLoading={readOnly ? false : pinnedTasksSection.loading}
      pinnedTasksError={readOnly ? "" : pinnedTasksSection.error}
      workspaces={readOnly ? undefined : (workspaceCatalogSnap.directory.computers as Computer[])}
      onOpenTask={readOnly ? undefined : onOpenTask}
      onUnpinTask={readOnly ? undefined : handleUnpinTask}
      onLoadMoreTasks={readOnly ? undefined : handleLoadMoreTasks}
      pinnedInboxItems={readOnly ? undefined : (inboxStoreSnap.pinnedItems as unknown as ThreadPinnedBarProps["pinnedInboxItems"])}
      onOpenInbox={readOnly ? undefined : handleOpenInbox}
      onUnpinInbox={readOnly ? undefined : handleUnpinInbox}
      onOpenHub={readOnly ? undefined : handleOpenHub}
      onOpenChange={readOnly ? undefined : setHubOpen}
    />
  );
});
