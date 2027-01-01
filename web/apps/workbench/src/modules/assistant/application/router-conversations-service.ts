import { proxy } from "valtio/vanilla";
import type { CreateRouterInput, RouterSummary } from "@dokod/sdk";
import type { RouterConversationActivity, RouterConversationsController, RouterDraft } from "../contract";
import { ASSISTANT_TABS_STORAGE_KEY_PREFIX } from "../../../shared/assistantBootPrefs";
import {
  hasStoredDraft,
  migrateLegacyAssistantTabsDrafts,
  routerDraftKey,
} from "../../../shared/chat/composerDraftPersistence";

interface TabPreferences {
  openTabOrder: string[];
  activeTabId: string;
  unreadCounts: Record<string, number>;
  receipts: Record<string, string[]>;
}

type TabState = TabPreferences & {
  replyUnreadCounts: Record<string, number>;
  drafts: Record<string, RouterDraft>;
  runActivity: Record<string, RouterConversationActivity>;
  pendingQuestions: Record<string, boolean>;
  unreadFailures: Partial<Record<string, "send" | "run">>;
};

const MAX_RECEIPTS_PER_TAB = 64;

function recoverDraftProfile(value: unknown): CreateRouterInput | undefined {
  if (!value || typeof value !== "object" || !("profile" in value)) return;
  const { profile } = value;
  if (!profile || typeof profile !== "object" || !("computerId" in profile) || typeof profile.computerId !== "string" ||
      !("agentKey" in profile) || typeof profile.agentKey !== "string" ||
      !("modelSourceId" in profile) || typeof profile.modelSourceId !== "string" ||
      !("model" in profile) || typeof profile.model !== "string") return;
  return {
    computerId: profile.computerId,
    agentKey: profile.agentKey,
    modelSourceId: profile.modelSourceId,
    model: profile.model,
    ...("title" in profile && typeof profile.title === "string" ? { title: profile.title } : {}),
    ...("reasoningEffort" in profile && typeof profile.reasoningEffort === "string" ? { reasoningEffort: profile.reasoningEffort } : {}),
  };
}

function preferences(
  key: string,
  accountId: string,
): { state: TabState; savedMainId: string | undefined } {
  const empty: TabState = { openTabOrder: [], activeTabId: "", unreadCounts: {}, replyUnreadCounts: {}, unreadFailures: {}, receipts: {}, runActivity: {}, pendingQuestions: {}, drafts: {} };
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? "null");
    if (!saved || !Array.isArray(saved.openTabOrder)) return { state: empty, savedMainId: undefined };
    const order: string[] = saved.openTabOrder.filter((id: unknown): id is string => typeof id === "string" && id !== "");
    const savedMainId = typeof saved.mainId === "string" ? saved.mainId : undefined;
    const drafts: Record<string, RouterDraft> = {};
    const unreadCounts: Record<string, number> = {};
    const receipts: Record<string, string[]> = {};
    for (const id of order) {
      const profile = recoverDraftProfile(saved.drafts?.[id]);
      if (profile && hasStoredDraft(routerDraftKey(id), accountId)) {
        drafts[id] = { profile };
      }
      const count = saved.unreadCounts?.[id] ?? (saved.unread?.[id] === true ? 1 : 0);
      if (id !== saved.activeTabId && Number.isSafeInteger(count) && count > 0) unreadCounts[id] = count;
      const keys = saved.receipts?.[id];
      if (Array.isArray(keys)) {
        receipts[id] = keys.filter((k): k is string => typeof k === "string").slice(-MAX_RECEIPTS_PER_TAB);
      }
    }
    return {
      savedMainId,
      state: {
        drafts,
        openTabOrder: [...new Set<string>(order)],
        activeTabId: order.includes(saved.activeTabId) ? saved.activeTabId : "",
        unreadCounts,
        replyUnreadCounts: {},
        unreadFailures: {},
        receipts,
        runActivity: {},
        pendingQuestions: {},
      },
    };
  } catch {
    return { state: empty, savedMainId: undefined };
  }
}

export class RouterConversationsService implements RouterConversationsController {
  declare readonly _serviceBrand: undefined;
  private readonly key: string;
  private readonly hasDraftContent: (draftId: string) => boolean;
  readonly store: TabState;
  // The main conversation as the server last reported it; "" when it has none.
  private mainId = "";
  private hasConfirmedMainId = false;
  private readonly selectedAt = new Map<string, number>();
  private selectionRevision = 0;
  get activeTabRevision(): number { return this.selectionRevision; }

  constructor(
    accountId: string,
    hasDraftContent?: (draftId: string) => boolean,
  ) {
    this.key = ASSISTANT_TABS_STORAGE_KEY_PREFIX + accountId;
    migrateLegacyAssistantTabsDrafts(accountId);
    this.hasDraftContent = hasDraftContent ?? ((draftId) => hasStoredDraft(routerDraftKey(draftId), accountId));
    const loaded = preferences(this.key, accountId);
    this.store = proxy(loaded.state);
    if (loaded.savedMainId !== undefined) {
      this.mainId = loaded.savedMainId;
      this.hasConfirmedMainId = true;
    }
  }

  /**
   * Returns whether `id` represents the account's default main conversation
   * (used on cold boot to claim the default Home prefetch without duplicating GETs).
   */
  isLikelyMain(id: string): boolean {
    if (!id) return true;
    if (this.store.drafts[id] || id.startsWith("draft-")) return false;
    if (this.hasConfirmedMainId) {
      return this.mainId !== "" && id === this.mainId;
    }
    return this.store.openTabOrder[0] === id;
  }

  /**
   * The server decides which Router is the main; the main is pinned to the first tab, the rest keep the local order.
   * The first slot always exists: without a main it is the setup slot, selected by an empty active tab id.
   */
  reconcile(
    routers: readonly RouterSummary[],
    mainId: string,
    preferredFallbackId?: string,
    options: { readonly keepUnlisted?: boolean } = {},
  ): void {
    const state = this.store;
    const previousMain = this.mainId;
    this.mainId = mainId;
    this.hasConfirmedMainId = true;
    const ids = new Set(routers.map(router => router.routerConversationId));
    // While a local draft's createAndSend is in flight, realtime hints can report
    // the newly committed Router before the HTTP response returns; hold off
    // appending unknown server IDs until replaceDraft claims its slot.
    const creating = Object.values(state.drafts).some(draft => Boolean(draft.pending));
    const order = state.openTabOrder.filter(id => ids.has(id) || state.drafts[id] || options.keepUnlisted);
    // The in-flight draft only ever becomes a side conversation, so the main is
    // never held back.
    for (const id of ids) if (!order.includes(id) && (!creating || id === mainId)) order.push(id);
    const previousOrder = state.openTabOrder;
    const index = previousOrder.indexOf(state.activeTabId);
    state.openTabOrder = this.pinMain(order);
    for (const id of previousOrder) {
      if (!ids.has(id) && !state.drafts[id] && !options.keepUnlisted) this.clearTabActivity(id);
    }
    const onSetupSlot = !mainId && state.activeTabId === "";
    if (!onSetupSlot && !state.openTabOrder.includes(state.activeTabId)) {
      const tabs = state.openTabOrder;
      if (preferredFallbackId !== undefined) {
        const fallback =
          preferredFallbackId && tabs.includes(preferredFallbackId)
            ? preferredFallbackId
            : mainId && tabs.includes(mainId)
              ? mainId
              : "";
        this.select(fallback);
      } else {
        // A main that is gone (reset) leaves its slot to the setup composer; a closed side leaves its neighbor.
        const wasMain = previousMain !== "" && state.activeTabId === previousMain;
        this.select(index < 0 || wasMain ? mainId : tabs[Math.min(index, tabs.length - 1)] ?? "");
      }
    }
    this.save();
  }

  private pinMain(order: string[]): string[] {
    return this.mainId && order.includes(this.mainId) ? [this.mainId, ...order.filter(id => id !== this.mainId)] : order;
  }

  createDraft(profile: CreateRouterInput): string {
    const id = "draft-" + crypto.randomUUID();
    this.store.drafts[id] = { profile };
    this.store.openTabOrder.push(id);
    this.select(id);
    return id;
  }

  replaceDraft(id: string, routerConversationId: string): void {
    const state = this.store;
    if (!state.drafts[id]) return;
    state.openTabOrder = state.openTabOrder.filter(tab => tab !== routerConversationId).map(tab => tab === id ? routerConversationId : tab);
    delete state.drafts[id];
    if (state.activeTabId === id) this.select(routerConversationId);
    this.save();
  }

  remove(id: string): void {
    const state = this.store;
    const index = state.openTabOrder.indexOf(id);
    if (index < 0) return;
    if (this.mainId === id) this.mainId = "";
    state.openTabOrder = state.openTabOrder.filter(tabId => tabId !== id);
    delete state.drafts[id];
    this.clearTabActivity(id);
    if (state.activeTabId === id) this.select(state.openTabOrder[Math.min(index, state.openTabOrder.length - 1)] ?? "");
    this.save();
  }

  private clearTabActivity(id: string): void {
    delete this.store.unreadCounts[id];
    delete this.store.replyUnreadCounts[id];
    delete this.store.unreadFailures[id];
    delete this.store.receipts[id];
    delete this.store.runActivity[id];
    delete this.store.pendingQuestions[id];
    this.selectedAt.delete(id);
  }

  select(id: string): void {
    if (this.store.activeTabId !== id || id) this.selectionRevision++;
    this.store.activeTabId = id;
    if (id) this.selectedAt.set(id, this.selectionRevision);
    delete this.store.unreadCounts[id];
    delete this.store.unreadFailures[id];
    this.save();
  }

  updateDraft(id: string, patch: Partial<RouterDraft>): void {
    const draft = this.store.drafts[id];
    if (!draft) return;
    this.store.drafts[id] = { ...draft, ...patch };
    this.save();
  }

  notifyDraftChanged(id: string): void {
    if (!this.store.drafts[id]) return;
    this.save();
  }

  lastSelectedAt(id: string): number | undefined {
    return this.selectedAt.get(id);
  }

  setPendingQuestion(id: string, pending: boolean): void {
    if (this.store.openTabOrder.includes(id) && Boolean(this.store.pendingQuestions[id]) !== pending) {
      if (pending) this.store.pendingQuestions[id] = true;
      else delete this.store.pendingQuestions[id];
    }
  }

  setRunActivity(id: string, activity: RouterConversationActivity): void {
    if (this.store.openTabOrder.includes(id) && this.store.runActivity[id] !== activity) {
      this.store.runActivity[id] = activity;
    }
  }

  setReplyUnreadCount(id: string, count: number): void {
    if (!this.store.openTabOrder.includes(id)) return;
    if (count > 0) this.store.replyUnreadCounts[id] = count;
    else delete this.store.replyUnreadCounts[id];
  }

  markUnread(id: string, { key, viewed, failure }: {
    readonly key?: string;
    readonly viewed?: boolean;
    readonly failure?: "send" | "run";
  } = {}): void {
    const { store } = this;
    if (!store.openTabOrder.includes(id) || store.drafts[id]) return;
    const counts = !viewed && id !== store.activeTabId;
    if (key) {
      const receipts = store.receipts[id] ?? [];
      if (receipts.includes(key)) return;
      store.receipts[id] = [...receipts.slice(1 - MAX_RECEIPTS_PER_TAB), key];
    } else if (!counts) {
      return;
    }
    if (counts) {
      store.unreadCounts[id] = (store.unreadCounts[id] ?? 0) + 1;
      if (failure) store.unreadFailures[id] = failure;
    }
    this.save();
  }

  setOpenTabOrder(ids: readonly string[]): void {
    if (ids.length !== this.store.openTabOrder.length || new Set(ids).size !== ids.length ||
        !ids.every(id => this.store.openTabOrder.includes(id))) return;
    // A dragged tab can land before the main; the main stays first.
    this.store.openTabOrder = this.pinMain([...ids]);
    this.save();
  }

  dispose(): void {
    // Tab layout preferences are written synchronously on each mutation.
  }

  private save(): void {
    const { drafts, openTabOrder, activeTabId, unreadCounts, receipts } = this.store;
    const keepTab = (id: string) => this.keepTab(id);
    try {
      localStorage.setItem(this.key, JSON.stringify({
        ...(this.hasConfirmedMainId ? { mainId: this.mainId } : {}),
        openTabOrder: openTabOrder.filter(keepTab),
        activeTabId: keepTab(activeTabId) ? activeTabId : "",
        unreadCounts,
        receipts,
        drafts: Object.fromEntries(
          Object.entries(drafts)
            .filter(([id]) => keepTab(id))
            .map(([id, draft]) => [id, { profile: draft.profile }]),
        ),
      }));
    } catch { /* Tab preferences remain available in memory. */ }
  }

  private keepTab(id: string): boolean {
    return !this.store.drafts[id] || this.hasDraftContent(id);
  }
}
