import type {
  Automation,
  AutomationAttachment,
  AutomationGitHubTrigger,
  AutomationRun,
  AutomationTrigger,
  AutomationWrite,
  GitHubConnection,
  GitHubRepository,
} from "@dokod/sdk";
export type {
  Automation,
  AutomationAttachment,
  AutomationGitHubTrigger,
  AutomationRun,
  AutomationTrigger,
  AutomationWrite,
};

export const MAX_AUTOMATION_PROMPT_LENGTH = 8000;

export type AutomationTriggerDraft =
  | { type: "schedule"; key: string; id?: string; schedule: import("./schedule").ScheduleForm }
  | { type: "github"; key: string; trigger: AutomationGitHubTrigger };

export interface AutomationDraft extends Omit<AutomationWrite, "triggers"> {
  executionMode: "main" | "project";
  publishToInbox: boolean;
  triggers: AutomationTriggerDraft[];
  key: number;
  id: string;
  revision: string;
}
export interface DraftAttachment {
  id: string;
  name: string;
  mimeType?: string;
  sizeBytes?: number;
  bytes: number;
  image: boolean;
  progress: number;
  status: "uploading" | "ready" | "failed";
  error: string;
  previewUrl?: string;
  attachment?: AutomationAttachment;
}
export interface GitHubConnectionState {
  loading: boolean;
  busy: boolean;
  repairingRepositoryId: string;
  error: string;
  notice: string;
  available: boolean;
  repositories: import("@dokod/sdk").GitHubEventRepository[];
  catalog: import("@dokod/sdk").AutomationEventType[];
  userAccess: {
    checking: boolean;
    connection: GitHubConnection | null;
    error: string;
    repositories: GitHubRepository[];
    nextPage: string;
    searching: boolean;
    file: (
      | { repositoryId: string; status: "loading" }
      | { repositoryId: string; status: "error"; error: string }
      | { repositoryId: string; status: "ready"; path: string; text: string | null }
    ) | null;
  };
}
/** The list tabs. Every automation has at least one trigger, so it belongs to at least one of them. */
export type AutomationFilter = "time" | "event";

export interface AutomationSnapshot {
  github: GitHubConnectionState;
  loaded: boolean;
  loading: boolean;
  error: string;
  signedOut: boolean;
  notice: string;
  items: Automation[];
  nextPageToken: string;
  filter: AutomationFilter;
  draft: AutomationDraft | null;
  saving: boolean;
  draftError: string;
  saveBlocked: string;
  attachments: DraftAttachment[];
  preview: { loading: boolean; times: string[]; error: string };
  selectedId: string;
  showingTemplates: boolean;
  cancellingRunIds: string[];
  resyncingIds: string[];
  runningAutomationIds: string[];
  runs: AutomationRun[];
  runsToken: string;
  historyLoading: boolean;
  historyError: string;
  pending: { id: string; action: string } | null;
  deleting: Automation | null;
}

export function matchesAutomationFilter(
  item: { triggers: readonly { type: AutomationTrigger["type"] }[] },
  filter: AutomationFilter,
): boolean {
  return item.triggers.some(({ type }) => {
    const isTime = type === "cron" || type === "interval" || type === "once";
    return isTime === (filter === "time");
  });
}
