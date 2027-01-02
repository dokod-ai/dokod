import { createDecorator } from "@dokod/infra/di";
import type { Snapshot } from "valtio";
import type {
  Automation,
  AutomationDraft,
  AutomationRun,
  AutomationFilter,
  AutomationSnapshot,
} from "./domain/models";
import type { AutomationGitHubFilters, AutomationGitHubTrigger } from "@dokod/sdk";
import type { ScheduleForm } from "./domain/schedule";
export type * from "./domain/models";
export {
  automationMentionMarkdown,
  parseAutomationMention,
} from "./domain/mentions";
export { automationRunReasonLabel, automationRunWaitLabel } from "./domain/runReasons";
export interface AutomationSummaryEntry {
  status: "loading" | "ready" | "not-found" | "error";
  item: Automation | null;
  refreshing: boolean;
  error: string;
  fetchedAt: number;
}
export interface AutomationSummaryCatalogSnapshot {
  entries: Record<string, AutomationSummaryEntry>;
}
export interface AutomationSummaryCatalog {
  readonly _serviceBrand: undefined;
  readonly store: Snapshot<AutomationSummaryCatalogSnapshot>;
  ensure(id: string): void;
  upsert(item: Automation): void;
  markDeleted(id: string): void;
}
export const IAutomationSummaryCatalog =
  createDecorator<AutomationSummaryCatalog>("dokod-automation-summary-catalog");
export interface AutomationsService {
  readonly _serviceBrand: undefined;
  readonly store: Snapshot<AutomationSnapshot>;
  /** Opens the page; a return visit keeps the shown list and refreshes it in the background. */
  activate(): Promise<void>;
  /** Closes the page; loaded data stays, page-only polling stops until the next visit. */
  deactivate(): void;
  refresh(): Promise<void>;
  authorizeGitHub(): Promise<void>;
  refreshGitHub(): Promise<void>;
  refreshGitHubUser(): Promise<void>;
  loadUserGitHubRepositories(more?: boolean): Promise<void>;
  connectUserGitHubRepository(id: string): Promise<void>;
  disconnectGitHubRepository(id: string): Promise<void>;
  repairGitHubRepository(id: string): Promise<void>;
  readUserGitHubFile(id: string, path: string, ref: string): Promise<void>;
  switchTrigger(key: string, type: "schedule" | "github"): void;
  addTrigger(type: "schedule" | "github"): void;
  removeTrigger(key: string): void;
  changeGitHubTrigger(
    key: string,
    patch: Partial<Pick<AutomationGitHubTrigger, "event" | "repositoryConnectionId">>,
  ): void;
  changeGitHubFilter(
    key: string,
    field: keyof AutomationGitHubFilters,
    value: string | boolean | undefined,
  ): void;
  loadMore(): Promise<void>;
  setFilter(value: AutomationFilter): void;
  openTemplates(): void;
  closeTemplates(): void;
  create(templateId?: string): void;
  duplicate(id: string): void;
  edit(id: string): void;
  closeEditor(): void;
  changeDraft(
    patch: Partial<
      Pick<
        AutomationDraft,
        "title" | "prompt" | "executionMode" | "publishToInbox"
      >
    >,
  ): void;
  changeSchedule(key: string, schedule: ScheduleForm): void;
  preview(): Promise<void>;
  addFiles(files: readonly File[]): Promise<void>;
  removeAttachment(id: string): void;
  /** Read-only lookup for local browser File objects attached in the current editor session. */
  localAttachmentFile?(id: string): File | undefined;
  isDraftDirty(): boolean;
  save(): Promise<void>;
  takeNotice(): string;
  isRunningCommand(id: string): boolean;
  setPublishToInbox(id: string, enabled: boolean): Promise<void>;
  command(id: string, action: "pause" | "resume" | "run"): Promise<void>;
  requestDelete(id: string): void;
  cancelDelete(): void;
  confirmDelete(): Promise<void>;
  preloadHistory(id: string): void;
  /** Reads the newest runs of an automation that is not open, to learn whether one is in progress. */
  checkRuns(id: string): Promise<void>;
  /** The run in progress of an automation that is not open, as last read. */
  cachedActiveRun(id: string): Snapshot<AutomationRun> | undefined;
  select(id: string): Promise<void>;
  openById(id: string): Promise<void>;
  loadMoreRuns(): Promise<void>;
  refreshHistory(): Promise<void>;
  resync(id: string): Promise<void>;
  canCancelRun(id: string): boolean;
  cancelRun(id: string): Promise<void>;
  /** Opens the conversation a Run reported to, at that Run when it is known. */
  openResult(run: Pick<AutomationRun, "routerConversationId" | "threadRunId">): Promise<void>;
  openThread(threadId: string): void;
  openGitHubManageAccess(): void;
  startLogin(): void;
}
export const IAutomations =
  createDecorator<AutomationsService>("dokod-automations");
