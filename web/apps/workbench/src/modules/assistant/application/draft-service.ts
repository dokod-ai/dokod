import { proxy, snapshot, subscribe } from "valtio/vanilla";
import { t } from "../../../i18n";
import {
  ComposerDraftStore,
  ROUTER_SETUP_DRAFT_KEY,
} from "../../../shared/chat/composerDraftStore";
import { workbenchDraftSlotConfig } from "../../../shared/chat/workbenchDraftSlotConfig";
import { errorMessage, isSelectable } from "../../agent-management/contract";
import type { AgentDraftService } from "../../agent/contract";
import type {
  AssistantDraftController,
  AssistantDraftRefreshOptions,
  AssistantDraftSelection,
  AssistantDraftSnapshot,
} from "../contract";
import type { AssistantDraftPort } from "../ports/draft";

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

/**
 * Projects the Assistant setup draft (`router-setup`) and target selection.
 * Draft text and attachments live directly in the unified `ComposerDraftStore`,
 * eliminating temporary unbound caches and cross-computer File[] copy glue.
 */
export class AssistantDraftService implements AssistantDraftController {
  private readonly state = proxy<Mutable<AssistantDraftSnapshot>>({
    text: "", loading: false, attachments: [], error: "", computers: [], computerless: false, agents: [], modelGroups: [],
    selection: { computerId: "", agentKey: "", modelSourceId: "", model: "" },
  });
  readonly store: AssistantDraftSnapshot = this.state;
  private agent: AgentDraftService | null = null;
  private stop: (() => void)[] = [];
  private readonly stopDraftStore: () => void;
  private readonly lifetime = new AbortController();
  private readonly draftStore: ComposerDraftStore;
  private readonly ownsDraftStore: boolean;
  private loaded = false;
  private refreshing: Promise<void> | null = null;
  private computerId = "";
  private directoryError = "";
  private editRevision = 0;
  private updatingTextOnly = false;
  private lastProjectedAgent: AgentDraftService | null = null;
  private lastProjectedModelGroupsSnapshot: unknown = undefined;
  /**
   * The reset Router's profile, offered as the draft's default selection.
   * Unlike the old lock, any explicit computer/Agent/model choice releases it.
   */
  private retainedSelection: AssistantDraftSelection | null = null;
  private retainedVersion = 0;
  constructor(
    private readonly port: AssistantDraftPort,
    sharedDraftStore?: ComposerDraftStore,
  ) {
    if (sharedDraftStore) {
      this.draftStore = sharedDraftStore;
      this.ownsDraftStore = false;
    } else {
      this.draftStore = new ComposerDraftStore(ROUTER_SETUP_DRAFT_KEY, {
        lifetimeSignal: this.lifetime.signal,
        config: workbenchDraftSlotConfig(ROUTER_SETUP_DRAFT_KEY),
      });
      this.ownsDraftStore = true;
    }
    this.stopDraftStore = subscribe(this.draftStore.store, () => {
      if (!this.updatingTextOnly) this.project();
    }, true);
    this.project();
  }
  waitForFirstInstallModel(signal: AbortSignal): Promise<boolean> {
    return this.agent?.waitForFirstInstallModel(signal) ?? Promise.resolve(false);
  }
  get pendingSubmission() { return this.agent?.draftSubmission ?? null; }
  get draftRevision(): number { return this.editRevision; }
  get hasUnboundAttachments(): boolean { return !this.agent && this.draftStore.hasAttachments(); }
  retain(selection: AssistantDraftSelection | null): Promise<void> {
    const current = this.retainedSelection;
    if (current === selection || current && selection && current.computerId === selection.computerId && current.agentKey === selection.agentKey &&
      current.modelSourceId === selection.modelSourceId && current.model === selection.model) {
      return selection && this.directoryError ? this.refresh() : Promise.resolve();
    }
    this.retainedSelection = selection ? { ...selection } : null;
    this.retainedVersion += 1;
    if (!selection || this.pendingSubmission) return Promise.resolve();
    // The retained profile seeds the selection like the Workbench's remembered
    // target; it never overrides an explicit choice already made.
    return this.loaded ? this.refresh() : this.load();
  }
  changeText(text: string): void {
    if (this.lifetime.signal.aborted) return;
    const prev = this.draftStore.store.text;
    this.updatingTextOnly = true;
    try {
      this.draftStore.setText(text);
    } finally {
      this.updatingTextOnly = false;
    }
    const nextText = this.draftStore.store.text;
    if (nextText !== prev) this.editRevision += 1;
    if (this.state.text !== nextText) this.state.text = nextText;
  }
  addFiles(files: File[]): void {
    if (this.lifetime.signal.aborted || !files.length) return;
    this.editRevision += 1;
    this.draftStore.addFiles(files);
    this.project();
  }
  removeAttachment(id: string): void {
    if (this.lifetime.signal.aborted) return;
    if (this.draftStore.removeAttachment(id)) {
      this.editRevision += 1;
    }
    this.project();
  }
  localAttachmentFile(id: string): File | undefined {
    return this.draftStore.localFile(id) ?? this.agent?.localAttachmentFile?.(id);
  }
  beginSubmission(text: string) {
    if (!this.agent) return null;
    const failed = this.draftStore.store.attachments.find((item) => item.status === "failed" || item.error);
    if (failed) {
      this.state.error = failed.error || t("assistant.errors.attachmentUploadFailedBeforeSend");
      return null;
    }
    const submission = this.agent.beginDraftSubmission(text);
    this.project();
    return submission;
  }
  confirmSubmission(): void {
    this.agent?.confirmDraftSubmission();
    this.project();
  }
  rejectSubmission(message: string): void {
    this.agent?.rejectDraftSubmission(message);
    this.project();
  }
  /** The computer directory was read and the account has no Cloud Computer. */
  get computerless(): boolean { return this.state.computerless; }
  get canSubmit(): boolean {
    const s = this.state.selection;
    return !this.directoryError && !!this.agent?.managed && isSelectable(this.agent.managed.store) && !this.state.loading && !!s.modelSourceId && !!s.model;
  }
  load(): Promise<void> {
    if (this.loaded) return Promise.resolve();
    return this.refresh();
  }
  async refresh(options?: AssistantDraftRefreshOptions): Promise<void> {
    if (this.lifetime.signal.aborted) return;
    if (this.refreshing) {
      if (!options?.preferredTarget) return this.refreshing;
      await this.refreshing;
      if (this.lifetime.signal.aborted) return;
    }
    const initial = !this.loaded;
    this.loaded = true;
    if (initial) this.state.loading = true;
    this.state.error = "";
    this.directoryError = "";
    const preferredTarget = options?.preferredTarget;
    this.refreshing = (async () => {
      try {
        const computers = await this.port.computers(this.lifetime.signal);
        if (this.lifetime.signal.aborted) return;
        this.state.computers = [...computers];
        this.state.computerless = computers.length === 0;
        const pending = this.port.pendingAgent();
        if (pending) {
          if (options?.preserveDraft) return;
          this.retainedSelection = null;
          this.computerId = pending.target.computerId;
          this.state.agents = [...this.port.agents(this.computerId)];
          await this.bindAgent(pending);
          return;
        }
        if (preferredTarget) {
          this.retainedSelection = null;
          this.computerId = computers.some((h) => h.value === preferredTarget.computerId) ? preferredTarget.computerId : "";
          this.state.agents = this.computerId ? [...this.port.agents(this.computerId)] : [];
          const ok = Boolean(this.computerId) && (!preferredTarget.agentKey || this.state.agents.some((o) => o.value === preferredTarget.agentKey));
          const nextAgent = ok ? this.port.agent(this.computerId, preferredTarget.agentKey) : null;
          if (options?.preserveDraft && !nextAgent) return;
          await this.bindAgent(nextAgent, true, !options?.preserveDraft);
          return;
        }
        const retainedVersionAtRead = this.retainedVersion;
        const retained = this.retainedSelection;
        if (retained) {
          await this.selectRetained(retained);
        } else {
          const usable = computers.filter(computer => !computer.unavailable);
          const selected = this.state.selection.computerId;
          const computer = (selected
            ? computers.find(computer => computer.value === selected)
            : usable.find(computer => computer.value === this.port.preferredComputer()))
            ?? usable.at(-1) ?? computers.at(-1);
          this.computerId = computer?.value ?? "";
          this.state.agents = [...this.port.agents(this.computerId)];
          const current = this.agent;
          if (current && current.target.computerId === this.computerId && this.state.agents.some(option => option.value === current.target.agentKey)) {
            this.project();
          } else {
            await this.bindAgent(this.port.agent(this.computerId));
          }
        }
        // If retain() updated the target while we were awaiting bindAgent / model defaults,
        // apply the latest retained selection without fetching the computer directory again.
        if (!this.lifetime.signal.aborted && this.retainedVersion !== retainedVersionAtRead && this.retainedSelection) {
          await this.selectRetained(this.retainedSelection);
        }
      } catch (error) { if (!this.lifetime.signal.aborted) this.directoryError = this.state.error = errorMessage(error); }
    })().finally(() => {
      this.refreshing = null;
      if (!this.lifetime.signal.aborted && initial) this.state.loading = false;
    });
    return this.refreshing;
  }
  /**
   * Seeds the draft on the retained computer, Agent and model choice. A target
   * missing from the directory leaves nothing submittable; the composer then
   * offers a reselection like any incomplete selection.
   */
  private async selectRetained(retained: AssistantDraftSelection): Promise<void> {
    this.computerId = this.state.computers.some(computer => computer.value === retained.computerId) ? retained.computerId : "";
    this.state.agents = [...this.port.agents(this.computerId)];
    const available = this.state.agents.some(option => option.value === retained.agentKey);
    if (available && this.agent && this.agent.target.computerId === this.computerId && this.agent.target.agentKey === retained.agentKey) {
      if (
        retained.modelSourceId &&
        retained.model &&
        (this.agent.store.draft.modelSourceId !== retained.modelSourceId ||
          this.agent.store.draft.model !== retained.model)
      ) {
        this.agent.selectModel(retained.modelSourceId, retained.model);
      }
      this.project();
      return;
    }
    const agent = available ? this.port.retainedAgent(this.computerId, retained.agentKey) : null;
    await this.bindAgent(agent);
    if (agent) agent.selectModel(retained.modelSourceId, retained.model);
    else if (!this.lifetime.signal.aborted) this.directoryError = this.state.error = t("assistant.errors.retainedTargetUnavailable");
  }
  async selectTarget(computerId: string, agentKey: string): Promise<void> {
    if (this.lifetime.signal.aborted || this.pendingSubmission) return;
    if (!this.state.computers.some(computer => computer.value === computerId) ||
        !this.port.agents(computerId).some(agent => agent.value === agentKey)) return;
    this.editRevision += 1;
    this.retainedSelection = null;
    this.computerId = computerId;
    this.state.agents = [...this.port.agents(computerId)];
    await this.bindAgent(this.port.agent(computerId, agentKey));
  }
  private async bindAgent(agent: AgentDraftService | null, loadModels = true, openMenu = true): Promise<void> {
    this.stop.splice(0).forEach(stop => stop());
    this.agent = agent;
    this.state.error = "";
    if (agent) {
      this.stop.push(subscribe(agent.store, () => {
        if (!this.updatingTextOnly) this.project();
      }, true));
      if (agent.managed) this.stop.push(subscribe(agent.managed.sources.store, () => this.project(), true));
      this.project();
      if (loadModels && !agent.draftSubmission) {
        await agent.ensureDraftDefaults();
        if (openMenu) await agent.openModelMenu();
      }
    }
    if (!this.lifetime.signal.aborted) this.project();
  }
  /** Switches the setup target without copying or re-staging the shared `router-setup` draft. */
  async moveTo({ computerId, agentKey }: { readonly computerId: string; readonly agentKey: string }): Promise<void> {
    const from = this.agent;
    if (!from || from.target.computerId === computerId || this.pendingSubmission) return;
    await this.selectTarget(computerId, agentKey);
  }
  selectModel(modelSourceId: string, model: string): void { this.editRevision += 1; this.retainedSelection = null; this.agent?.selectModel(modelSourceId, model); this.project(); }
  async openModels(): Promise<void> {
    await this.agent?.openModelMenu();
    if (!this.lifetime.signal.aborted) this.project();
  }
  async refreshModels(modelSourceId?: string): Promise<void> {
    await this.agent?.refreshModelMenu(modelSourceId);
    if (!this.lifetime.signal.aborted) this.project();
  }
  openComputers(): void { this.port.openComputers(); }
  private project(): void {
    const agent = this.agent;
    const nextAttachments = this.draftStore.store.attachments;
    if (this.state.attachments !== nextAttachments) this.state.attachments = nextAttachments;
    if (this.lifetime.signal.aborted) return;
    const nextText = this.draftStore.store.text;
    if (this.state.text !== nextText) {
      this.state.text = nextText;
    }
    const nextLoading = !!agent?.store.modelsLoading || !!agent?.store.modelGroups.some(group => group.loading);
    if (this.state.loading !== nextLoading) {
      this.state.loading = nextLoading;
    }
    const nextSelection = agent?.draftSubmission?.selection ?? (agent ? { computerId: agent.target.computerId, agentKey: agent.target.agentKey, modelSourceId: agent.store.draft.modelSourceId, model: agent.store.draft.model }
      : { computerId: this.computerId, agentKey: "", modelSourceId: "", model: "" });
    const prevSelection = this.state.selection;
    if (
      prevSelection.computerId !== nextSelection.computerId ||
      prevSelection.agentKey !== nextSelection.agentKey ||
      prevSelection.modelSourceId !== nextSelection.modelSourceId ||
      prevSelection.model !== nextSelection.model
    ) {
      this.state.selection = nextSelection;
    }
    const modelGroupsSnapshot = agent ? snapshot(agent.store).modelGroups : null;
    if (
      this.lastProjectedAgent !== agent ||
      this.lastProjectedModelGroupsSnapshot !== modelGroupsSnapshot
    ) {
      this.lastProjectedAgent = agent;
      this.lastProjectedModelGroupsSnapshot = modelGroupsSnapshot;
      this.state.modelGroups = (agent?.store.modelGroups ?? []).map(group => ({
        value: group.modelSourceId, label: group.name, kind: group.kind,
        models: group.models.map(model => ({ value: model.id, label: model.name || model.id, resolvedModel: model.resolvedModel, extraUsage: model.extraUsage })),
        loading: group.loading, error: group.error,
      }));
    }
    const nextError = agent
      ? this.directoryError || this.draftStore.store.error || agent.store.modelsError || agent.managed?.sources.store.error || ""
      : this.directoryError || this.draftStore.store.error || "";
    if (this.state.error !== nextError) {
      this.state.error = nextError;
    }
  }
  dispose(): void {
    this.lifetime.abort();
    this.stopDraftStore();
    this.stop.splice(0).forEach(stop => stop());
    if (this.ownsDraftStore) {
      this.draftStore.dispose();
    }
  }
}
