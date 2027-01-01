import "./assistantTopbar.css";
import {
  memo,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type MouseEvent,
  type RefObject,
} from "react";
import { useSnapshot } from "valtio";
import { useService } from "@dokod/infra/di";
import { Badge } from "@dokod/ui-system/components/badge";
import { BareIconButton } from "@dokod/ui-system/components/bare-icon-button";
import { Button } from "@dokod/ui-system/components/button";
import { ConfirmationDialog } from "@dokod/ui-system/components/confirmation-dialog";
import { Input } from "@dokod/ui-system/components/input";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@dokod/ui-system/components/dropdown-menu";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@dokod/ui-system/components/popover";
import { OverflowTooltip } from "@dokod/ui-system/components/tooltip";
import { AddIcon, ChevronDownIcon } from "@dokod/ui-system/icons";
import { isImeKeyboardEvent, preventImeSubmit } from "@dokod/ui-system/utils";
import { useDokodI18n } from "../../../i18n";
import { ConfirmPopover } from "../../../shared/ConfirmPopover";
import { QuickTooltip } from "../../../shared/QuickTooltip";
import {
  IAssistantMatters,
  IRouterConversations,
  IAssistantService,
  setupTabId,
  type RouterConversationActivity,
  type RouterConversationRecord,
} from "../contract";

import { consumeCreateAssistantProjectRequest, OPEN_CREATE_PROJECT_EVENT } from "./createAssistantProjectIntent";
import { useFittingTabs, type TabFit } from "./useFittingTabs";
import { SortableRouterConversationTabs, type SortableRouterConversationTabsProps } from "./RouterConversationTabBarSortable";

type TabTriggerProps = Parameters<SortableRouterConversationTabsProps["renderTabTrigger"]>[0];

// Sortable callbacks capture the current index and order. Forward through the
// last committed props so unchanged tabs can skip the tooltip and badge tree.
function RouterConversationTabTrigger(props: TabTriggerProps) {
  const handlers = useRef(props);
  useLayoutEffect(() => {
    handlers.current = props;
  });
  const stable = useMemo(() => ({
    buttonRef: (el: HTMLButtonElement | null) => handlers.current.buttonRef(el),
    onSelect: () => handlers.current.onSelect(),
    onPrefetch: () => handlers.current.onPrefetch?.(),
    onBeginRename: () => handlers.current.onBeginRename?.(),
    onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => handlers.current.onKeyDown(event),
  }), []);
  return (
    <TabTriggerContent
      {...props}
      {...stable}
      onPrefetch={props.onPrefetch && stable.onPrefetch}
      onBeginRename={props.onBeginRename && stable.onBeginRename}
    />
  );
}

const TabTriggerContent = memo(function TabTriggerContent({
  active, title, activity, unreadCount, hasMenu, tooltipTitle,
  buttonRef, onSelect, onPrefetch, onBeginRename, onKeyDown,
}: TabTriggerProps) {
  const showUnreadCount = hasMenu && unreadCount > 0;
  const prefetchTimerRef = useRef<number | null>(null);

  const cancelPrefetch = useCallback(() => {
    if (prefetchTimerRef.current !== null) {
      window.clearTimeout(prefetchTimerRef.current);
      prefetchTimerRef.current = null;
    }
  }, []);

  const schedulePrefetch = useCallback(() => {
    if (!onPrefetch) return;
    cancelPrefetch();
    prefetchTimerRef.current = window.setTimeout(() => {
      prefetchTimerRef.current = null;
      onPrefetch();
    }, 70);
  }, [cancelPrefetch, onPrefetch]);

  useEffect(() => cancelPrefetch, [cancelPrefetch]);

  return (
    <OverflowTooltip
      label={tooltipTitle}
      side="bottom"
      targetSelector=".dokod-router-conversation-tab__title"
      alwaysShow={activity !== "idle" || showUnreadCount}
    >
      <button
        ref={buttonRef}
        type="button"
        role="tab"
        tabIndex={active ? 0 : -1}
        aria-selected={active}
        aria-label={tooltipTitle}
        className="dokod-router-conversation-tab__trigger"
        onMouseEnter={schedulePrefetch}
        onMouseLeave={cancelPrefetch}
        onPointerDown={() => {
          cancelPrefetch();
          onPrefetch?.();
        }}
        onFocus={onPrefetch}
        onClick={onSelect}
        onDoubleClick={
          onBeginRename
            ? event => {
                event.stopPropagation();
                onBeginRename();
              }
            : undefined
        }
        onKeyDown={onKeyDown}
      >
        <span className="dokod-router-conversation-tab__title">
          {title}
        </span>
        {showUnreadCount ? (
          <Badge size="sm" className="dokod-router-conversation-tab__unread tabular-nums" aria-hidden>
            {unreadCount > 9 ? "9+" : unreadCount}
          </Badge>
        ) : activity !== "idle" ? (
          <span aria-hidden className={`dokod-router-conversation-dot dokod-router-conversation-dot--${activity}`} />
        ) : null}
        {hasMenu && <span className="dokod-router-conversation-tab__menu-space" aria-hidden />}
      </button>
    </OverflowTooltip>
  );
});

export const RouterConversationTabBar = memo(function RouterConversationTabBar({
  activityByTabId,
  lastFitRef,
}: {
  activityByTabId: Readonly<Record<string, RouterConversationActivity>>;
  readonly lastFitRef: RefObject<TabFit | null>;
}) {
  const { t } = useDokodI18n();
  const routerConversationsService = useService(IRouterConversations);
  const state = useSnapshot(routerConversationsService.store);
  const assistant = useService(IAssistantService);
  const matters = useService(IAssistantMatters);
  const { agent, loadingMoreRouters, creatingDraftTab, resetMainConfirmId } = useSnapshot(assistant.store);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingValue, setEditingValue] = useState("");
  const [createOpen, setCreateOpen] = useState(false);
  const [createName, setCreateName] = useState("");
  const createInputId = useId();
  // Closing archives a side conversation; resetting the main lives on assistant.store.resetMainConfirmId
  // so both the tab menu and composer `/clear` share one confirmation flow pinned to the target ID.
  const [confirmTarget, setConfirmTarget] = useState<{ id: string; title: string; working: boolean } | null>(null);

  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const tabItemRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const barRef = useRef<HTMLDivElement | null>(null);
  const tabsRef = useRef<HTMLDivElement | null>(null);
  const moreRef = useRef<HTMLButtonElement | null>(null);
  const confirmAnchorRef = useRef<HTMLDivElement | null>(null);
  const editInputRef = useRef<HTMLInputElement | null>(null);
  const createInputRef = useRef<HTMLInputElement | null>(null);
  const createdTabRef = useRef(false);
  const createRequestRef = useRef<AbortController | null>(null);
  const createStagedPromptRef = useRef("");
  const editingInitialValueRef = useRef("");
  const renameSettledRef = useRef(false);
  const lastDragEndAtRef = useRef(0);

  const openTabs = useMemo(() => {
    const routers = new Map(agent?.routers.map(router => [router.routerConversationId, router]));
    const tabs = state.openTabOrder.flatMap((id): RouterConversationRecord[] => {
      const draft = state.drafts[id];
      if (draft) return [{ id, title: draft.profile.title ?? "", local: true, main: false, setup: false }];
      const router = routers.get(id);
      return router
        ? [
            {
              id,
              threadId: id,
              title: router.title,
              local: false,
              main: id === agent?.mainRouterConversationId,
              setup: false,
            },
          ]
        : [];
    });
    // The first slot always exists. Without a main it holds the setup composer and the other tabs follow it;
    // with no other tab there is no bar, and the page is the full-page setup.
    if (!agent || agent.mainRouterConversationId || tabs.length === 0) return tabs;
    return [{ id: setupTabId, title: t("assistant.routerConversations.mainSetup"), local: false, main: false, setup: true }, ...tabs];
  }, [agent, state.openTabOrder, state.drafts, t]);
  const showBar = openTabs.length > 0;
  const showTabList = openTabs.length > 1 || Boolean(agent?.routersNextAfter);
  // The setup slot is selected by an empty active tab id.
  const activeTabId = state.activeTabId === "" && openTabs[0]?.setup ? setupTabId : state.activeTabId;

  useEffect(() => {
    if (!showTabList && editingId) {
      setEditingId(null);
      setEditingValue("");
    }
  }, [editingId, showTabList]);

  useEffect(() => {
    if (!editingId) return;
    const input = editInputRef.current;
    if (input) {
      input.focus();
      input.select();
    }
  }, [editingId]);

  const resolveTitle = (tab: RouterConversationRecord): string => {
    if (tab.title.trim()) return tab.title.trim();
    if (tab.main) return t("assistant.routerConversations.mainConversation");
    return t("assistant.routerConversations.untitled");
  };

  const resolveActivity = (tab: RouterConversationRecord) => {
    const activity = activityByTabId[tab.id];
    if (activity === "waiting") return "waiting";
    if (activity === "failed" || state.unreadFailures[tab.id]) return "failed";
    return "idle";
  };

  const resolveActivityLabel = (activity: RouterConversationActivity, tab: RouterConversationRecord): string => {
    if (activity === "waiting") return t("assistant.routerConversations.statusWaiting");
    if (activity === "failed") {
      return state.unreadFailures[tab.id] === "send"
        ? t("agent.tasks.trailing.failed")
        : t("assistant.routerConversations.statusFailed");
    }
    return "";
  };

  const unreadOf = (tab: RouterConversationRecord): number =>
    tab.id === activeTabId ? 0 : state.replyUnreadCounts[tab.id] ?? 0;

  const isKept = (tab: RouterConversationRecord): boolean => tab.id === activeTabId || tab.id === editingId;
  const hiddenTabIds = useFittingTabs({
    tabs: showTabList ? openTabs.map(tab => {
      const active = tab.id === activeTabId;
      return {
        id: tab.id,
        kept: isKept(tab),
        face: JSON.stringify([active, editingId === tab.id, resolveTitle(tab), unreadOf(tab), resolveActivity(tab)]),
      };
    }) : [],
    barRef,
    tabsRef,
    moreRef,
    itemRefs: tabItemRefs,
    lastFitRef,
  });
  const hiddenTabs = openTabs.filter(tab => !isKept(tab) && hiddenTabIds.includes(tab.id));
  const hiddenUnread = hiddenTabs.reduce((sum, tab) => sum + unreadOf(tab), 0);
  const hiddenActivities = hiddenTabs.map(resolveActivity);
  const hiddenActivity = (["waiting", "failed"] as const).find(activity => hiddenActivities.includes(activity));

  const selectTab = (id: string) => {
    if (id === agent?.mainRouterConversationId && matters.store.selectedMatterId) {
      matters.exitMatter();
    }
    assistant.selectTab(id);
  };

  const beginRename = (tab: RouterConversationRecord) => {
    // The setup slot has no conversation to name.
    if (tab.setup) return;
    const initialValue = tab.title.trim() || resolveTitle(tab);
    editingInitialValueRef.current = initialValue;
    renameSettledRef.current = false;
    setEditingId(tab.id);
    setEditingValue(initialValue);
  };

  const finishRename = (restoreFocusId: string | null) => {
    setEditingId(null);
    setEditingValue("");
    editingInitialValueRef.current = "";
    if (restoreFocusId) {
      requestAnimationFrame(() => {
        tabRefs.current[restoreFocusId]?.focus();
      });
    }
  };

  const commitRename = (restoreFocus = false, valueOverride?: string) => {
    if (!editingId || renameSettledRef.current) return;
    renameSettledRef.current = true;
    const id = editingId;
    const trimmed = (valueOverride ?? editingValue).trim();
    const initialValue = editingInitialValueRef.current;
    finishRename(restoreFocus ? id : null);
    if (!trimmed || trimmed === initialValue) return;
    void assistant.renameTab(id, trimmed);
  };

  const cancelRename = (restoreFocus = false) => {
    if (!editingId || renameSettledRef.current) return;
    renameSettledRef.current = true;
    const id = editingId;
    finishRename(restoreFocus ? id : null);
  };

  const handleRenameKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    event.stopPropagation();
    if (isImeKeyboardEvent(event)) return;
    if (event.key === "Enter") {
      event.preventDefault();
      commitRename(true, event.currentTarget.value);
    } else if (event.key === "Escape") {
      event.preventDefault();
      cancelRename(true);
    }
  };

  const handleTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number, id: string) => {
    if (editingId) return;
    const count = openTabs.length;
    if (count === 0) return;
    let targetIndex: number | null = null;
    if (event.key === "ArrowRight") {
      targetIndex = (index + 1) % count;
    } else if (event.key === "ArrowLeft") {
      targetIndex = (index - 1 + count) % count;
    } else if (event.key === "Home") {
      targetIndex = 0;
    } else if (event.key === "End") {
      targetIndex = count - 1;
    }
    if (targetIndex !== null) {
      event.preventDefault();
      event.stopPropagation();
      const targetTab = openTabs[targetIndex];
      if (!targetTab) return;
      assistant.selectTab(targetTab.id);
      requestAnimationFrame(() => {
        tabRefs.current[targetTab.id]?.focus();
      });
      return;
    }
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      event.stopPropagation();
      assistant.selectTab(id);
    }
  };

  const openCreateDialog = useCallback((stagedPrompt = "") => {
    createRequestRef.current?.abort();
    createRequestRef.current = null;
    createdTabRef.current = false;
    createStagedPromptRef.current = stagedPrompt;
    setCreateName("");
    setCreateOpen(true);
  }, []);

  const closeCreateDialog = useCallback(() => {
    createRequestRef.current?.abort();
    createRequestRef.current = null;
    setCreateOpen(false);
    setCreateName("");
    createStagedPromptRef.current = "";
  }, []);

  const submitCreateProject = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = createName.trim();
    if (!trimmed || createRequestRef.current || creatingDraftTab) return;
    const staged = createStagedPromptRef.current;
    const request = new AbortController();
    createRequestRef.current = request;
    const created = await assistant.createDraftTab(trimmed, request.signal);
    if (request.signal.aborted) return;
    createRequestRef.current = null;
    if (!created) return;
    createdTabRef.current = true;
    if (staged) assistant.stagePrompt(staged);
    closeCreateDialog();
  };

  useEffect(() => () => createRequestRef.current?.abort(), []);

  useEffect(() => {
    if (!showBar) return;
    const consumePending = () => {
      const request = consumeCreateAssistantProjectRequest();
      if (request) requestAnimationFrame(() => openCreateDialog(request.stagedPrompt));
    };
    consumePending();
    window.addEventListener(OPEN_CREATE_PROJECT_EVENT, consumePending);
    return () => window.removeEventListener(OPEN_CREATE_PROJECT_EVENT, consumePending);
  }, [openCreateDialog, showBar]);

  // The main and its setup slot have no close, from the menu or the middle button alike.
  /** Archiving stops running work, so the confirmation says so while work is running or waiting. */
  const isWorking = (tab: RouterConversationRecord): boolean => {
    const activity = activityByTabId[tab.id];
    return activity === "running" || activity === "waiting";
  };

  const requestCloseTab = (tab: RouterConversationRecord) => {
    if (tab.main || tab.setup) return;
    if (tab.local) { void assistant.archiveTab(tab.id); return; }
    confirmAnchorRef.current = tabItemRefs.current[tab.id] ?? null;
    requestAnimationFrame(() => {
      confirmAnchorRef.current = tabItemRefs.current[tab.id] ?? null;
      setConfirmTarget({ id: tab.id, title: resolveTitle(tab), working: isWorking(tab) });
    });
  };

  const requestResetMain = (tab: RouterConversationRecord) => {
    if (!tab.main) return;
    setConfirmTarget(null);
    assistant.requestResetMain?.(tab.id);
  };

  const [confirmBusy, setConfirmBusy] = useState(false);
  const resetMainTab = resetMainConfirmId
    ? openTabs.find(tab => tab.id === resetMainConfirmId && tab.main) ?? null
    : null;
  const modalConfirm = resetMainTab
    ? {
        kind: "reset" as const,
        id: resetMainTab.id,
        title: resolveTitle(resetMainTab),
        working: isWorking(resetMainTab),
      }
    : confirmTarget?.working
      ? { kind: "close" as const, ...confirmTarget }
      : null;

  const confirmTab = async () => {
    if (confirmBusy) return;
    if (modalConfirm?.kind === "reset") {
      const targetId = modalConfirm.id;
      setConfirmBusy(true);
      try {
        await assistant.resetMain(targetId);
      } finally {
        setConfirmBusy(false);
        assistant.cancelResetMain?.();
      }
      return;
    }
    const closeTarget = modalConfirm ?? confirmTarget;
    if (!closeTarget) return;
    void assistant.archiveTab(closeTarget.id);
    setConfirmTarget(null);
  };

  const handleTabAuxClick = (event: MouseEvent<HTMLDivElement>, tab: RouterConversationRecord) => {
    if (tab.main || tab.setup) return;
    if (event.button === 1) {
      event.preventDefault();
      requestCloseTab(tab);
    }
  };

  if (!showBar) return null;

  return (
    <div
      ref={barRef}
      className="dokod-router-conversation-bar"
      data-testid="router-conversation-bar"
    >
      {showTabList ? (
        <div
          ref={tabsRef}
          className="dokod-router-conversation-bar__tabs"
          data-shortened={openTabs.every(tab => isKept(tab) || hiddenTabs.includes(tab)) || undefined}
        >
          <SortableRouterConversationTabs
            openTabs={openTabs}
            hiddenTabs={hiddenTabs}
            activeTabId={activeTabId}
            editingId={editingId}
            editingValue={editingValue}
            setEditingValue={setEditingValue}
            editInputRef={editInputRef}
            tabRefs={tabRefs}
            tabItemRefs={tabItemRefs}
            lastDragEndAtRef={lastDragEndAtRef}
            routerConversationsService={routerConversationsService}
            selectTab={selectTab}
            resolveTitle={resolveTitle}
            resolveActivity={resolveActivity}
            unreadCounts={state.replyUnreadCounts}
            resolveActivityLabel={resolveActivityLabel}
            beginRename={beginRename}
            commitRename={(valueOverride) => commitRename(false, valueOverride)}
            handleRenameKeyDown={handleRenameKeyDown}
            handleTabKeyDown={handleTabKeyDown}
            requestCloseTab={requestCloseTab}
            requestResetMain={requestResetMain}
            handleTabAuxClick={handleTabAuxClick}
            prefetchTab={id => assistant.prefetchTab(id)}
            renderTabTrigger={props => <RouterConversationTabTrigger {...props} />}
          />
        </div>
      ) : null}
      {hiddenTabs.length > 0 ? (
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <button ref={moreRef} type="button" className="dokod-router-conversation-bar__more">
              <span>{t("assistant.routerConversations.moreTabs", { count: hiddenTabs.length })}</span>
              {hiddenUnread > 0 ? (
                <Badge size="sm" className="dokod-router-conversation-tab__unread tabular-nums">
                  {hiddenUnread > 9 ? "9+" : hiddenUnread}
                </Badge>
              ) : hiddenActivity ? (
                <span aria-hidden className={`dokod-router-conversation-dot dokod-router-conversation-dot--${hiddenActivity}`} />
              ) : null}
              <ChevronDownIcon aria-hidden size={12} />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" sideOffset={6} collisionPadding={12} className="min-w-[164px] max-w-[280px]">
            {hiddenTabs.map(tab => {
              const activity = resolveActivity(tab);
              const unread = unreadOf(tab);
              return (
                <DropdownMenuItem key={tab.id} onSelect={() => selectTab(tab.id)}>
                  <span className="min-w-0 flex-1 truncate">{resolveTitle(tab)}</span>
                  {unread > 0 ? (
                    <Badge size="sm" className="dokod-router-conversation-tab__unread tabular-nums">
                      {unread > 9 ? "9+" : unread}
                    </Badge>
                  ) : activity !== "idle" ? (
                    <span
                      role="img"
                      aria-label={resolveActivityLabel(activity, tab)}
                      className={`dokod-router-conversation-dot dokod-router-conversation-dot--${activity}`}
                    />
                  ) : null}
                </DropdownMenuItem>
              );
            })}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
      {agent?.routersNextAfter && (
        <Button type="button" variant="ghost" size="sm" disabled={loadingMoreRouters}
          className="shrink-0"
          onClick={() => void assistant.loadMoreRouters()}>
          {t("assistant.routerConversations.loadMore")}
        </Button>
      )}
      <Popover
        open={createOpen}
        onOpenChange={open => {
          if (open) openCreateDialog();
          else closeCreateDialog();
        }}
      >
        <QuickTooltip
          label={t("assistant.routerConversations.newTabLabel")}
          side="bottom"
          disabled={createOpen}
        >
          <PopoverTrigger asChild>
            <BareIconButton
              type="button"
              size="sm"
              className="dokod-router-conversation-bar__add text-[var(--text-secondary)]"
              aria-label={t("assistant.routerConversations.newTabLabel")}
              title=""
            >
              <AddIcon size={15} aria-hidden />
            </BareIconButton>
          </PopoverTrigger>
        </QuickTooltip>
        <PopoverContent
          align="start"
          side="bottom"
          sideOffset={8}
          collisionPadding={12}
          mobilePresentation="anchored"
          className="w-72 gap-3 p-3.5"
          onOpenAutoFocus={event => {
            event.preventDefault();
            createInputRef.current?.focus();
          }}
          onCloseAutoFocus={event => {
            if (createdTabRef.current) {
              createdTabRef.current = false;
              event.preventDefault();
            }
          }}
        >
          <form onKeyDown={preventImeSubmit} onSubmit={submitCreateProject} className="flex flex-col gap-2.5">
            <label htmlFor={createInputId} className="type-small-strong text-[var(--text-primary)]">
              {t("assistant.routerConversations.createDialogTitle")}
            </label>
            <Input
              ref={createInputRef}
              id={createInputId}
              value={createName}
              disabled={creatingDraftTab}
              maxLength={80}
              placeholder={t("assistant.routerConversations.createNamePlaceholder")}
              onChange={event => setCreateName(event.target.value)}
            />
            <div className="flex items-center justify-end gap-1.5 pt-0.5">
              <Button
                type="button"
                variant="ghost"
                size="xs"
                onClick={closeCreateDialog}
              >
                {t("common.actions.cancel")}
              </Button>
              <Button
                type="submit"
                variant="default"
                size="xs"
                disabled={!createName.trim() || creatingDraftTab}
                aria-busy={creatingDraftTab}
              >
                {t("assistant.routerConversations.createConfirmAction")}
              </Button>
            </div>
          </form>
        </PopoverContent>
      </Popover>

      {modalConfirm ? (
        <ConfirmationDialog
          open
          tone="destructive"
          confirmBusy={confirmBusy}
          onOpenChange={open => {
            if (!open && !confirmBusy) {
              if (modalConfirm.kind === "reset") assistant.cancelResetMain?.();
              else setConfirmTarget(null);
            }
          }}
          title={
            modalConfirm.kind === "reset"
              ? t("assistant.routerConversations.resetMainConfirmTitle")
              : t("assistant.routerConversations.closeConfirmTitle")
          }
          description={[
            modalConfirm.kind === "reset"
              ? t("assistant.routerConversations.resetMainConfirmDescription", { title: modalConfirm.title })
              : t("assistant.routerConversations.closeConfirmDescription", { title: modalConfirm.title }),
            modalConfirm.working ? t("assistant.routerConversations.archiveStopsWork") : "",
          ].filter(Boolean).join(" ")}
          cancelLabel={t("common.actions.cancel")}
          confirmLabel={
            modalConfirm.kind === "reset"
              ? t("assistant.routerConversations.resetMainConfirmAction")
              : t("assistant.routerConversations.closeConfirmAction")
          }
          onConfirm={() => void confirmTab()}
        />
      ) : confirmTarget ? (
        <ConfirmPopover
          open
          align="start"
          tone="destructive"
          confirmBusy={confirmBusy}
          onOpenChange={open => {
            if (!open && !confirmBusy) setConfirmTarget(null);
          }}
          anchorVirtualRef={confirmAnchorRef}
          title={t("assistant.routerConversations.closeConfirmTitle")}
          description={t("assistant.routerConversations.closeConfirmDescription", { title: confirmTarget.title })}
          cancelLabel={t("common.actions.cancel")}
          confirmLabel={t("assistant.routerConversations.closeConfirmAction")}
          onConfirm={() => void confirmTab()}
        />
      ) : null}
    </div>
  );
});
