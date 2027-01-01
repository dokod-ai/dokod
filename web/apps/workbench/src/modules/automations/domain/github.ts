import type {
  AutomationGitHubEvent,
  AutomationGitHubFilters,
  AutomationGitHubTrigger,
  GitHubConnection,
  GitHubEventRepository,
} from "@dokod/sdk";
import { t } from "../../../i18n";

const arrayFields = ["users", "branches", "labels", "reviewStates", "workflows", "outcomes"] as const;
const booleanFields = ["excludeDrafts", "ignoreBaseFailures"] as const;

export function isGitHubArrayField(field: keyof AutomationGitHubFilters): field is (typeof arrayFields)[number] {
  return arrayFields.some((key) => key === field);
}
export function isGitHubBooleanField(field: keyof AutomationGitHubFilters): field is (typeof booleanFields)[number] {
  return booleanFields.some((key) => key === field);
}

export function githubEventName(event: AutomationGitHubEvent): string {
  return t(`automations.github.events.${event}`);
}
export function githubFilterLabel(field: keyof AutomationGitHubFilters): string {
  return t(`automations.github.filters.${field}`);
}
export function githubFilterPlaceholder(field: keyof AutomationGitHubFilters): string {
  return t(`automations.github.placeholders.${field}`);
}

export function formatGitHubFilterValue(
  value: string | readonly string[] | boolean | undefined,
): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) {
    return value
      .map((entry) => entry.trim())
      .filter(Boolean)
      .join(", ");
  }
  return "";
}

export function formatGitHubFilterEditorValue(
  value: string | readonly string[] | boolean | undefined,
): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) {
    return value
      .map((entry) => entry.trim())
      .filter(Boolean)
      .join(", ");
  }
  return "";
}

export type GitHubStatusPillTone = "neutral" | "green" | "amber" | "red";
export type GitHubStatusPillKind =
  | "loading"
  | "unavailable"
  | "reauth_required"
  | "not_connected"
  | "attention"
  | "none_enabled"
  | "connected";

export type GitHubInlineBannerKind =
  | "unavailable"
  | "env_disabled"
  | "reauth_required"
  | "not_connected"
  | "no_active_repos"
  | "account_error";

export interface GitHubConnectionsSummary {
  readonly activeCount: number;
  readonly revokedCount: number;
  readonly unhealthyCount: number;
  readonly hasMissingSelectedRepository: boolean;
  readonly statusPill: {
    readonly tone: GitHubStatusPillTone;
    readonly kind: GitHubStatusPillKind;
    readonly activeCount: number;
  };
  readonly inlineBanner: {
    readonly tone: "danger" | "warn";
    readonly kind: GitHubInlineBannerKind;
  } | null;
}

export type GitHubTriggerRepositoryIssue = "disconnected" | "inactive";

export function getGitHubTriggerRepositoryIssue(
  repositoryConnectionId: string,
  repositories: readonly Pick<GitHubEventRepository, "id" | "status">[],
): GitHubTriggerRepositoryIssue | null {
  if (!repositoryConnectionId) return null;
  const repository = repositories.find(
    (repo) => repo.id === repositoryConnectionId,
  );
  if (repository?.status === "active") return null;
  return repository && repository.status !== "revoked"
    ? "inactive"
    : "disconnected";
}

export function deriveGitHubConnectionsSummary(
  github: {
    readonly loading: boolean;
    readonly available: boolean;
    readonly error: string;
    readonly repositories: readonly Pick<GitHubEventRepository, "id" | "status">[];
    readonly userAccess: {
      readonly checking: boolean;
      readonly error: string;
      readonly connection: Pick<GitHubConnection, "status" | "enabled"> | null;
    };
  },
  triggers: readonly Pick<AutomationGitHubTrigger, "repositoryConnectionId">[],
): GitHubConnectionsSummary {
  const activeIds = new Set<string>();
  let revokedCount = 0;
  let unhealthyCount = 0;
  for (const repo of github.repositories) {
    if (repo.status === "active") activeIds.add(repo.id);
    else if (repo.status === "revoked") revokedCount += 1;
    else unhealthyCount += 1;
  }
  const activeCount = activeIds.size;
  const hasMissingSelectedRepository = triggers.some(
    (entry) =>
      Boolean(entry.repositoryConnectionId) &&
      !activeIds.has(entry.repositoryConnectionId),
  );
  const connection = github.userAccess.connection;
  const envDisabled = Boolean(connection && !connection.enabled);

  let statusPill: GitHubConnectionsSummary["statusPill"];
  if (github.loading) {
    statusPill = { tone: "neutral", kind: "loading", activeCount };
  } else if (!github.available || envDisabled) {
    statusPill = { tone: "red", kind: "unavailable", activeCount };
  } else if (connection?.status === "reauth_required") {
    statusPill = { tone: "amber", kind: "reauth_required", activeCount };
  } else if (
    github.error ||
    hasMissingSelectedRepository ||
    unhealthyCount > 0
  ) {
    statusPill = { tone: "amber", kind: "attention", activeCount };
  } else if (activeCount === 0 && connection?.status === "disconnected") {
    statusPill = { tone: "amber", kind: "not_connected", activeCount };
  } else if (activeCount === 0) {
    statusPill = { tone: "amber", kind: "none_enabled", activeCount };
  } else {
    statusPill = { tone: "green", kind: "connected", activeCount };
  }

  let inlineBanner: GitHubConnectionsSummary["inlineBanner"] = null;
  if (!github.loading) {
    if (!github.available) {
      inlineBanner = { tone: "danger", kind: "unavailable" };
    } else if (envDisabled) {
      inlineBanner = { tone: "warn", kind: "env_disabled" };
    } else if (connection?.status === "reauth_required") {
      inlineBanner = { tone: "danger", kind: "reauth_required" };
    } else if (connection?.status === "disconnected") {
      inlineBanner = { tone: "warn", kind: "not_connected" };
    } else if (activeCount === 0 && !github.userAccess.checking) {
      if (github.userAccess.error && !connection) {
        inlineBanner = { tone: "danger", kind: "account_error" };
      } else {
        inlineBanner = { tone: "warn", kind: "no_active_repos" };
      }
    }
  }

  return {
    activeCount,
    revokedCount,
    unhealthyCount,
    hasMissingSelectedRepository,
    statusPill,
    inlineBanner,
  };
}

export function writableGitHubTrigger(trigger: AutomationGitHubTrigger): AutomationGitHubTrigger {
  const { repository: _, ...out } = trigger;
  for (const field of arrayFields) {
    const values = out[field]?.map((value) => value.trim()).filter(Boolean);
    if (values?.length) out[field] = values;
    else delete out[field];
  }
  for (const field of booleanFields) {
    if (!out[field]) delete out[field];
  }
  if (!out.contains) delete out.contains;
  if (!out.regex) delete out.regex;
  return out;
}
