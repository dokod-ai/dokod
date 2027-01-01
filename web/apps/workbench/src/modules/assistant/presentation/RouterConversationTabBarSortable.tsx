import { useEffect, useRef, type KeyboardEvent, type MouseEvent, type MutableRefObject } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@dokod/ui-system/components/dropdown-menu";
import {
  Sortable,
  SortableContent,
  SortableItem,
} from "@dokod/ui-system/components/sortable";
import {
  CheckAllLinedIcon,
  EditIcon,
  MoreHorizontalIcon,
  RotateCcwIcon,
} from "@dokod/ui-system/icons";
import { useDokodI18n } from "../../../i18n";
import {
  type RouterConversationActivity,
  type RouterConversationRecord,
  type RouterConversationsController,
} from "../contract";

export interface SortableRouterConversationTabsProps {
  readonly openTabs: readonly RouterConversationRecord[];
  /** Open tabs that do not fit in the bar and are listed in its menu. */
  readonly hiddenTabs: readonly RouterConversationRecord[];
  readonly activeTabId: string;
  readonly editingId: string | null;
  readonly editingValue: string;
  readonly setEditingValue: (value: string) => void;
  readonly editInputRef: MutableRefObject<HTMLInputElement | null>;
  readonly tabRefs: MutableRefObject<Record<string, HTMLButtonElement | null>>;
  readonly tabItemRefs: MutableRefObject<Record<string, HTMLDivElement | null>>;
  readonly lastDragEndAtRef: MutableRefObject<number>;
  readonly selectTab: (id: string) => void;
  readonly routerConversationsService: RouterConversationsController;
  readonly resolveTitle: (tab: RouterConversationRecord) => string;
  readonly resolveActivity: (tab: RouterConversationRecord) => RouterConversationActivity;
  readonly unreadCounts: Readonly<Record<string, number>>;
  readonly resolveActivityLabel: (activity: RouterConversationActivity, tab: RouterConversationRecord) => string;
  readonly beginRename: (tab: RouterConversationRecord) => void;
  readonly commitRename: (valueOverride?: string) => void;
  readonly handleRenameKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void;
  readonly handleTabKeyDown: (event: KeyboardEvent<HTMLButtonElement>, index: number, id: string) => void;
  readonly requestCloseTab: (tab: RouterConversationRecord) => void;
  readonly requestResetMain: (tab: RouterConversationRecord) => void;
  readonly handleTabAuxClick: (event: MouseEvent<HTMLDivElement>, tab: RouterConversationRecord) => void;
  readonly renderTabTrigger: (props: {
    readonly active: boolean;
    readonly title: string;
    readonly activity: RouterConversationActivity;
    readonly unreadCount: number;
    readonly hasMenu: boolean;
    readonly tooltipTitle: string;
    readonly buttonRef: (el: HTMLButtonElement | null) => void;
    readonly onSelect: () => void;
    readonly onPrefetch?: () => void;
    readonly onBeginRename?: () => void;
    readonly onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => void;
  }) => React.ReactNode;
  readonly prefetchTab?: (id: string) => void;
}

export function SortableRouterConversationTabs({
  openTabs,
  hiddenTabs,
  activeTabId,
  editingId,
  editingValue,
  setEditingValue,
  editInputRef,
  tabRefs,
  tabItemRefs,
  lastDragEndAtRef,
  routerConversationsService,
  selectTab,
  resolveTitle,
  resolveActivity,
  unreadCounts,
  resolveActivityLabel,
  beginRename,
  commitRename,
  handleRenameKeyDown,
  handleTabKeyDown,
  requestCloseTab,
  requestResetMain,
  handleTabAuxClick,
  renderTabTrigger,
  prefetchTab,
}: SortableRouterConversationTabsProps) {
  const { t } = useDokodI18n();
  const skipMenuCloseFocusRef = useRef(false);
  const renameComposingRef = useRef(false);
  const pendingRenameBlurRef = useRef(false);
  useEffect(() => {
    if (!editingId) {
      renameComposingRef.current = false;
      pendingRenameBlurRef.current = false;
    }
  }, [editingId]);
  const pinnedEntries: Array<{ tab: RouterConversationRecord; index: number }> = [];
  const draggableEntries: Array<{ tab: RouterConversationRecord; index: number }> = [];
  openTabs.forEach((tab, index) => {
    if (hiddenTabs.includes(tab)) return;
    if (tab.main || tab.setup) pinnedEntries.push({ tab, index });
    else draggableEntries.push({ tab, index });
  });
  const draggableTabIds = draggableEntries.map(entry => entry.tab.id);
  const canReorderSideTabs = draggableEntries.length > 1;

  const renderTabCard = (tab: RouterConversationRecord, index: number) => {
    const active = tab.id === activeTabId;
    const editing = !tab.setup && editingId === tab.id;
    const title = resolveTitle(tab);
    const activity = resolveActivity(tab);
    const activityLabel = resolveActivityLabel(activity, tab);
    const unreadCount = active ? 0 : unreadCounts[tab.id] ?? 0;
    const labels = [
      activityLabel,
      unreadCount > 0 ? t("assistant.routerConversations.statusUnread", { count: unreadCount }) : "",
    ].filter(Boolean);
    const tooltipTitle = labels.length ? `${title} (${labels.join(", ")})` : title;

    return (
      <div
        ref={el => {
          tabItemRefs.current[tab.id] = el;
        }}
        data-active={active ? "true" : "false"}
        data-unread={unreadCount > 0 || undefined}
        data-setup={tab.setup ? "true" : undefined}
        className="dokod-router-conversation-tab"
        onClickCapture={event => {
          if (Date.now() - lastDragEndAtRef.current < 200) {
            event.stopPropagation();
          }
        }}
        onAuxClick={event => handleTabAuxClick(event, tab)}
      >
        {editing ? (
          <div className="dokod-router-conversation-tab__edit-wrap">
            <input
              ref={editInputRef}
              type="text"
              className="dokod-router-conversation-tab__input"
              value={editingValue}
              placeholder={t("assistant.routerConversations.renamePlaceholder")}
              aria-label={t("assistant.routerConversations.renamePlaceholder")}
              onPointerDown={event => event.stopPropagation()}
              onMouseDown={event => event.stopPropagation()}
              onClick={event => event.stopPropagation()}
              onChange={event => setEditingValue(event.target.value)}
              onCompositionStart={() => {
                renameComposingRef.current = true;
                pendingRenameBlurRef.current = false;
              }}
              onCompositionEnd={event => {
                renameComposingRef.current = false;
                setEditingValue(event.currentTarget.value);
                if (pendingRenameBlurRef.current) {
                  pendingRenameBlurRef.current = false;
                  commitRename(event.currentTarget.value);
                }
              }}
              onKeyDown={handleRenameKeyDown}
              onBlur={event => {
                const input = event.currentTarget;
                if (renameComposingRef.current) {
                  pendingRenameBlurRef.current = true;
                  window.setTimeout(() => {
                    if (pendingRenameBlurRef.current && document.activeElement !== input) {
                      renameComposingRef.current = false;
                      pendingRenameBlurRef.current = false;
                      commitRename(input.value);
                    }
                  }, 0);
                  return;
                }
                commitRename(input.value);
              }}
            />
            {activity !== "idle" && (
              <span aria-hidden className={`dokod-router-conversation-dot dokod-router-conversation-dot--${activity}`} />
            )}
          </div>
        ) : (
          renderTabTrigger({
            active,
            title,
            activity,
            unreadCount,
            hasMenu: !tab.setup,
            tooltipTitle,
            buttonRef: el => {
              tabRefs.current[tab.id] = el;
            },
            onSelect: () => {
              if (Date.now() - lastDragEndAtRef.current < 200) return;
              selectTab(tab.id);
            },
            onPrefetch:
              !active && !tab.local && !tab.setup && prefetchTab
                ? () => prefetchTab(tab.id)
                : undefined,
            onBeginRename: tab.setup ? undefined : () => beginRename(tab),
            onKeyDown: event => handleTabKeyDown(event, index, tab.id),
          })
        )}

        {!editing && !tab.setup ? (
          <div className="dokod-router-conversation-tab__controls">
            <DropdownMenu modal={false}>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  className="dokod-router-conversation-tab__menu-btn"
                  aria-label={t("assistant.routerConversations.moreActionsAria")}
                  onPointerDown={event => event.stopPropagation()}
                  onMouseDown={event => event.stopPropagation()}
                  onClick={event => event.stopPropagation()}
                >
                  <MoreHorizontalIcon aria-hidden size={13} />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="end"
                sideOffset={6}
                collisionPadding={12}
                className="min-w-[164px]"
                onCloseAutoFocus={event => {
                  if (skipMenuCloseFocusRef.current) {
                    skipMenuCloseFocusRef.current = false;
                    event.preventDefault();
                  }
                }}
              >
                <DropdownMenuItem
                  onSelect={() => {
                    skipMenuCloseFocusRef.current = true;
                    beginRename(tab);
                  }}
                >
                  <EditIcon aria-hidden size={14} />
                  <span>{t("assistant.routerConversations.rename")}</span>
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                {tab.main ? (
                  <DropdownMenuItem
                    onSelect={() => {
                      skipMenuCloseFocusRef.current = true;
                      requestResetMain(tab);
                    }}
                  >
                    <RotateCcwIcon aria-hidden size={14} />
                    <span>{t("assistant.routerConversations.resetMain")}</span>
                  </DropdownMenuItem>
                ) : (
                  <DropdownMenuItem
                    onSelect={() => {
                      skipMenuCloseFocusRef.current = true;
                      requestCloseTab(tab);
                    }}
                  >
                    <CheckAllLinedIcon aria-hidden size={14} />
                    <span>{t("assistant.routerConversations.closeTab")}</span>
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        ) : null}
      </div>
    );
  };

  return (
    <div
      className="dokod-router-conversation-bar__sortable-list"
      role="tablist"
      aria-label={t("assistant.routerConversations.tabListAria")}
    >
      {/* Keep the main (or setup slot) outside Sortable so side tabs can never swap positions with it. */}
      {pinnedEntries.map(({ tab, index }) => (
        <div key={tab.id} className="contents">
          {renderTabCard(tab, index)}
        </div>
      ))}
      {draggableEntries.length > 0 ? (
        <Sortable<string>
          orientation="horizontal"
          flatCursor
          value={draggableTabIds}
          onDragEnd={() => {
            lastDragEndAtRef.current = Date.now();
          }}
          onDragCancel={() => {
            lastDragEndAtRef.current = Date.now();
          }}
          onValueChange={nextIds => {
            const pinnedRealIds = openTabs.filter(tab => tab.main).map(tab => tab.id);
            // Tabs left out of the bar keep their places; the others take the new order around them.
            const moved = [...nextIds];
            const sideIds = openTabs
              .filter(tab => !tab.main && !tab.setup)
              .map(tab => hiddenTabs.includes(tab) ? tab.id : moved.shift() ?? tab.id);
            routerConversationsService.setOpenTabOrder([...pinnedRealIds, ...sideIds]);
          }}
          accessibility={{
            announcements: {
              onDragStart: ({ active }) => t("common.sortable.pickedUp", { id: String(active.id) }),
              onDragOver: ({ active, over }) =>
                over
                  ? t("common.sortable.movedOver", { id: String(active.id), over: String(over.id) })
                  : undefined,
              onDragEnd: ({ active, over }) =>
                over
                  ? t("common.sortable.dropped", { id: String(active.id) })
                  : t("common.sortable.cancelled", { id: String(active.id) }),
              onDragCancel: ({ active }) =>
                t("common.sortable.reorderCancelled", { id: String(active.id) }),
            },
            screenReaderInstructions: {
              draggable: t("common.sortable.instructions"),
            },
          }}
        >
          <SortableContent asChild>
            <div className="dokod-router-conversation-bar__sortable-list">
              {draggableEntries.map(({ tab, index }) => (
                <SortableItem
                  key={tab.id}
                  value={tab.id}
                  asChild
                  asHandle={canReorderSideTabs}
                  className="touch-pan-x"
                >
                  {renderTabCard(tab, index)}
                </SortableItem>
              ))}
            </div>
          </SortableContent>
        </Sortable>
      ) : null}
    </div>
  );
}
