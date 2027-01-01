import { proxy } from "valtio/vanilla";
import { t } from "../../../i18n";
import type { AgentRef, ManagedAgent } from "../../agent-management/contract";
import type { AgentDraftService as AgentContract, DraftSubmission, ReadonlyState } from "../contract";
import { errorMessage, type AgentState } from "../domain/models";
import type { ComposerDraftStore } from "../../../shared/chat/composerDraftStore";
import {
  carryReasoningEffort,
  recallAgentModel,
  rememberAgentModel,
} from "../../../shared/chat/defaultModelSelection";

interface DraftModelSelection {
  modelSourceId: string;
  model: string;
  reasoningEffort?: string;
}

export interface PendingSetupSubmissionBox {
  current: DraftSubmission | null;
}

export class AgentDraftService implements AgentContract {
  readonly _serviceBrand = undefined;
  readonly store: AgentState;
  private modelGeneration = 0;
  private modelRequest: AbortController | null = null;
  private menuRequest: AbortController | null = null;
  private menuReading: Promise<void> | null = null;
  private disposed = false;
  constructor(
    readonly target: AgentRef,
    private readonly resolveManaged: () => ManagedAgent | null,
    private readonly input: ComposerDraftStore,
    private readonly previousSelection: () => DraftModelSelection | null,
    private readonly pendingSubmissionBox: PendingSetupSubmissionBox = { current: null },
  ) {
    this.store = proxy({
      draft: {
        computerId: target.computerId,
        agentKey: target.agentKey,
        modelSourceId: "",
        model: "",
        reasoningEffort: "",
      },
      input: this.input.store,
      models: [],
      modelGroups: [],
      modelsLoading: false,
      modelsError: "",
    });
  }
  get managed(): ManagedAgent | null {
    return this.resolveManaged();
  }
  private isSelectionLocked(): boolean {
    return this.pendingSubmissionBox.current !== null;
  }
  private async fillDraftDefaults(): Promise<void> {
    const generation = this.modelGeneration;
    const managed = this.managed;
    if (this.disposed || !managed || this.isSelectionLocked()) return;
    try {
      await managed.sources.readSources();
    } catch (error) {
      if (generation === this.modelGeneration && !this.disposed)
        this.store.modelsError = errorMessage(error);
      return;
    }
    if (
      this.disposed || this.managed !== managed ||
      generation !== this.modelGeneration ||
      managed.sources.store.phase !== "ready" ||
      this.isSelectionLocked() || this.store.draft.modelSourceId
    )
      return;
    const { sources } = managed.sources.store;
    const recalled = recallAgentModel({
      computerId: this.target.computerId,
      agentKey: this.target.agentKey,
    });
    const remembered: DraftModelSelection | undefined = [recalled, this.previousSelection()].find(
      (choice): choice is DraftModelSelection =>
        !!choice?.modelSourceId &&
        !!choice.model &&
        sources.some((source) => source.modelSourceId === choice.modelSourceId),
    );
    const officialSource =
      managed.account.store.status !== "signed_out"
        ? sources.find((source) => source.kind === "official_subscription")
        : undefined;
    const customSource = sources.find((source) => source.kind !== "official_subscription");
    const modelSourceId =
      remembered?.modelSourceId ??
      officialSource?.modelSourceId ??
      customSource?.modelSourceId ??
      sources[0]?.modelSourceId ??
      "";
    if (!modelSourceId || generation !== this.modelGeneration || this.store.draft.modelSourceId)
      return;
    this.store.draft.modelSourceId = modelSourceId;
    if (remembered) {
      this.store.draft.model = remembered.model;
      this.store.draft.reasoningEffort = remembered.reasoningEffort ?? "";
    }
    await this.loadModels();
    // If official account had no models (e.g. not signed in), fall back to a configured custom API source.
    if (
      !this.disposed &&
      this.managed === managed &&
      !this.store.draft.model &&
      officialSource &&
      managed.sources.store.modelCatalogs[modelSourceId]?.errorCode !== "MODEL_CATALOG_UNOBSERVED" &&
      modelSourceId === officialSource.modelSourceId &&
      customSource &&
      this.store.draft.modelSourceId === modelSourceId
    ) {
      this.store.draft.modelSourceId = customSource.modelSourceId;
      await this.loadModels();
    }
  }
  private clearDraftSelection(): void {
    this.modelRequest?.abort();
    this.modelRequest = null;
    this.menuRequest?.abort();
    this.menuRequest = null;
    this.menuReading = null;
    this.store.modelGroups = [];
    ++this.modelGeneration;
    this.store.draft.modelSourceId = "";
    this.store.draft.model = "";
    this.store.draft.reasoningEffort = "";
    this.store.models = [];
    this.store.modelsLoading = false;
    this.store.modelsError = "";
  }
  get draftSubmission(): DraftSubmission | null {
    const pending = this.pendingSubmissionBox.current;
    return pending?.selection.computerId === this.target.computerId && pending.selection.agentKey === this.target.agentKey ? pending : null;
  }
  changeDraftText(text: string): void {
    if (this.disposed) return;
    this.input.setText(text);
  }
  beginDraftSubmission(text: string): DraftSubmission | null {
    if (this.disposed) return null;
    if (this.pendingSubmissionBox.current) {
      return this.draftSubmission;
    }
    this.input.setText(text);
    if (!this.input.hasContent()) return null;
    const budgetError = this.input.budgetError(this.input.store.text);
    if (budgetError) {
      this.input.setError(budgetError);
      return null;
    }
    const captured = this.input.capture({ clearPersisted: false });
    const { computerId, agentKey, modelSourceId, model } = this.store.draft;
    const submission: DraftSubmission = {
      text: captured.text,
      files: [...captured.files.values()],
      captured,
      selection: { computerId, agentKey, modelSourceId, model },
    };
    this.pendingSubmissionBox.current = submission;
    return submission;
  }
  confirmDraftSubmission(): void {
    if (this.disposed) return;
    this.pendingSubmissionBox.current = null;
    this.input.clearError();
    this.clearDraftSelection();
  }
  rejectDraftSubmission(message: string): void {
    if (this.disposed) return;
    const pending = this.pendingSubmissionBox.current;
    this.pendingSubmissionBox.current = null;
    if (pending?.captured) {
      this.input.prependRestored({
        text: pending.captured.text,
        textPosition: "prepend",
        textSeparator: "\n\n",
        attachments: pending.captured.attachments,
        files: pending.captured.files,
        uploads: pending.captured.uploads,
        quotes: pending.captured.draftMessageQuotes,
        deferPendingOnFailure: false,
        persist: false,
      });
    }
    this.input.setError(message);
  }
  private updateDraft(modelSourceId: string, model: string): void {
    const sourceChanged = modelSourceId !== this.store.draft.modelSourceId;
    const draft = this.store.draft;
    const modelChanged = model !== draft.model;
    const previousEffort = draft.reasoningEffort;
    if (sourceChanged || modelChanged) {
      const targetModel = this.managed?.sources.store.modelCatalogs[modelSourceId]?.models.find(
        (item) => item.id === model,
      );
      draft.reasoningEffort = carryReasoningEffort(previousEffort, targetModel);
    }
    draft.modelSourceId = modelSourceId;
    draft.model = model;
    if (sourceChanged) {
      this.modelRequest?.abort();
      this.modelRequest = null;
      ++this.modelGeneration;
      this.store.models = [];
      this.store.modelsLoading = false;
      this.store.modelsError = "";
    }
    if (modelChanged && !sourceChanged) this.applyDraftModelDefaults();
    if (this.store.draft.modelSourceId && this.store.draft.model) {
      rememberAgentModel({
        computerId: this.target.computerId,
        agentKey: this.target.agentKey,
        modelSourceId: this.store.draft.modelSourceId,
        model: this.store.draft.model,
      });
    }
  }
  selectModel(modelSourceId: string, model: string): void {
    if (this.disposed || this.isSelectionLocked()) return;
    this.updateDraft(modelSourceId, model);
    const catalog = this.managed?.sources.store.modelCatalogs[modelSourceId];
    if (catalog) {
      this.store.models = catalog.models.map(copyModel);
      this.store.modelsError = catalog.error;
      if (catalog.phase === "ready") this.applyDraftModelDefaults();
    } else {
      void this.loadModels();
    }
  }
  async ensureDraftDefaults(): Promise<void> {
    if (this.disposed || this.isSelectionLocked()) return;
    if (this.store.draft.modelSourceId) {
      await this.loadModels();
      return;
    }
    await this.fillDraftDefaults();
  }
  async waitForFirstInstallModel(signal: AbortSignal): Promise<boolean> {
    const managed = this.managed;
    if (!managed || signal.aborted || this.disposed) return false;
    const sourceId = this.store.draft.modelSourceId;
    const catalog = () => managed.sources.store.modelCatalogs[sourceId];
    if (catalog()?.phase === "loading" || catalog()?.refreshing || catalog()?.errorCode === "MODEL_CATALOG_UNOBSERVED") {
      const observed = await managed.sources.waitForModelObservation(sourceId, signal);
      if (!observed || signal.aborted || this.disposed || this.managed !== managed ||
          this.store.draft.modelSourceId !== sourceId) return false;
      await this.ensureDraftDefaults();
    }
    const value = catalog();
    return !signal.aborted && this.store.draft.modelSourceId === sourceId &&
      managed.sources.store.sources.some(source => source.modelSourceId === sourceId) &&
      value?.phase === "ready" && !value.refreshing &&
      value.models.some(model => model.id === this.store.draft.model);
  }
  openModelMenu(): Promise<void> {
    return this.menuReading ?? this.loadModelMenu(false);
  }
  refreshModelMenu(modelSourceId?: string): Promise<void> {
    return this.loadModelMenu(true, modelSourceId);
  }
  private acceptModelGroups(managed: ManagedAgent): void {
    const previous = this.store.modelGroups;
    this.store.modelGroups = managed.sources.store.sources.map(source => {
      const catalog = managed.sources.store.modelCatalogs[source.modelSourceId];
      const existing = previous.find(group => group.modelSourceId === source.modelSourceId);
      const group = existing ?? { modelSourceId: source.modelSourceId, name: source.name,
        kind: source.kind, models: [], loading: false, error: "" };
      group.name = source.name;
      group.kind = source.kind;
      if (catalog) {
        group.models = catalog.models.map(copyModel);
        group.error = catalog.error;
      }
      return group;
    });
  }
  private loadModelMenu(force: boolean, modelSourceId?: string): Promise<void> {
    const managed = this.managed;
    if (this.disposed || !managed) return Promise.resolve();
    if (modelSourceId !== undefined && this.menuReading) {
      const previous = this.menuRequest;
      const group = this.store.modelGroups.find(group => group.modelSourceId === modelSourceId);
      if (group) group.loading = true;
      return this.menuReading.then(() => {
        if (previous?.signal.aborted || this.disposed || this.managed !== managed) return;
        return this.loadModelMenu(force, modelSourceId);
      });
    }
    this.menuRequest?.abort();
    const request = new AbortController();
    this.menuRequest = request;
    const active = () => !this.disposed && !request.signal.aborted && this.managed === managed && this.menuRequest === request;
    const operation = (async () => {
      if (managed.sources.store.phase !== "ready" || managed.sources.store.refreshing) await managed.sources.refresh();
      if (!active()) return;
      this.acceptModelGroups(managed);
      if (managed.sources.store.phase !== "ready") {
        this.store.modelsError = managed.sources.store.error;
        return;
      }
      const groups = this.store.modelGroups.filter(group => modelSourceId === undefined || group.modelSourceId === modelSourceId);
      for (const group of groups) group.loading = true;
      await Promise.all(groups.map(async group => {
        try {
          await managed.sources.refreshModels(group.modelSourceId, force, request.signal);
          if (!active()) return;
          const catalog = managed.sources.store.modelCatalogs[group.modelSourceId];
          if (catalog) group.models = catalog.models.map(copyModel);
          group.error = catalog?.error || managed.sources.store.error || (catalog ? "" : t("agent.errors.modelCatalogNotReady"));
          if (group.modelSourceId === this.store.draft.modelSourceId && catalog) {
            this.store.models = catalog.models.map(copyModel);
            this.store.modelsError = group.error;
          }
        } catch (error) {
          if (active()) group.error = errorMessage(error);
        } finally {
          if (active()) group.loading = false;
        }
      }));
    })().catch(error => {
      if (active()) this.store.modelsError = errorMessage(error);
    }).finally(() => {
      if (this.menuRequest === request) {
        this.menuRequest = null;
        this.menuReading = null;
        for (const group of this.store.modelGroups) group.loading = false;
      }
    });
    this.menuReading = operation;
    return operation;
  }
  private async loadModels(): Promise<void> {
    const managed = this.managed;
    if (this.disposed || !managed || this.store.modelsLoading) return;
    if (managed.sources.store.phase !== "ready" || managed.sources.store.refreshing)
      await managed.sources.refresh();
    if (
      this.disposed || this.managed !== managed ||
      managed.sources.store.phase !== "ready" || !this.store.draft.modelSourceId
    )
      return;
    // A source read may have overlapped another menu-open intent.
    if (this.store.modelsLoading) return;
    const generation = ++this.modelGeneration;
    const request = new AbortController();
    this.modelRequest = request;
    this.store.modelsLoading = true;
    try {
      const modelSourceId = this.store.draft.modelSourceId;
      await managed.sources.refreshModels(modelSourceId, false, request.signal);
      const catalog = managed.sources.store.modelCatalogs[modelSourceId];
      if (
        generation === this.modelGeneration &&
        !this.disposed &&
        this.managed === managed &&
        !request.signal.aborted && catalog
      ) {
        this.store.models = catalog.models.map((model) => ({
          ...model,
          reasoningEfforts: model.reasoningEfforts?.map((effort) => ({ ...effort })),
          speeds: model.speeds?.map((speed) => ({ ...speed })),
        }));
        this.store.modelsError = catalog.error || managed.sources.store.error;
        this.acceptModelGroups(managed);
        if (catalog.phase === "ready") this.applyDraftModelDefaults();
      }
    } catch (error) {
      if (generation === this.modelGeneration && !this.disposed)
        this.store.modelsError = errorMessage(error);
    } finally {
      if (generation === this.modelGeneration && !this.disposed) {
        this.store.modelsLoading = false;
        this.modelRequest = null;
      }
    }
  }
  private applyDraftModelDefaults(): void {
    if (this.isSelectionLocked()) return;
    const draft = this.store.draft;
    // A remembered model can belong to the previous Agent. Once the new
    // catalog is ready, discard it when it is not offered by this Agent and
    // select the server-recommended default model instead of blindly taking index 0.
    // A model the plan does not include is no default, and a locked one cannot run.
    if (!this.store.models.some((model) => model.id === draft.model && model.extraUsage !== "off")) {
      const defaultModelId =
        this.managed?.sources.store.modelCatalogs[draft.modelSourceId]?.defaultModelId ?? "";
      const preferred = defaultModelId
        ? this.store.models.find((model) => model.id === defaultModelId && !model.extraUsage)?.id
        : undefined;
      draft.model = preferred ?? this.store.models.find((model) => model.id && !model.extraUsage)?.id ?? "";
    }
    const model = this.store.models.find((model) => model.id === draft.model);
    if (draft.reasoningEffort) {
      draft.reasoningEffort = carryReasoningEffort(draft.reasoningEffort, model);
    }
  }
  addFiles(files: File[]): void {
    if (this.disposed) return;
    this.input.addFiles(files);
  }
  removeAttachment(id: string): void {
    if (this.disposed) return;
    this.input.removeAttachment(id);
  }
  localAttachmentFile(id: string): File | undefined {
    return this.disposed ? undefined : this.input.localFile(id);
  }
  dispose(): void {
    this.disposed = true;
    this.modelRequest?.abort();
    this.menuRequest?.abort();
  }
}

function copyModel(model: ReadonlyState<AgentState["models"][number]>): AgentState["models"][number] {
  return {
    ...model,
    reasoningEfforts: model.reasoningEfforts?.map(effort => ({ ...effort })),
    speeds: model.speeds?.map(speed => ({ ...speed })),
  };
}
