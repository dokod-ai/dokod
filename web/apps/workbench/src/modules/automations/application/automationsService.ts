import { IntentRead } from "../../../shared/intentRead";
import { connectGitHub, githubConnectionError } from "../../../shared/githubConnection";
import { proxy } from "valtio/vanilla";
import {
  DokodRequestError, DokodServerError,
  type AutomationGitHubFilters,
  type AutomationGitHubTrigger,
} from "@dokod/sdk";
import { toast } from "@dokod/ui-system/components/sonner";
import { subscribeDokodLocale, t } from "../../../i18n";
import { errorMessage } from "../../../shared/errors";
import type {
  AutomationsService as Contract,
  AutomationSummaryCatalog,
} from "../contract";
import type {
  Automation,
  AutomationDraft,
  AutomationFilter,
  AutomationRun,
  AutomationSnapshot,
  AutomationWrite,
  AutomationTrigger,
  AutomationTriggerDraft,
} from "../domain/models";
import {
  AUTOMATION_PAGE_SIZE,
  DEFAULT_AUTOMATION_FILTER,
  LAST_SELECTED_AUTOMATION_STORAGE_KEY,
  MAX_AUTOMATION_PROMPT_LENGTH,
  matchesAutomationFilter,
  selectDefaultAutomation,
} from "../domain/models";
import { isGitHubArrayField, isGitHubBooleanField, writableGitHubTrigger } from "../domain/github";
import { browserTimezone, changeFrequency, decodeSchedule, encodeSchedule, estimateNextRuns, validateSchedule, type ScheduleForm } from "../domain/schedule";
import {
  getAutomationExample,
  hasUnfilledTemplatePlaceholder,
} from "../domain/templates";
import { attachmentProblem } from "../domain/attachments";
import type { AutomationPort } from "../ports/automationPort";

const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const OPTIMISTIC_RUN_ID_PREFIX = "__optimistic_run__:";
function isOptimisticRunId(runId: string): boolean {
  return runId.startsWith(OPTIMISTIC_RUN_ID_PREFIX);
}
function readLastSelectedId(): string {
  try {
    return typeof window !== "undefined"
      ? (window.sessionStorage.getItem(LAST_SELECTED_AUTOMATION_STORAGE_KEY) ?? "")
      : "";
  } catch {
    return "";
  }
}
function writeLastSelectedId(id: string): void {
  try {
    if (typeof window === "undefined") return;
    if (id) window.sessionStorage.setItem(LAST_SELECTED_AUTOMATION_STORAGE_KEY, id);
    else window.sessionStorage.removeItem(LAST_SELECTED_AUTOMATION_STORAGE_KEY);
  } catch {
    // Storage may be unavailable in restricted contexts.
  }
}
const activeRun = (run: AutomationRun) =>
  ["pending", "starting", "running"].includes(run.state);
function writableTrigger(trigger: AutomationTrigger): AutomationTrigger {
  if (trigger.type === "github") return writableGitHubTrigger(trigger);
  if (trigger.type !== "interval") return copy(trigger);
  const { startAt: _, ...interval } = trigger;
  return interval;
}
function encodeTriggers(triggers: AutomationTriggerDraft[]): AutomationTrigger[] {
  return triggers.flatMap((entry): AutomationTrigger[] =>
    entry.type === "schedule"
      ? encodeSchedule(entry.schedule, entry.id)
      : [writableGitHubTrigger(entry.trigger)],
  );
}
function write(draft: AutomationDraft): AutomationWrite {
  return {
    title: draft.title.trim(),
    prompt: draft.prompt.trim(),
    executionMode: draft.executionMode,
    publishToInbox: draft.publishToInbox,
    triggers: encodeTriggers(draft.triggers),
    attachments: draft.attachments?.map(({ resourceId, name }) => ({ resourceId, name })),
  };
}
function writeFromItem(item: Automation, publishToInbox: boolean): AutomationWrite {
  return {
    title: item.title,
    prompt: item.prompt,
    executionMode: item.executionMode,
    publishToInbox,
    triggers: item.triggers.map(writableTrigger),
    attachments: item.attachments.map(({ resourceId, name }) => ({ resourceId, name })),
  };
}
function sameAutomationContent(a: Automation, b: Automation): boolean {
  return JSON.stringify([a.title, a.prompt, a.executionMode, a.publishToInbox, a.triggers, a.attachments]) ===
    JSON.stringify([b.title, b.prompt, b.executionMode, b.publishToInbox, b.triggers, b.attachments]);
}
/** How far this device's clock may run ahead of the server's. */
const CLOCK_SKEW_MS = 5_000;
const knownErrorReasons = new Set([
  "AUTOMATION_REVISION_CONFLICT",
  "AUTOMATION_EVENT_INVALID",
  "GITHUB_REAUTH_REQUIRED",
  "GITHUB_REPOSITORY_INACCESSIBLE",
  "GITHUB_ORG_OAUTH_RESTRICTED",
  "GITHUB_REPOSITORY_ADMIN_REQUIRED",
  "GITHUB_WEBHOOK_LIMIT_REACHED",
  "AUTOMATION_SCHEDULE_UNAVAILABLE",
  "AUTOMATION_NOT_ENABLED",
  "AUTOMATION_PROMPT_INVALID",
  "AUTOMATION_MODEL_INVALID",
  "EXECUTION_PROFILE_COMPUTER_NOT_FOUND",
  "ASSISTANT_NOT_READY",
  "AGENT_NOT_INSTALLED",
  "AUTOMATION_SCHEDULE_INVALID",
  "NOT_FOUND",
]);

function failure(error: unknown): string {
  const fallback = t("automations.service.genericError");
  if (!(error instanceof DokodServerError))
    return errorMessage(error, fallback);
  if (knownErrorReasons.has(error.reason)) {
    return t(`automations.service.errors.${error.reason}`);
  }
  return errorMessage(error, fallback);
}

export class AutomationService implements Contract {
  readonly _serviceBrand = undefined;
  readonly store = proxy<AutomationSnapshot>({
    github: {
      loading: false,
      busy: false,
      repairingRepositoryId: "",
      error: "",
      notice: "",
      available: false,
      repositories: [],
      catalog: [],
      userAccess: {
        checking: false,
        connection: null,
        error: "",
        repositories: [],
        nextPage: "",
        searching: false,
        file: null,
      },
    },
    loaded: false,
    loading: false,
    error: "",
    signedOut: false,
    notice: "",
    items: [],
    nextPageToken: "",
    filter: DEFAULT_AUTOMATION_FILTER,
    draft: null,
    saving: false,
    draftError: "",
    saveBlocked: "",
    attachments: [],
    preview: { loading: false, times: [], error: "" },
    selectedId: "",
    showingTemplates: false,
    runningAutomationIds: [],
    cancellingRunIds: [],
    resyncingIds: [],
    runs: [],
    runsToken: "",
    historyLoading: false,
    historyError: "",
    unconfirmedRuns: {},
    pending: null,
    deleting: null,
  });
  private readonly lifetime = new AbortController();
  private listRead?: {
    controller: AbortController;
    more: boolean;
    promise: Promise<void>;
  };
  private openRead?: AbortController;
  private resultRead?: AbortController;
  private pinnedItem: Automation | null = null;
  private historyGeneration = 0;
  private historyRead?: AbortController;
  private previewRead?: AbortController;
  private uploadReads = new Map<string, AbortController>();
  private localFiles = new Map<string, File>();
  private historyTimer?: ReturnType<typeof setTimeout>;
  private previewTimer?: ReturnType<typeof setTimeout>;
  private serial = 0;
  private started = false;
  private paused = false;
  private itemMutationGen = new Map<string, number>();
  private stateGen = new Map<string, number>();
  private inboxGen = new Map<string, number>();
  private stateInFlight = new Map<string, number>();
  private inboxInFlight = new Map<string, number>();
  private inboxChains = new Map<string, Promise<unknown>>();
  private deleteGen = new Map<string, number>();
  private pendingDeletes = new Set<string>();
  private runningCommandIds = new Set<string>();
  private optimisticRuns = new Map<string, AutomationRun>();
  private alternateTriggers = new Map<string, AutomationTriggerDraft>();
  private disconnectRepoGen = new Map<string, number>();
  private disconnectingRepoIds = new Set<string>();
  private readonly runsCache = new Map<string, { runs: AutomationRun[]; runsToken: string }>();
  private readonly knownItems = new Map<string, Automation>();
  private returnToTemplatesOnClose = false;
  private returnSelectedIdOnClose = "";
  private draftInitialSnapshot = "";
  private readonly unsubscribeLocale: () => void;
  private readonly unsubscribeRunChanged: (() => void) | null;
  private readonly unsubscribeGitHubConnectionChanged: (() => void) | null;
  private readonly hasRunRealtime: boolean;
  constructor(
    private readonly port: AutomationPort,
    private readonly navigation: {
      openThread(id: string): void;
      openRouterThread(routerConversationId: string, runId: string, signal: AbortSignal): Promise<void>;
      login(): void;
      openGitHubManageAccess?(manageUrl: string): void;
    },
    private readonly now = Date.now,
    private readonly timezone = browserTimezone(),
    private readonly summaryCatalog?: Pick<
      AutomationSummaryCatalog,
      "upsert" | "markDeleted"
    >,
    subscribeRunChanged?: (handlers: {
      apply(change: { automationId?: string; runId?: string }): void;
      reread(): void;
    }) => () => void,
    subscribeGitHubConnectionChanged?: (changed: () => void) => () => void,
  ) {
    this.unsubscribeLocale = subscribeDokodLocale(() => {
      if (this.lifetime.signal.aborted) return;
      if (this.store.draft) {
        this.validateDraft();
      }
    });
    this.unsubscribeGitHubConnectionChanged = subscribeGitHubConnectionChanged
      ? subscribeGitHubConnectionChanged(() => {
          if (this.lifetime.signal.aborted) return;
          if (this.store.github.userAccess.connection) {
            void this.refreshGitHubUser();
          }
        })
      : null;
    this.hasRunRealtime = Boolean(subscribeRunChanged);
    this.unsubscribeRunChanged = subscribeRunChanged
      ? subscribeRunChanged({
          apply: (change) => {
            this.historyIntent.clear(change.automationId);
            if (this.lifetime.signal.aborted || this.paused) return;
            if (!this.store.selectedId) return;
            if (change.automationId && change.automationId !== this.store.selectedId) return;
            if (change.runId && !this.store.runs.some((r) => r.id === change.runId)) {
              void this.readHistory();
            } else if (this.store.runs.some(activeRun)) {
              void this.updateActiveRuns();
            }
          },
          reread: () => {
            this.historyIntent.clear();
            if (this.lifetime.signal.aborted || this.paused || !this.store.selectedId) return;
            if (this.store.runs.some(activeRun)) void this.updateActiveRuns();
          },
        })
      : null;
  }
  private controller() {
    const c = new AbortController();
    if (this.lifetime.signal.aborted) {
      c.abort();
      return c;
    }
    this.lifetime.signal.addEventListener("abort", () => c.abort(), {
      once: true,
      signal: c.signal,
    });
    return c;
  }
  private noteError(error: unknown) {
    if (error instanceof DokodServerError) {
      if (error.reason === "UNAUTHENTICATED") {
        this.store.signedOut = true;
      } else if (error.reason === "GITHUB_REAUTH_REQUIRED") {
        this.markGitHubReauthRequired();
      }
    }
    return failure(error);
  }
  async activate() {
    this.paused = false;
    if (this.started) {
      this.followRuns();
      await this.readList(false, { reuse: true });
      return;
    }
    this.started = true;
    await Promise.all([this.readList(false, { reuse: true }), this.refreshGitHub(true)]);
  }
  private githubAuthorization?: AbortController;
  private githubUserRead?: AbortController;
  private githubUserSearch?: AbortController;
  private githubFileRead?: AbortController;
  async refreshGitHub(silent = false) {
    const api = this.port.github;
    const signal = this.lifetime.signal;
    if (!api || signal.aborted) return;
    const state = this.store.github;
    if (!silent) {
      state.loading = true;
      state.error = "";
    }
    try {
      const catalog = await api.catalog(signal);
      if (signal.aborted) return;
      state.available = catalog.available;
      state.catalog = catalog.triggers ?? [];
      state.repositories = catalog.available
        ? (await api.repositories(signal)).filter(
            (repo) => !this.disconnectingRepoIds.has(repo.id),
          )
        : [];
    } catch (error) {
      if (!signal.aborted && !silent) state.error = this.noteError(error);
    } finally {
      if (!signal.aborted) {
        if (!silent) state.loading = false;
        this.validateDraft();
      }
    }
  }

  private markGitHubReauthRequired() {
    const access = this.store.github.userAccess;
    this.githubUserSearch?.abort();
    this.githubFileRead?.abort();
    access.searching = false;
    access.file = null;
    access.repositories = [];
    access.nextPage = "";
    access.connection = access.connection
      ? { ...access.connection, status: "reauth_required" }
      : {
          userId: "",
          status: "reauth_required",
          login: "",
          enabled: true,
          manageUrl: "",
          scopes: [],
          revision: "0",
        };
  }

  private async githubMutation(
    operation: () => Promise<void>,
    options?: { readonly repairingRepositoryId?: string },
  ) {
    const state = this.store.github;
    if (state.busy || this.lifetime.signal.aborted) return;
    state.busy = true;
    state.repairingRepositoryId = options?.repairingRepositoryId ?? "";
    state.error = "";
    state.notice = "";
    try {
      await operation();
    } catch (error) {
      if (!this.lifetime.signal.aborted) {
        state.error = this.noteError(error);
      }
    } finally {
      if (!this.lifetime.signal.aborted) {
        state.busy = false;
        state.repairingRepositoryId = "";
      }
    }
  }

  async authorizeGitHub() {
    const user = this.port.githubUser;
    if (!user) return;
    await this.githubMutation(async () => {
      this.store.github.userAccess.error = "";
      const controller = (this.githubAuthorization = this.controller());
      try {
        if (await connectGitHub(
          user.authorize,
          controller.signal,
          undefined,
          user.connection,
        )) await this.refreshGitHubUser();
      } catch (error) {
        if (!controller.signal.aborted) this.store.github.userAccess.error = githubConnectionError(error);
      } finally {
        controller.abort();
      }
    });
  }

  async refreshGitHubUser() {
    const user = this.port.githubUser;
    const access = this.store.github.userAccess;
    if (!user || this.lifetime.signal.aborted) return;
    this.githubUserRead?.abort();
    const controller = (this.githubUserRead = this.controller());
    const { signal } = controller;
    access.checking = true;
    access.error = "";
    try {
      const connection = await user.connection(signal);
      if (signal.aborted) return;
      if (connection.login !== access.connection?.login || connection.status !== "connected") {
        this.githubUserSearch?.abort();
        this.githubFileRead?.abort();
        access.searching = false;
        access.file = null;
        access.repositories = [];
        access.nextPage = "";
      }
      access.connection = connection;
      if (connection.status === "connected") await this.loadUserGitHubRepositories();
    } catch (error) {
      if (!signal.aborted) {
        access.error = this.noteError(error);
      }
    } finally {
      if (!signal.aborted) access.checking = false;
      controller.abort();
    }
  }
  async loadUserGitHubRepositories(more = false) {
    const user = this.port.githubUser;
    const access = this.store.github.userAccess;
    if (!user || access.connection?.status !== "connected" || (more && !access.nextPage)) return;
    this.githubUserSearch?.abort();
    const controller = (this.githubUserSearch = this.controller());
    const { signal } = controller;
    access.searching = true;
    access.error = "";
    try {
      const page = await user.repositories(more ? access.nextPage : "", signal);
      if (signal.aborted) return;
      const repositories = more ? [...access.repositories, ...page.repositories] : page.repositories;
      access.repositories = [...new Map(repositories.map((r) => [r.repositoryId, r])).values()];
      access.nextPage = page.nextPage;
    } catch (error) {
      if (!signal.aborted) {
        access.error = this.noteError(error);
      }
    } finally {
      if (!signal.aborted) access.searching = false;
      controller.abort();
    }
  }
  async connectUserGitHubRepository(id: string) {
    await this.githubMutation(async () => {
      const access = this.store.github.userAccess;
      const repo = access.repositories.find((r) => r.repositoryId === id);
      if (!repo?.admin) return;
      const draftKey = this.store.draft?.key;
      const result = await this.port.github!.connect(id, this.lifetime.signal);
      if (this.lifetime.signal.aborted) return;
      await Promise.all([this.refreshGitHub(), this.readList(false)]);
      const current = this.store.draft;
      if (current && current.key === draftKey && !this.lifetime.signal.aborted) {
        const activeIds = new Set(
          this.store.github.repositories
            .filter((entry) => entry.status === "active")
            .map((entry) => entry.id),
        );
        for (const entry of current.triggers) {
          if (entry.type === "github" && !activeIds.has(entry.trigger.repositoryConnectionId)) {
            this.changeGitHubTrigger(entry.key, { repositoryConnectionId: result.id });
          }
        }
      }
    });
  }
  async readUserGitHubFile(id: string, path: string, ref: string) {
    const user = this.port.githubUser;
    if (!user) return;
    this.githubFileRead?.abort();
    const controller = (this.githubFileRead = this.controller());
    const { signal } = controller;
    const access = this.store.github.userAccess;
    access.file = { repositoryId: id, status: "loading" };
    try {
      const file = await user.readRepositoryFile(id, path, ref, signal);
      if (signal.aborted) return;
      const bytes = Uint8Array.from(atob(file.content), (char) => char.charCodeAt(0));
      let text: string | null = null;
      try {
        const decoded = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
        if (!decoded.includes("\0")) text = decoded;
      } catch {
        // Non-UTF-8 files are not displayed in the text preview.
      }
      access.file = { repositoryId: id, status: "ready", path: file.path, text };
    } catch (error) {
      if (!signal.aborted) {
        if (
          error instanceof DokodServerError &&
          error.reason === "GITHUB_REAUTH_REQUIRED"
        ) {
          access.error = this.noteError(error);
        } else {
          access.file = {
            repositoryId: id,
            status: "error",
            error:
              error instanceof DokodServerError &&
              error.reason === "FAILED_PRECONDITION"
                ? t("automations.service.filePreviewTooLarge")
                : this.noteError(error),
          };
        }
      }
    } finally {
      controller.abort();
    }
  }
  async disconnectGitHubRepository(id: string) {
    const api = this.port.github;
    if (!api || this.lifetime.signal.aborted || this.disconnectingRepoIds.has(id))
      return;
    const state = this.store.github;
    const prevIndex = state.repositories.findIndex((repo) => repo.id === id);
    if (prevIndex === -1) return;
    const prev = copy(state.repositories[prevIndex]!);
    const generation = (this.disconnectRepoGen.get(id) ?? 0) + 1;
    this.disconnectRepoGen.set(id, generation);
    this.disconnectingRepoIds.add(id);

    state.error = "";
    state.notice = "";
    state.repositories = state.repositories.filter((repo) => repo.id !== id);
    const draft = this.store.draft;
    const clearedDraftKey = draft && !draft.id ? draft.key : 0;
    const clearedKeys: string[] = [];
    if (draft && !draft.id) {
      for (const entry of draft.triggers) {
        if (entry.type === "github" && entry.trigger.repositoryConnectionId === id) {
          clearedKeys.push(entry.key);
          entry.trigger.repositoryConnectionId = "";
        }
      }
    }
    if (draft) this.validateDraft();

    try {
      const result = await api.disconnect(id, this.lifetime.signal);
      if (this.lifetime.signal.aborted) return;
      if (this.disconnectRepoGen.get(id) === generation) {
        this.disconnectingRepoIds.delete(id);
      }
      const manualCleanup = result.webhookDeleted === false;
      if (manualCleanup) {
        state.notice = t("automations.service.webhookCleanupManual");
      }
      void Promise.all([this.refreshGitHub(true), this.readList(false)]).then(() => {
        if (this.lifetime.signal.aborted) return;
        if (manualCleanup) {
          state.notice = t("automations.service.webhookCleanupManual");
        }
        if (this.store.draft) this.validateDraft();
      });
    } catch (error) {
      if (this.lifetime.signal.aborted) return;
      if (error instanceof DokodServerError && error.reason === "NOT_FOUND") {
        if (this.disconnectRepoGen.get(id) === generation) {
          this.disconnectingRepoIds.delete(id);
        }
        void Promise.all([this.refreshGitHub(true), this.readList(false)]);
        return;
      }
      if (error instanceof DokodRequestError && error.uncertain) {
        try {
          const repos = await api.repositories(this.lifetime.signal);
          if (this.lifetime.signal.aborted) return;
          if (this.disconnectRepoGen.get(id) !== generation) return;
          const repo = repos.find((entry) => entry.id === id);
          if (!repo || repo.status === "revoked") {
            this.disconnectingRepoIds.delete(id);
            state.repositories = repos.filter(
              (repo) => !this.disconnectingRepoIds.has(repo.id),
            );
            state.error = "";
            if (this.store.draft) this.validateDraft();
            void this.readList(false);
            return;
          }
        } catch {
          // Re-check failed; roll back and surface the error.
        }
      }
      if (this.disconnectRepoGen.get(id) === generation) {
        this.disconnectingRepoIds.delete(id);
        if (!state.repositories.some((repo) => repo.id === id)) {
          const next = [...state.repositories];
          next.splice(Math.min(prevIndex, next.length), 0, prev);
          state.repositories = next;
        }
        const currentDraft = this.store.draft;
        if (clearedKeys.length && currentDraft?.key === clearedDraftKey) {
          for (const entry of currentDraft.triggers) {
            if (entry.type === "github" && clearedKeys.includes(entry.key) && !entry.trigger.repositoryConnectionId) {
              entry.trigger.repositoryConnectionId = id;
            }
          }
        }
        if (this.store.draft) this.validateDraft();
        const message = this.noteError(error);
        state.error = message;
        toast.error(message);
      }
    } finally {
      if (this.disconnectRepoGen.get(id) === generation) {
        this.disconnectingRepoIds.delete(id);
      }
    }
  }
  async repairGitHubRepository(id: string) {
    const existing = this.store.github.repositories.find((repo) => repo.id === id);
    if (existing && existing.status !== "active") return;
    await this.githubMutation(async () => {
      await this.port.github!.repair(id, this.lifetime.signal);
      await this.refreshGitHub();
      if (!this.lifetime.signal.aborted) {
        this.store.github.notice = t("automations.service.webhookRepaired");
      }
    }, { repairingRepositoryId: id });
  }
  private newTrigger(type: AutomationTriggerDraft["type"], key: string = crypto.randomUUID()): AutomationTriggerDraft {
    if (type === "schedule") {
      return { type, key, schedule: { spec: { kind: "daily", hour: 9 }, timezone: this.timezone } };
    }
    const { repositories, catalog } = this.store.github;
    const repository = repositories.find((repo) => repo.status === "active");
    return {
      type, key,
      trigger: {
        type,
        event: catalog[0]?.event ?? "pr_ready",
        repositoryConnectionId: repository?.id ?? "",
      },
    };
  }
  switchTrigger(key: string, type: AutomationTriggerDraft["type"]) {
    const draft = this.store.draft;
    if (!draft || this.store.saving) return;
    const index = draft.triggers.findIndex((entry) => entry.key === key);
    const current = draft.triggers[index];
    if (!current || current.type === type) return;
    draft.triggers[index] = this.alternateTriggers.get(key) ?? this.newTrigger(type, key);
    this.alternateTriggers.set(key, copy(current));
    this.validateDraft();
    this.schedulePreview();
  }
  addTrigger(type: AutomationTriggerDraft["type"]) {
    const d = this.store.draft;
    if (!d || this.store.saving || encodeTriggers(d.triggers).length >= 32) return;
    d.triggers.push(this.newTrigger(type));
    this.validateDraft();
    this.schedulePreview();
  }
  removeTrigger(key: string) {
    const d = this.store.draft;
    if (!d || this.store.saving || d.triggers.length <= 1) return;
    this.alternateTriggers.delete(key);
    d.triggers = d.triggers.filter((entry) => entry.key !== key);
    this.validateDraft();
    this.schedulePreview();
  }
  changeGitHubTrigger(key: string, patch: Partial<Pick<AutomationGitHubTrigger, "event" | "repositoryConnectionId">>) {
    const entry = this.store.draft?.triggers.find((entry) => entry.key === key);
    if (entry?.type !== "github" || this.store.saving) return;
    const trigger = entry.trigger;
    entry.trigger = patch.event && patch.event !== trigger.event
      ? { id: trigger.id, type: "github", event: patch.event, repositoryConnectionId: trigger.repositoryConnectionId }
      : { ...trigger, ...patch };
    this.validateDraft();
  }
  changeGitHubFilter(key: string, field: keyof AutomationGitHubFilters, value: string | boolean | undefined) {
    const entry = this.store.draft?.triggers.find((entry) => entry.key === key);
    if (entry?.type !== "github" || this.store.saving) return;
    const trigger = entry.trigger;
    if (value === undefined) delete trigger[field];
    else if (isGitHubArrayField(field) && typeof value === "string")
      trigger[field] = value.split(/[,，]/).map((value) => value.trim());
    else if (isGitHubBooleanField(field) && typeof value === "boolean")
      trigger[field] = value;
    else if ((field === "contains" || field === "regex") && typeof value === "string")
      trigger[field] = value;
    this.validateDraft();
  }
  private validateTriggers(d: AutomationDraft): string {
    if (!d.triggers.length) return t("automations.trigger.minimum");
    if (encodeTriggers(d.triggers).length > 32) return t("automations.trigger.maximum");
    const github = this.store.github;
    const now = this.now();
    for (const entry of d.triggers) {
      if (entry.type === "schedule") {
        if (this.isPreservedElapsedOnce(d, entry, now)) continue;
        const error = validateSchedule(entry.schedule, now);
        if (error) return error;
        continue;
      }
      if (!github.available)
        return t("automations.service.validation.githubUnavailable");
      if (!github.repositories.some((r) => r.id === entry.trigger.repositoryConnectionId && r.status === "active"))
        return t("automations.service.validation.githubInvalidRepo");
      if (!github.catalog.some((kind) => kind.event === entry.trigger.event))
        return t("automations.service.validation.githubInvalidEvent");
    }
    return "";
  }
  private isPreservedElapsedOnce(
    d: AutomationDraft,
    entry: AutomationTriggerDraft,
    now: number,
  ): boolean {
    if (!d.id || entry.type !== "schedule" || !entry.id || entry.schedule.spec.kind !== "once")
      return false;
    const at = Date.parse(entry.schedule.spec.at ?? "");
    if (!Number.isFinite(at) || at > now) return false;
    const saved = this.store.items.find((item) => item.id === d.id);
    const matchesSaved = saved?.triggers.some(
      (trigger) =>
        trigger.type === "once" &&
        trigger.id === entry.id &&
        Date.parse(trigger.at) === at,
    );
    if (!matchesSaved) return false;
    return d.triggers.some(
      (other) =>
        other.key !== entry.key &&
        (other.type === "github" ||
          other.schedule.spec.kind !== "once" ||
          Date.parse(other.schedule.spec.at ?? "") > now),
    );
  }
  async refresh() {
    this.historyIntent.clear();
    await this.readList(false);
  }
  async loadMore() {
    if (this.store.nextPageToken && !this.store.loading)
      await this.readList(true);
  }
  private readList(more: boolean, { reuse = false } = {}): Promise<void> {
    const current = this.listRead;
    if (reuse && current && current.more === more && !current.controller.signal.aborted) {
      return current.promise;
    }
    current?.controller.abort();
    const controller = this.controller();
    const promise = this.fetchList(more, controller).finally(() => {
      if (this.listRead?.controller === controller) this.listRead = undefined;
    });
    this.listRead = { controller, more, promise };
    return promise;
  }
  private async fetchList(more: boolean, c: AbortController) {
    this.store.loading = true;
    try {
      const page = await this.port.definitions.list(
        AUTOMATION_PAGE_SIZE,
        more ? this.store.nextPageToken : "",
        c.signal,
      );
      if (c.signal.aborted) return;
      const draft = this.store.draft;
      const previousDraftItem = draft?.id
        ? (this.store.items.find((item) => item.id === draft.id) ?? this.knownItems.get(draft.id))
        : undefined;
      const automations = page.automations
        .filter((a) => !this.pendingDeletes.has(a.id))
        .map((a) => this.mergeInFlightItemFields(a));
      this.rememberItems(automations);
      for (const item of automations) {
        this.summaryCatalog?.upsert(item);
      }
      const pinned = this.pinnedItem;
      const preservePinned =
        !more &&
        pinned &&
        !this.pendingDeletes.has(pinned.id) &&
        this.store.selectedId === pinned.id &&
        !automations.some((a) => a.id === pinned.id)
          ? [pinned]
          : [];
      this.store.items = more
        ? [
            ...new Map(
              [...this.store.items, ...automations].map((a) => [a.id, a]),
            ).values(),
          ]
        : [...preservePinned, ...automations];
      if (!this.store.saving && draft?.id && previousDraftItem?.revision === draft.revision) {
        const refreshed = page.automations.find((item) => item.id === draft.id);
        if (
          refreshed &&
          refreshed.revision !== draft.revision &&
          sameAutomationContent(previousDraftItem, refreshed)
        ) {
          draft.revision = refreshed.revision;
        }
      }
      this.store.nextPageToken = page.nextPageToken;
      this.store.loaded = true;
      this.store.error = "";
      if (
        !this.store.draft &&
        this.store.selectedId &&
        !this.store.items.some((a) => a.id === this.store.selectedId)
      ) {
        this.clearSelection();
      }
      this.revealSelected();
      this.selectInitialIfNeeded();
    } catch (e) {
      if (!c.signal.aborted) this.store.error = this.noteError(e);
    } finally {
      if (!c.signal.aborted) this.store.loading = false;
      c.abort();
    }
  }
  private rememberItems(items: readonly Automation[]) {
    for (const item of items) {
      if (item.state === "deleted" || this.pendingDeletes.has(item.id)) {
        this.knownItems.delete(item.id);
      } else {
        this.knownItems.set(item.id, copy(item));
      }
    }
  }
  private forgetItem(id: string) {
    this.knownItems.delete(id);
  }
  private syncRunningAutomationIds() {
    const ids = new Set<string>(this.runningCommandIds);
    if (this.store.selectedId && this.store.runs.some(activeRun)) {
      ids.add(this.store.selectedId);
    }
    for (const [automationId, cached] of this.runsCache) {
      if (cached.runs.some(activeRun)) ids.add(automationId);
    }
    const next = [...ids];
    const current = this.store.runningAutomationIds;
    if (
      next.length === current.length &&
      next.every((id, index) => current[index] === id)
    ) {
      return;
    }
    this.store.runningAutomationIds = next;
  }
  private selectInitialIfNeeded() {
    if (
      this.store.draft ||
      this.store.selectedId ||
      this.store.showingTemplates ||
      (this.openRead && !this.openRead.signal.aborted)
    ) {
      return;
    }
    const target = selectDefaultAutomation(
      this.store.items,
      this.store.filter,
      readLastSelectedId(),
    );
    if (!target) return;
    this.store.selectedId = target.id;
    writeLastSelectedId(target.id);
    this.seedCachedRuns(target.id);
    void this.readHistory();
  }
  private visibleItems() {
    return this.store.items.filter((item) => matchesAutomationFilter(item, this.store.filter));
  }
  /** Moves to the tab that lists the selected automation when the current one does not. */
  private revealSelected() {
    const selected = this.store.items.find((item) => item.id === this.store.selectedId);
    if (selected && !matchesAutomationFilter(selected, this.store.filter))
      this.store.filter = this.store.filter === "time" ? "event" : "time";
  }
  setFilter(value: AutomationFilter) {
    if (this.store.draft || this.store.saving || this.store.filter === value)
      return;
    this.openRead?.abort();
    this.store.showingTemplates = false;
    this.store.filter = value;
    this.store.error = "";
    if (this.visibleItems().some((item) => item.id === this.store.selectedId)) return;
    this.pinnedItem = null;
    this.clearSelection();
    this.selectInitialIfNeeded();
  }
  openTemplates() {
    if (this.store.draft || this.store.saving) return;
    this.store.showingTemplates = true;
  }
  closeTemplates() {
    if (this.store.draft || this.store.saving) return;
    this.store.showingTemplates = false;
    this.selectInitialIfNeeded();
  }
  create(templateId?: string) {
    if (this.store.draft || this.store.saving) return;
    const prevShowingTemplates = this.store.showingTemplates;
    const prevSelectedId = this.store.selectedId;
    this.openRead?.abort();
    this.pinnedItem = null;
    this.store.notice = "";
    this.clearSelection();
    this.closeEditor();
    this.returnToTemplatesOnClose = prevShowingTemplates;
    this.returnSelectedIdOnClose = prevSelectedId;
    this.store.showingTemplates = false;
    const example = getAutomationExample(templateId);
    const spec = changeFrequency(
      example?.frequency ?? "daily",
      {
        kind: "daily",
        hour: example?.hour ?? 9,
        minute: 0,
        excludedWeekdays: example?.excludedWeekdays
          ? [...example.excludedWeekdays]
          : undefined,
      },
      this.now(),
    );
    if (example?.frequency === "weekly") spec.weekdays = [5];
    const initialTriggers: AutomationTriggerDraft[] =
      example?.triggerKind === "github"
        ? (() => {
            const baseTrigger = this.newTrigger("github");
            if (baseTrigger.type !== "github") return [baseTrigger];
            return [
              {
                ...baseTrigger,
                trigger: {
                  ...baseTrigger.trigger,
                  ...(example.githubEvent ? { event: example.githubEvent } : {}),
                  ...(example.githubFilters ?? {}),
                },
              },
            ];
          })()
        : !example && !prevShowingTemplates && this.store.filter === "event"
          ? [this.newTrigger("github")]
          : [{ type: "schedule", key: crypto.randomUUID(), schedule: { spec, timezone: this.timezone } }];
    this.store.draft = {
      key: ++this.serial,
      id: "",
      revision: "",
      title: example?.title ?? "",
      prompt: example?.prompt ?? "",
      attachments: [],
      executionMode: "main",
      publishToInbox: false,
      triggers: initialTriggers,
    };
    this.draftInitialSnapshot = this.draftComparableSnapshot();
    this.validateDraft();
    this.schedulePreview();
  }
  duplicate(id: string) {
    const item = this.store.items.find((a) => a.id === id) ?? this.knownItems.get(id);
    if (!item || this.store.draft || this.store.saving) return;
    const prevSelectedId = this.store.selectedId;
    this.openRead?.abort();
    this.pinnedItem = null;
    this.store.notice = "";
    this.clearSelection();
    this.closeEditor();
    this.returnToTemplatesOnClose = false;
    this.returnSelectedIdOnClose = prevSelectedId || item.id;
    this.store.showingTemplates = false;
    const cloned = copy(item);
    const rawTitle = t("automations.editor.duplicateTitle", { title: cloned.title });
    const title = [...rawTitle].slice(0, 120).join("");
    this.store.draft = {
      key: ++this.serial,
      id: "",
      revision: "",
      title,
      prompt: cloned.prompt,
      attachments: cloned.attachments,
      executionMode: cloned.executionMode,
      publishToInbox: cloned.publishToInbox,
      triggers: cloned.triggers.map((trigger): AutomationTriggerDraft => {
        if (trigger.type === "github") {
          const { id: _triggerId, ...rest } = trigger;
          return { type: "github", key: crypto.randomUUID(), trigger: rest };
        }
        return { type: "schedule", key: crypto.randomUUID(), schedule: decodeSchedule(trigger) };
      }),
    };
    this.store.attachments = cloned.attachments.map((attachment) => ({
      id: String(++this.serial),
      name: attachment.name || attachment.resourceId,
      bytes: Number(attachment.sizeBytes || 0),
      image: attachment.kind === "image",
      progress: 100,
      status: "ready",
      error: "",
      attachment,
    }));
    this.draftInitialSnapshot = this.draftComparableSnapshot();
    this.validateDraft();
    this.schedulePreview();
  }
  edit(id: string) {
    const item = this.store.items.find((a) => a.id === id);
    if (
      !item ||
      this.store.draft ||
      this.isRunningCommand(id) ||
      this.store.saving
    )
      return;
    this.store.notice = "";
    this.clearSelection();
    this.closeEditor();
    this.returnToTemplatesOnClose = false;
    this.returnSelectedIdOnClose = id;
    this.store.showingTemplates = false;
    this.store.selectedId = id;
    const { triggers, ...definition } = copy(item);
    this.store.draft = {
      ...definition,
      triggers: triggers.map((trigger): AutomationTriggerDraft =>
        trigger.type === "github"
          ? { type: "github", key: trigger.id ?? crypto.randomUUID(), trigger }
          : { type: "schedule", key: trigger.id ?? crypto.randomUUID(), id: trigger.id, schedule: decodeSchedule(trigger) },
      ),
      key: ++this.serial,
    };
    this.store.attachments = definition.attachments.map((attachment) => ({
      id: String(++this.serial),
      name: attachment.name || attachment.resourceId,
      bytes: Number(attachment.sizeBytes || 0),
      image: attachment.kind === "image",
      progress: 100,
      status: "ready",
      error: "",
      attachment,
    }));
    this.draftInitialSnapshot = this.draftComparableSnapshot();
    this.validateDraft();
    this.schedulePreview();
  }
  private draftComparableSnapshot(): string {
    const draft = this.store.draft;
    if (!draft) return "";
    return JSON.stringify({
      title: draft.title.trim(),
      prompt: draft.prompt.trim(),
      executionMode: draft.executionMode,
      publishToInbox: draft.publishToInbox,
      triggers: draft.triggers.map((trigger) => {
        if (trigger.type === "github") return { type: "github", trigger: trigger.trigger };
        const { timezone, spec } = trigger.schedule;
        const { excludedWeekdays = [], ...fields } = spec;
        return { type: "schedule", timezone, fields, excludedWeekdays: [...excludedWeekdays].sort() };
      }),
      attachments: this.store.attachments.map((item) => ({
        status: item.status,
        resourceId: item.attachment?.resourceId ?? "",
        name: item.name,
        bytes: item.bytes,
      })),
    });
  }
  isDraftDirty(): boolean {
    if (!this.store.draft) return false;
    return this.draftComparableSnapshot() !== this.draftInitialSnapshot;
  }
  private clearAttachments() {
    for (const item of this.store.attachments) {
      if (item.previewUrl && typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
        URL.revokeObjectURL(item.previewUrl);
      }
    }
    this.localFiles.clear();
    this.store.attachments = [];
  }
  private resetEditorState() {
    this.githubAuthorization?.abort();
    this.previewRead?.abort();
    this.uploadReads.forEach((c) => c.abort());
    this.uploadReads.clear();
    clearTimeout(this.previewTimer);
    this.store.draft = null;
    this.alternateTriggers.clear();
    this.draftInitialSnapshot = "";
    this.clearAttachments();
    this.store.draftError = "";
    this.store.preview = { loading: false, times: [], error: "" };
  }
  closeEditor() {
    if (this.store.saving) return;
    const hadDraft = !!this.store.draft;
    this.resetEditorState();
    if (hadDraft) {
      const restoreTemplates = this.returnToTemplatesOnClose;
      const restoreSelectedId = this.returnSelectedIdOnClose;
      this.returnToTemplatesOnClose = false;
      this.returnSelectedIdOnClose = "";
      if (restoreTemplates) {
        this.store.showingTemplates = true;
      }
      if (this.store.selectedId) {
        if (this.store.items.some((item) => item.id === this.store.selectedId)) {
          this.seedCachedRuns(this.store.selectedId);
          void this.readHistory();
        } else {
          this.clearSelection();
          this.selectInitialIfNeeded();
        }
      } else if (
        restoreSelectedId &&
        this.store.items.some((item) => item.id === restoreSelectedId)
      ) {
        this.store.selectedId = restoreSelectedId;
        writeLastSelectedId(restoreSelectedId);
        this.seedCachedRuns(restoreSelectedId);
        void this.readHistory();
      } else {
        this.selectInitialIfNeeded();
      }
    }
  }
  changeDraft(
    patch: Partial<
      Pick<
        AutomationDraft,
        "title" | "prompt" | "executionMode" | "publishToInbox"
      >
    >,
  ) {
    if (!this.store.draft || this.store.saving) return;
    Object.assign(this.store.draft, copy(patch));
    this.validateDraft();
  }
  private syncAttachments() {
    const d = this.store.draft;
    if (!d) return;
    d.attachments = this.store.attachments.flatMap((item) =>
      item.attachment ? [copy(item.attachment)] : [],
    );
  }
  private validateDraft() {
    const d = this.store.draft;
    if (!d) return;
    this.store.saveBlocked = this.draftProblem(d);
  }
  private draftProblem(d: AutomationDraft): string {
    if (this.store.saving) return t("automations.service.validation.saving");
    if (!d.title.trim()) return t("automations.service.validation.titleRequired");
    if ([...d.title.trim()].length > 120) return t("automations.service.validation.titleTooLong");
    if (/\p{Cc}/u.test(d.title)) return t("automations.service.validation.titleControlChars");
    if (!d.prompt.trim()) return t("automations.service.validation.promptRequired");
    if ([...d.prompt.trim()].length > MAX_AUTOMATION_PROMPT_LENGTH) return t("automations.service.validation.promptTooLong");
    if (this.store.attachments.some((a) => a.status !== "ready"))
      return t("automations.service.validation.attachmentsPending");
    if (this.store.attachments.length > 16) return t("automations.service.validation.tooManyAttachments");
    if (hasUnfilledTemplatePlaceholder(d.prompt)) return t("automations.service.validation.unfilledPlaceholder");
    const triggerProblem = this.validateTriggers(d);
    if (triggerProblem) return triggerProblem;
    if (d.id && !this.isDraftDirty()) return t("automations.service.validation.noChanges");
    return "";
  }
  changeSchedule(key: string, schedule: ScheduleForm) {
    const entry = this.store.draft?.triggers.find((entry) => entry.key === key);
    if (entry?.type !== "schedule" || this.store.saving) return;
    entry.schedule = copy(schedule);
    this.validateDraft();
    this.schedulePreview();
  }
  private schedulePreview() {
    clearTimeout(this.previewTimer);
    this.previewRead?.abort();
    const now = this.now();
    const schedules = this.previewSchedules(now);
    const times = schedules.every(({ schedule }) => !validateSchedule(schedule, now))
      ? estimateNextRuns(schedules.map(({ schedule }) => schedule), now)
      : [];
    this.store.preview = { loading: schedules.length > 0 && !times.length, times, error: "" };
    if (schedules.length) {
      this.previewTimer = setTimeout(() => void this.preview(), 300);
    }
  }
  private previewSchedules(now: number) {
    const d = this.store.draft;
    if (!d) return [];
    return d.triggers.filter(
      (entry): entry is Extract<AutomationTriggerDraft, { type: "schedule" }> =>
        entry.type === "schedule" && !this.isPreservedElapsedOnce(d, entry, now),
    );
  }
  async preview() {
    clearTimeout(this.previewTimer);
    const now = this.now();
    const schedules = this.previewSchedules(now);
    if (!schedules.length) return;
    const preview = this.store.preview;
    const error = schedules.map(({ schedule }) => validateSchedule(schedule, now)).find(Boolean);
    if (error) {
      preview.loading = false;
      preview.error = error;
      return;
    }
    const triggers = encodeTriggers(schedules);
    if (triggers.length > 32) {
      preview.loading = false;
      preview.error = t("automations.trigger.maximum");
      return;
    }
    this.previewRead?.abort();
    const c = (this.previewRead = this.controller());
    preview.loading = !preview.times.length;
    preview.error = "";
    try {
      const value = await this.port.definitions.preview(
        triggers,
        c.signal,
      );
      if (!c.signal.aborted)
        this.store.preview = {
          loading: false,
          times: value.nextRuns,
          error: value.nextRunsError
            ? t("automations.service.previewUnavailable")
            : "",
        };
    } catch (e) {
      if (!c.signal.aborted) this.store.preview.error = this.noteError(e);
    } finally {
      if (!c.signal.aborted) this.store.preview.loading = false;
      c.abort();
    }
  }
  async addFiles(files: readonly File[]) {
    const d = this.store.draft;
    if (!d || this.store.saving) return;
    if (this.store.attachments.length + files.length > 16) {
      this.store.draftError = t("automations.service.validation.tooManyAttachments");
      return;
    }
    const key = d.key;
    await Promise.all(
      files.map(async (file) => {
        const id = String(++this.serial);
        const held = this.store.attachments.reduce(
          (total, item) => {
            if (item.status === "ready" || item.status === "uploading") {
              total.bytes += item.bytes;
              if (item.image) total.images += item.bytes;
            }
            return total;
          },
          { bytes: 0, images: 0 },
        );
        const image = /^image\/(png|jpeg|webp)$/.test(file.type);
        const problem = attachmentProblem(file, held);
        const previewUrl =
          image && !problem ? URL.createObjectURL(file) : undefined;
        if (!problem) {
          this.localFiles.set(id, file);
        }
        this.store.attachments.push({
          id,
          name: file.name,
          ...(file.type ? { mimeType: file.type } : {}),
          ...(file.size > 0 ? { sizeBytes: file.size } : {}),
          bytes: file.size,
          image,
          progress: 0,
          status: problem ? "failed" : "uploading",
          error: problem,
          ...(previewUrl ? { previewUrl } : {}),
        });
        this.validateDraft();
        if (problem) return;
        const c = this.controller();
        this.uploadReads.set(id, c);
        try {
          const resourceId = await this.port.upload(
            file,
            c.signal,
            (percent) => {
              if (!c.signal.aborted) {
                const row = this.store.attachments.find((a) => a.id === id);
                if (row) row.progress = percent;
              }
            },
          );
          if (c.signal.aborted || this.store.draft?.key !== key) return;
          const row = this.store.attachments.find((a) => a.id === id);
          if (!row) return;
          row.status = "ready";
          row.progress = 100;
          row.error = "";
          row.attachment = {
            kind: /^image\/(png|jpeg|webp)$/.test(file.type) ? "image" : "file",
            name: file.name,
            resourceId,
            sizeBytes: String(file.size),
            mimeType: file.type,
          };
          this.syncAttachments();
        } catch (e) {
          if (!c.signal.aborted && this.store.draft?.key === key) {
            const row = this.store.attachments.find((a) => a.id === id);
            if (row) {
              row.status = "failed";
              row.error = this.noteError(e);
            }
          }
        } finally {
          this.uploadReads.delete(id);
          c.abort();
          if (!this.lifetime.signal.aborted) this.validateDraft();
        }
      }),
    );
  }
  removeAttachment(id: string) {
    if (!this.store.draft || this.store.saving) return;
    this.uploadReads.get(id)?.abort();
    this.uploadReads.delete(id);
    this.localFiles.delete(id);
    const removed = this.store.attachments.find((a) => a.id === id);
    if (removed?.previewUrl) URL.revokeObjectURL(removed.previewUrl);
    this.store.attachments = this.store.attachments.filter((a) => a.id !== id);
    this.syncAttachments();
    this.validateDraft();
  }
  localAttachmentFile(id: string): File | undefined {
    return this.lifetime.signal.aborted || !id ? undefined : this.localFiles.get(id);
  }
  async save() {
    this.validateDraft();
    const d = this.store.draft;
    if (!d || this.store.saveBlocked) return;
    this.store.saving = true;
    this.store.draftError = "";
    this.validateDraft();
    const existingIds = d.id ? null : new Set(this.store.items.map((a) => a.id));
    try {
      const input = write(d);
      const saved = d.id
        ? await this.port.definitions.update(
            d.id,
            d.revision,
            input,
            this.lifetime.signal,
          )
        : await this.port.definitions.create(input, this.lifetime.signal);
      if (this.lifetime.signal.aborted) return;
      this.finishSave(saved);
    } catch (e) {
      if (this.lifetime.signal.aborted) return;
      this.store.draftError = this.noteError(e);
      if (e instanceof DokodRequestError && e.uncertain) {
        if (d.id) {
          try {
            const value = await this.port.definitions.get(
              d.id,
              this.lifetime.signal,
            );
            if (this.lifetime.signal.aborted) return;
            if (value.revision !== d.revision) {
              this.finishSave(value);
              return;
            }
            this.accept(value);
          } catch {
            // Keep the save failure message so the user can retry directly.
          }
        } else {
          await this.refresh();
          if (this.lifetime.signal.aborted) return;
          const created = this.store.items.find(
            (a) => !existingIds?.has(a.id) && a.title === d.title.trim(),
          );
          if (created) {
            this.finishSave(created);
            return;
          }
        }
      }
    } finally {
      if (!this.lifetime.signal.aborted) {
        this.store.saving = false;
        this.validateDraft();
      }
    }
  }
  private reportSave(saved: Automation) {
    if (saved.syncState === "failed") {
      toast.error(t("automations.detail.syncFailedNotice"));
    } else {
      this.store.notice = t("automations.service.savedNotice");
    }
  }
  async resync(id: string) {
    const item = this.store.items.find((entry) => entry.id === id);
    if (!item || item.syncState !== "failed" || this.store.resyncingIds.includes(id)) return;
    this.store.resyncingIds.push(id);
    try {
      // Re-save the exact revision. No draft round trip or trigger re-encoding.
      const saved = await this.port.definitions.update(
        id, item.revision, writeFromItem(item, item.publishToInbox), this.lifetime.signal,
      );
      if (this.lifetime.signal.aborted || this.pendingDeletes.has(id)) return;
      if (this.store.items.find((entry) => entry.id === id)?.revision === item.revision) {
        this.replaceItem(this.mergeInFlightItemFields(saved));
      }
      this.reportSave(saved);
    } catch (error) {
      if (this.lifetime.signal.aborted) return;
      toast.error(this.noteError(error));
      await this.refresh();
    } finally {
      this.store.resyncingIds = this.store.resyncingIds.filter((entry) => entry !== id);
    }
  }
  private finishSave(saved: Automation) {
    this.store.saving = false;
    this.returnToTemplatesOnClose = false;
    this.returnSelectedIdOnClose = "";
    this.store.showingTemplates = false;
    this.store.selectedId = saved.id;
    writeLastSelectedId(saved.id);
    this.accept(saved);
    this.closeEditor();
    this.reportSave(saved);
  }
  private replaceItem(value: Automation) {
    if (this.pinnedItem?.id === value.id) this.pinnedItem = value;
    this.rememberItems([value]);
    this.summaryCatalog?.upsert(value);
    const index = this.store.items.findIndex((a) => a.id === value.id);
    if (index === -1) return;
    const next = [...this.store.items];
    next[index] = value;
    this.store.items = next;
    this.revealSelected();
  }
  private mergeInFlightItemFields(value: Automation): Automation {
    const current = this.store.items.find((a) => a.id === value.id);
    const keepState = Boolean(current && this.stateInFlight.has(value.id));
    const keepInbox = Boolean(current && this.inboxInFlight.has(value.id));
    if (!keepState && !keepInbox) return value;
    return {
      ...value,
      ...(keepState && current ? { state: current.state } : {}),
      ...(keepInbox && current ? { publishToInbox: current.publishToInbox } : {}),
    };
  }
  private restoreDeletedAutomation(
    item: Automation,
    prevIndex: number,
    prevPinned: Automation | null,
    wasSelected: boolean,
    prevRuns: AutomationRun[],
    prevRunsToken: string,
  ) {
    this.summaryCatalog?.upsert(item);
    this.rememberItems([item]);
    if (prevPinned && !this.pinnedItem) {
      this.pinnedItem = prevPinned;
    }
    if (!this.store.items.some((a) => a.id === item.id)) {
      const next = [...this.store.items];
      const insertAt = prevIndex >= 0 ? Math.min(prevIndex, next.length) : 0;
      next.splice(insertAt, 0, item);
      this.store.items = next;
    }
    if (
      wasSelected &&
      !this.store.selectedId &&
      !this.store.draft &&
      matchesAutomationFilter(item, this.store.filter)
    ) {
      this.store.selectedId = item.id;
      this.store.runs = prevRuns;
      this.store.runsToken = prevRunsToken;
      this.followRuns();
    }
  }
  private accept(value: Automation) {
    if (value.state === "deleted") {
      if (this.pinnedItem?.id === value.id) this.pinnedItem = null;
      this.forgetItem(value.id);
      this.runsCache.delete(value.id);
      this.syncRunningAutomationIds();
      this.summaryCatalog?.markDeleted(value.id);
      this.store.items = this.store.items.filter((a) => a.id !== value.id);
      return;
    }
    if (this.pinnedItem?.id === value.id) this.pinnedItem = value;
    this.rememberItems([value]);
    this.summaryCatalog?.upsert(value);
    const otherItems = this.store.items.filter((a) => a.id !== value.id);
    this.store.items = [value, ...otherItems];
    this.revealSelected();
  }
  setPublishToInbox(id: string, enabled: boolean): Promise<void> {
    if (this.store.draft || this.store.saving || this.pendingDeletes.has(id))
      return Promise.resolve();
    const item = this.store.items.find((a) => a.id === id);
    if (!item || item.publishToInbox === enabled) return Promise.resolve();
    const prev = copy(item);
    const inboxGen = (this.inboxGen.get(id) ?? 0) + 1;
    this.inboxGen.set(id, inboxGen);
    const itemGen = (this.itemMutationGen.get(id) ?? 0) + 1;
    this.itemMutationGen.set(id, itemGen);
    this.inboxInFlight.set(id, inboxGen);

    const optimistic: Automation = { ...prev, publishToInbox: enabled };
    this.replaceItem(optimistic);
    this.store.error = "";
    this.store.notice = "";

    const prevChain = this.inboxChains.get(id) ?? Promise.resolve();
    const next = prevChain
      .catch(() => undefined)
      .then(async () => {
        if (this.lifetime.signal.aborted || this.pendingDeletes.has(id)) return;
        // If a newer toggle already superseded this queued entry, skip the intermediate call.
        if (this.inboxGen.get(id) !== inboxGen) return;
        const latest = this.store.items.find((a) => a.id === id);
        if (!latest) return;
        const target = copy(latest);

        try {
          const saved = await this.port.definitions.update(
            target.id,
            target.revision,
            writeFromItem(target, enabled),
            this.lifetime.signal,
          );
          if (this.lifetime.signal.aborted || this.pendingDeletes.has(id)) return;
          if (this.inboxGen.get(id) !== inboxGen) {
            // Preserve the updated server revision for the subsequent queued toggle while keeping its optimistic flag.
            this.replaceItem(this.mergeInFlightItemFields(saved));
            return;
          }
          if (this.inboxInFlight.get(id) === inboxGen) this.inboxInFlight.delete(id);
          this.replaceItem(this.mergeInFlightItemFields(saved));
          this.store.notice = saved.publishToInbox
            ? t("automations.service.inboxEnabledNotice")
            : t("automations.service.inboxDisabledNotice");
        } catch (e) {
          if (this.lifetime.signal.aborted) return;
          if (e instanceof DokodRequestError && e.uncertain) {
            try {
              const latestRemote = await this.port.definitions.get(
                id,
                this.lifetime.signal,
              );
              if (this.lifetime.signal.aborted || this.pendingDeletes.has(id))
                return;
              if (this.inboxGen.get(id) !== inboxGen) {
                if (latestRemote.state !== "deleted") {
                  this.replaceItem(this.mergeInFlightItemFields(latestRemote));
                }
                return;
              }
              if (this.inboxInFlight.get(id) === inboxGen)
                this.inboxInFlight.delete(id);
              if (latestRemote.publishToInbox === enabled) {
                this.replaceItem(this.mergeInFlightItemFields(latestRemote));
                this.store.error = "";
                this.store.notice = latestRemote.publishToInbox
                  ? t("automations.service.inboxEnabledNotice")
                  : t("automations.service.inboxDisabledNotice");
                return;
              }
              if (latestRemote.state === "deleted") {
                this.accept(latestRemote);
              } else {
                this.replaceItem(this.mergeInFlightItemFields(latestRemote));
              }
              const message = this.noteError(e);
              this.store.error = message;
              toast.error(message);
              return;
            } catch {
              // Keep the concrete failure message and roll back below.
            }
          }
          if (this.pendingDeletes.has(id) || this.inboxGen.get(id) !== inboxGen)
            return;
          if (this.inboxInFlight.get(id) === inboxGen) this.inboxInFlight.delete(id);
          const current = this.store.items.find((a) => a.id === id);
          if (current) {
            if (this.itemMutationGen.get(id) === itemGen) {
              this.replaceItem({ ...prev, revision: current.revision });
            } else {
              this.replaceItem({
                ...copy(current),
                publishToInbox: prev.publishToInbox,
              });
            }
          }
          const message = this.noteError(e);
          this.store.error = message;
          toast.error(message);
        } finally {
          if (this.inboxInFlight.get(id) === inboxGen) {
            this.inboxInFlight.delete(id);
          }
        }
      });
    const tail = next.finally(() => {
      if (this.inboxChains.get(id) === tail) {
        this.inboxChains.delete(id);
      }
    });
    this.inboxChains.set(id, tail);
    return next;
  }
  async command(id: string, action: "pause" | "resume" | "run") {
    if (action !== "run") {
      if (this.pendingDeletes.has(id) || this.lifetime.signal.aborted) return;
      const existing = this.store.items.find((a) => a.id === id);
      const expectedState = action === "pause" ? "paused" : "enabled";
      if (!existing || existing.state === expectedState) return;
      const prev = copy(existing);
      const stateGen = (this.stateGen.get(id) ?? 0) + 1;
      this.stateGen.set(id, stateGen);
      const itemGen = (this.itemMutationGen.get(id) ?? 0) + 1;
      this.itemMutationGen.set(id, itemGen);
      this.stateInFlight.set(id, stateGen);

      const optimistic: Automation = { ...prev, state: expectedState };
      this.replaceItem(optimistic);
      this.store.error = "";
      this.store.notice = "";

      try {
        const value = await this.port.definitions[action](
          id,
          this.lifetime.signal,
        );
        if (this.lifetime.signal.aborted || this.pendingDeletes.has(id)) return;
        if (this.stateGen.get(id) !== stateGen) return;
        if (this.stateInFlight.get(id) === stateGen)
          this.stateInFlight.delete(id);
        this.replaceItem(this.mergeInFlightItemFields(value));
      } catch (e) {
        if (this.lifetime.signal.aborted) return;
        if (e instanceof DokodRequestError && e.uncertain) {
          try {
            const latest = await this.port.definitions.get(
              id,
              this.lifetime.signal,
            );
            if (this.lifetime.signal.aborted || this.pendingDeletes.has(id))
              return;
            if (this.stateGen.get(id) !== stateGen) return;
            if (this.stateInFlight.get(id) === stateGen)
              this.stateInFlight.delete(id);
            if (latest.state === expectedState) {
              this.replaceItem(this.mergeInFlightItemFields(latest));
              this.store.error = "";
              return;
            }
            if (latest.state === "deleted") {
              this.accept(latest);
            } else {
              this.replaceItem(this.mergeInFlightItemFields(latest));
            }
            const message = this.noteError(e);
            this.store.error = message;
            toast.error(message);
            return;
          } catch {
            // Re-check failed; roll back below.
          }
        }
        if (this.pendingDeletes.has(id) || this.stateGen.get(id) !== stateGen)
          return;
        if (this.stateInFlight.get(id) === stateGen)
          this.stateInFlight.delete(id);
        const current = this.store.items.find((a) => a.id === id);
        if (current) {
          if (this.itemMutationGen.get(id) === itemGen) {
            this.replaceItem(prev);
          } else {
            this.replaceItem({
              ...copy(current),
              state: prev.state,
              pauseReason: prev.pauseReason,
              nextRuns: prev.nextRuns,
            });
          }
        }
        const message = this.noteError(e);
        this.store.error = message;
        toast.error(message);
      } finally {
        if (this.stateInFlight.get(id) === stateGen) {
          this.stateInFlight.delete(id);
        }
      }
      return;
    }

    if (
      this.pendingDeletes.has(id) ||
      this.lifetime.signal.aborted ||
      this.isRunningCommand(id)
    ) {
      return;
    }
    this.historyIntent.clear();
    this.runningCommandIds.add(id);
    this.syncRunPending();
    this.store.error = "";
    this.store.notice = "";
    const startedSelectedId = this.store.selectedId;
    const nowIso = new Date(this.now()).toISOString();
    const optimisticRun: AutomationRun = {
      id: `${OPTIMISTIC_RUN_ID_PREFIX}${id}:${++this.serial}`,
      automationId: id,
      state: "starting",
      reason: "",
      routerConversationId: "",
      computerId: "",
      waitReason: "",
      resultPreview: "",
      origin: { kind: "manual" },
      createdAt: nowIso,
      submittedAt: nowIso,
    };
    this.optimisticRuns.set(id, optimisticRun);
    const existingCachedBefore = this.runsCache.get(id);
    const baseRunsForId =
      this.store.selectedId === id
        ? this.store.runs.filter((r) => !isOptimisticRunId(r.id))
        : (existingCachedBefore?.runs.filter((r) => !isOptimisticRunId(r.id)) ?? []);
    const baseTokenForId =
      this.store.selectedId === id
        ? this.store.runsToken
        : (existingCachedBefore?.runsToken ?? "");
    this.cacheRuns(id, [optimisticRun, ...baseRunsForId], baseTokenForId);
    if (this.store.selectedId === id) {
      this.store.runs = [optimisticRun, ...baseRunsForId];
    } else if (!this.store.draft && !this.store.saving) {
      this.store.showingTemplates = false;
      this.openRead?.abort();
      this.pinnedItem = null;
      this.clearSelection();
      this.store.selectedId = id;
      writeLastSelectedId(id);
      this.seedCachedRuns(id);
    }

    const removeOptimisticRun = () => {
      if (this.optimisticRuns.get(id)?.id === optimisticRun.id) {
        this.optimisticRuns.delete(id);
      }
      const cached = this.runsCache.get(id);
      if (cached && cached.runs.some((r) => r.id === optimisticRun.id)) {
        this.cacheRuns(
          id,
          cached.runs.filter((r) => r.id !== optimisticRun.id),
          cached.runsToken,
        );
      }
      if (this.store.selectedId === id) {
        this.store.runs = this.store.runs.filter((r) => r.id !== optimisticRun.id);
      }
      this.syncRunningAutomationIds();
    };

    try {
      const run = await this.port.definitions.run(id, this.lifetime.signal);
      if (this.lifetime.signal.aborted) return;
      delete this.store.unconfirmedRuns[id];
      if (this.optimisticRuns.get(id)?.id === optimisticRun.id) {
        this.optimisticRuns.delete(id);
      }
      const existingCached = this.runsCache.get(id);
      if (existingCached) {
        this.cacheRuns(
          id,
          [
            run,
            ...existingCached.runs.filter(
              (r) => r.id !== run.id && r.id !== optimisticRun.id,
            ),
          ],
          existingCached.runsToken,
        );
      }
      if (this.store.selectedId === id) {
        this.store.runs = [
          run,
          ...this.store.runs.filter(
            (r) => r.id !== run.id && r.id !== optimisticRun.id,
          ),
        ];
        this.cacheRuns(id, this.store.runs, this.store.runsToken);
        await this.readHistory();
      } else if (
        !this.store.draft &&
        !this.store.saving &&
        this.store.selectedId === startedSelectedId
      ) {
        await this.select(id);
      }
      if (this.store.selectedId === id) {
        this.store.runs = [
          run,
          ...this.store.runs.filter(
            (r) => r.id !== run.id && r.id !== optimisticRun.id,
          ),
        ];
        this.cacheRuns(id, this.store.runs, this.store.runsToken);
        this.followRuns();
      }
    } catch (e) {
      if (this.lifetime.signal.aborted) return;
      const message = this.noteError(e);
      if (e instanceof DokodRequestError && e.uncertain) {
        if (this.optimisticRuns.get(id)?.id === optimisticRun.id) {
          this.optimisticRuns.delete(id);
        }
        // The known runs may be out of date, so an earlier one must not pass for this one.
        this.store.unconfirmedRuns[id] = Math.max(
          Date.parse(nowIso) - CLOCK_SKEW_MS,
          ...baseRunsForId.map((r) => Date.parse(r.createdAt) || 0),
        );
        if (this.store.selectedId === id) {
          await this.refreshHistory();
        } else if (
          !this.store.draft &&
          !this.store.saving &&
          this.store.selectedId === startedSelectedId
        ) {
          await this.select(id);
        }
        if (this.lifetime.signal.aborted) return;
        removeOptimisticRun();
        this.settleUnconfirmedRun(id);
        if (this.store.unconfirmedRuns[id] === undefined) this.followRuns();
        else toast.error(t("automations.service.runUnconfirmed"));
        return;
      }
      removeOptimisticRun();
      this.store.error = message;
      toast.error(message);
    } finally {
      this.runningCommandIds.delete(id);
      if (!this.lifetime.signal.aborted) this.syncRunPending();
    }
  }
  takeNotice(): string {
    const current = this.store.notice;
    this.store.notice = "";
    return current;
  }
  isRunningCommand(id: string): boolean {
    return (
      this.runningCommandIds.has(id) ||
      (this.store.pending?.action === "run" && this.store.pending.id === id)
    );
  }
  private syncRunPending() {
    const firstId = this.runningCommandIds.values().next().value;
    this.store.pending = firstId ? { id: firstId, action: "run" } : null;
    this.syncRunningAutomationIds();
  }
  requestDelete(id: string) {
    if (!this.isRunningCommand(id))
      this.store.deleting = this.store.items.find((a) => a.id === id) ?? null;
  }
  cancelDelete() {
    this.store.deleting = null;
  }
  async confirmDelete() {
    const deleting = this.store.deleting;
    if (!deleting || this.pendingDeletes.has(deleting.id)) return;
    this.historyIntent.clear();
    const item = copy(deleting);
    const prevIndex = this.store.items.findIndex((a) => a.id === item.id);
    const prevVisibleIndex = this.visibleItems().findIndex((a) => a.id === item.id);
    const prevPinned =
      this.pinnedItem?.id === item.id ? copy(this.pinnedItem) : null;
    const wasSelected = this.store.selectedId === item.id;
    const prevRuns = wasSelected ? copy(this.store.runs) : [];
    const prevRunsToken = wasSelected ? this.store.runsToken : "";

    const deleteGen = (this.deleteGen.get(item.id) ?? 0) + 1;
    this.deleteGen.set(item.id, deleteGen);
    this.itemMutationGen.set(
      item.id,
      (this.itemMutationGen.get(item.id) ?? 0) + 1,
    );
    this.pendingDeletes.add(item.id);

    this.store.deleting = null;
    this.store.error = "";
    this.store.notice = "";
    if (this.pinnedItem?.id === item.id) this.pinnedItem = null;
    this.forgetItem(item.id);
    this.runsCache.delete(item.id);
    this.store.items = this.store.items.filter((a) => a.id !== item.id);
    this.summaryCatalog?.markDeleted(item.id);
    if (wasSelected) {
      this.clearSelection();
      const visible = this.visibleItems();
      const nextTarget = visible[Math.min(Math.max(prevVisibleIndex, 0), visible.length - 1)];
      if (nextTarget && !this.store.showingTemplates) {
        this.store.selectedId = nextTarget.id;
        writeLastSelectedId(nextTarget.id);
        this.seedCachedRuns(nextTarget.id);
        void this.readHistory();
      } else {
        writeLastSelectedId("");
      }
    }
    this.syncRunningAutomationIds();

    try {
      const result = await this.port.definitions.delete(
        item.id,
        this.lifetime.signal,
      );
      if (
        !this.lifetime.signal.aborted &&
        this.deleteGen.get(item.id) === deleteGen
      ) {
        this.accept(result);
        if (this.store.selectedId === item.id) this.clearSelection();
      }
    } catch (e) {
      if (this.lifetime.signal.aborted) return;
      if (e instanceof DokodServerError && e.reason === "NOT_FOUND") {
        return;
      }
      if (e instanceof DokodRequestError && e.uncertain) {
        try {
          const latest = await this.port.definitions.get(
            item.id,
            this.lifetime.signal,
          );
          if (this.lifetime.signal.aborted) return;
          if (latest.state === "deleted") {
            this.accept(latest);
            return;
          }
          if (this.deleteGen.get(item.id) === deleteGen) {
            this.restoreDeletedAutomation(
              latest,
              prevIndex,
              prevPinned ? latest : null,
              wasSelected,
              prevRuns,
              prevRunsToken,
            );
            const message = this.noteError(e);
            this.store.error = message;
            toast.error(message);
          }
          return;
        } catch (checkError) {
          if (this.lifetime.signal.aborted) return;
          if (
            checkError instanceof DokodServerError &&
            checkError.reason === "NOT_FOUND"
          ) {
            return;
          }
        }
      }
      if (this.deleteGen.get(item.id) === deleteGen) {
        this.restoreDeletedAutomation(
          item,
          prevIndex,
          prevPinned,
          wasSelected,
          prevRuns,
          prevRunsToken,
        );
        const message = this.noteError(e);
        this.store.error = message;
        toast.error(message);
      }
    } finally {
      if (this.deleteGen.get(item.id) === deleteGen) {
        this.pendingDeletes.delete(item.id);
      }
    }
  }
  private clearSelection() {
    this.resultRead?.abort();
    this.historyGeneration++;
    this.historyRead?.abort();
    clearTimeout(this.historyTimer);
    this.store.selectedId = "";
    this.store.runs = [];
    this.store.runsToken = "";
    this.store.historyError = "";
    this.store.historyLoading = false;
  }
  private seedCachedRuns(id: string) {
    const cached = this.runsCache.get(id);
    if (!cached) return;
    this.store.runs = cached.runs.map((r) => ({ ...r }));
    this.store.runsToken = cached.runsToken;
  }
  private cacheRuns(id: string, runs: readonly AutomationRun[], runsToken: string) {
    this.runsCache.delete(id);
    this.runsCache.set(id, { runs: runs.map((r) => ({ ...r })), runsToken });
    while (this.runsCache.size > 20) {
      const oldest = this.runsCache.keys().next().value;
      if (!oldest) break;
      this.runsCache.delete(oldest);
    }
    this.syncRunningAutomationIds();
  }
  async select(id: string) {
    if (this.store.draft || this.store.saving)
      return;
    this.store.showingTemplates = false;
    if (this.store.selectedId === id) {
      writeLastSelectedId(id);
      return;
    }
    this.openRead?.abort();
    this.pinnedItem = null;
    this.store.notice = "";
    this.clearSelection();
    this.store.selectedId = id;
    this.revealSelected();
    writeLastSelectedId(id);
    this.seedCachedRuns(id);
    await this.readHistory(this.isRunningCommand(id) ? "refresh" : "select");
  }
  async openById(id: string) {
    const target = id.trim();
    if (!target || this.store.draft || this.store.saving) return;
    this.openRead?.abort();
    const c = (this.openRead = this.controller());
    this.store.showingTemplates = false;
    if (this.store.selectedId !== target && this.store.items.some((a) => a.id === target)) {
      this.store.notice = "";
      this.clearSelection();
      this.store.selectedId = target;
      this.revealSelected();
      writeLastSelectedId(target);
    }
    try {
      const item = await this.port.definitions.get(target, c.signal);
      if (c.signal.aborted || this.store.draft || this.store.saving) return;
      if (item.state === "deleted") {
        this.accept(item);
        if (this.store.selectedId === target) this.clearSelection();
        this.store.notice = t("automations.service.deletedOrInaccessible");
        return;
      }
      if (this.store.selectedId !== item.id) {
        this.store.notice = "";
        this.clearSelection();
        this.store.selectedId = item.id;
      }
      writeLastSelectedId(item.id);
      this.pinnedItem = item;
      this.accept(item);
      await this.readHistory();
    } catch (e) {
      if (c.signal.aborted) return;
      if (
        e instanceof DokodServerError &&
        e.reason === "NOT_FOUND"
      ) {
        this.summaryCatalog?.markDeleted(target);
        if (this.pinnedItem?.id === target) this.pinnedItem = null;
        this.forgetItem(target);
        this.store.items = this.store.items.filter((a) => a.id !== target);
        if (this.store.selectedId === target) this.clearSelection();
        this.store.notice = t("automations.service.deletedOrInaccessible");
        return;
      }
      this.store.error = this.noteError(e);
    } finally {
      c.abort();
    }
  }
  async refreshHistory() {
    await this.readHistory();
  }
  async loadMoreRuns() {
    if (this.store.runsToken && !this.store.historyLoading)
      await this.readHistory("more");
  }
  private readonly historyIntent = new IntentRead<Awaited<ReturnType<AutomationPort["definitions"]["runs"]>>>();

  preloadHistory(id: string) {
    if (this.lifetime.signal.aborted || id === this.store.selectedId || this.runsCache.has(id) ||
        this.isRunningCommand(id) || this.pendingDeletes.has(id)) return;
    this.historyIntent.warm(id, signal => this.port.definitions.runs(id, 6, "", signal));
  }

  async checkRuns(id: string) {
    const { signal } = this.lifetime;
    const skip = () => signal.aborted || id === this.store.selectedId ||
      this.isRunningCommand(id) || this.pendingDeletes.has(id);
    if (skip()) return;
    try {
      const page = await this.historyIntent.read(id, signal, () => this.port.definitions.runs(id, 6, "", signal));
      if (!skip()) this.cacheRuns(id, page.runs, page.nextPageToken);
    } catch {
      // The menu keeps what was known; opening the automation reports the error.
    }
  }

  cachedActiveRun(id: string) {
    return this.runsCache.get(id)?.runs.find(activeRun);
  }

  /** The history shows the run that "run now" got no answer for, so nothing is left to confirm. */
  private settleUnconfirmedRun(id: string) {
    const after = this.store.unconfirmedRuns[id];
    if (after === undefined || this.store.selectedId !== id) return;
    if (this.store.runs.some((r) =>
      !isOptimisticRunId(r.id) && r.origin.kind === "manual" && Date.parse(r.createdAt) > after))
      delete this.store.unconfirmedRuns[id];
  }

  private async readHistory(mode: "refresh" | "select" | "more" = "refresh") {
    const more = mode === "more";
    const id = this.store.selectedId;
    if (!id) return;
    this.historyRead?.abort();
    const c = (this.historyRead = this.controller());
    try {
      const read = () => this.port.definitions.runs(
        id,
        more ? 10 : 6,
        more ? this.store.runsToken : "",
        c.signal,
      );
      const result = mode === "select" ? this.historyIntent.read(id, c.signal, read) : read();
      this.store.historyLoading = result instanceof Promise && (more || !this.runsCache.has(id));
      const page = result instanceof Promise ? await result : result;
      if (c.signal.aborted) return;
      const pendingOptimistic = !more ? this.optimisticRuns.get(id) : undefined;
      const nextRuns = more
        ? [
            ...new Map(
              [...this.store.runs, ...page.runs].map((r) => [r.id, r]),
            ).values(),
          ]
        : pendingOptimistic
          ? [pendingOptimistic, ...page.runs]
          : page.runs;
      this.store.runs = nextRuns;
      this.store.runsToken = page.nextPageToken;
      this.store.historyError = "";
      this.cacheRuns(id, this.store.runs, this.store.runsToken);
      this.settleUnconfirmedRun(id);
      this.followRuns();
    } catch (e) {
      if (!c.signal.aborted) this.store.historyError = this.noteError(e);
    } finally {
      if (!c.signal.aborted) this.store.historyLoading = false;
      c.abort();
    }
  }
  deactivate() {
    this.resultRead?.abort();
    this.paused = true;
    this.githubAuthorization?.abort();
    clearTimeout(this.historyTimer);
  }
  private followRuns() {
    clearTimeout(this.historyTimer);
    if (this.paused || !this.store.runs.some(activeRun)) return;
    // Realtime push handles immediate state changes; keep a slow fallback poll only when active runs exist.
    this.historyTimer = setTimeout(
      () => void this.updateActiveRuns(),
      this.hasRunRealtime ? 30_000 : 3000,
    );
  }
  private async updateActiveRuns() {
    const id = this.store.selectedId,
      generation = this.historyGeneration;
    const runs = this.store.runs.filter(
      (r) => activeRun(r) && !isOptimisticRunId(r.id),
    );
    if (!runs.length) return;
    try {
      const values = await Promise.all(
        runs.map((r) =>
          this.port.definitions.getRun(r.id, this.lifetime.signal),
        ),
      );
      if (
        this.lifetime.signal.aborted ||
        this.store.selectedId !== id ||
        this.historyGeneration !== generation
      )
        return;
      const byId = new Map(values.map((r) => [r.id, r]));
      this.store.runs = this.store.runs.map((r) =>
        !activeRun(r) || this.store.cancellingRunIds.includes(r.id) ? r : (byId.get(r.id) ?? r),
      );
      this.store.historyError = "";
      this.cacheRuns(id, this.store.runs, this.store.runsToken);
      this.followRuns();
    } catch {
      if (
        !this.lifetime.signal.aborted &&
        this.store.selectedId === id &&
        this.historyGeneration === generation
      ) {
        this.followRuns();
      }
    }
  }
  canCancelRun(id: string) {
    return !isOptimisticRunId(id) && !this.store.cancellingRunIds.includes(id);
  }
  async cancelRun(id: string) {
    if (this.lifetime.signal.aborted || !this.canCancelRun(id)) return;
    const existing = this.store.runs.find((r) => r.id === id);
    if (!existing || !activeRun(existing)) return;
    const selectedId = this.store.selectedId;
    const signal = this.lifetime.signal;
    this.store.cancellingRunIds.push(id);
    this.store.historyError = "";
    const apply = (run: AutomationRun) => {
      if (signal.aborted || this.store.selectedId !== selectedId) return;
      this.store.runs = this.store.runs.map((current) => current.id === id ? run : current);
      this.cacheRuns(selectedId, this.store.runs, this.store.runsToken);
      this.followRuns();
    };
    try {
      apply(await this.port.definitions.cancelRun(id, signal));
    } catch (error) {
      if (signal.aborted) return;
      if (error instanceof DokodRequestError && error.uncertain) {
        try {
          const latest = await this.port.definitions.getRun(id, signal);
          apply(latest);
          if (!activeRun(latest)) return;
        } catch {
          // Report the original cancellation error if the follow-up read also failed.
        }
      }
      if (signal.aborted) return;
      const message = this.noteError(error);
      if (this.store.selectedId === selectedId) this.store.historyError = message;
      toast.error(message);
    } finally {
      this.store.cancellingRunIds = this.store.cancellingRunIds.filter((runId) => runId !== id);
    }
  }
  openThread(threadId: string) {
    this.resultRead?.abort();
    if (!threadId) return;
    this.navigation.openThread(threadId);
  }
  async openResult({ routerConversationId, threadRunId }: Pick<AutomationRun, "routerConversationId" | "threadRunId">) {
    this.resultRead?.abort();
    if (!routerConversationId) return;
    const read = (this.resultRead = this.controller());
    try {
      await this.navigation.openRouterThread(routerConversationId, threadRunId ?? "", read.signal);
    } catch (error) {
      if (!read.signal.aborted) toast.error(this.noteError(error));
    } finally {
      read.abort();
    }
  }
  openGitHubManageAccess() {
    const url = this.store.github.userAccess.connection?.manageUrl;
    if (!url || this.lifetime.signal.aborted) return;
    if (this.navigation.openGitHubManageAccess) {
      this.navigation.openGitHubManageAccess(url);
      return;
    }
    if (typeof window !== "undefined") {
      window.open(url, "_blank", "noopener,noreferrer");
    }
  }
  startLogin() {
    this.navigation.login();
  }
  dispose() {
    this.unsubscribeLocale();
    this.unsubscribeRunChanged?.();
    this.unsubscribeGitHubConnectionChanged?.();
    this.lifetime.abort();
    this.openRead?.abort();
    this.uploadReads.forEach((c) => c.abort());
    this.clearAttachments();
    this.historyIntent.clear();
    this.runsCache.clear();
    this.knownItems.clear();
    this.optimisticRuns.clear();
    this.inboxChains.clear();
    clearTimeout(this.historyTimer);
    clearTimeout(this.previewTimer);
  }
}
