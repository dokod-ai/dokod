import type { Item } from "@dokod/sdk";
import { t, type DokodTranslateFn } from "../../i18n";

export type ChatAvatarActivity =
  | "idle"
  | "thinking"
  | "searching"
  | "browsing"
  | "executing"
  | "editing"
  | "orchestrating"
  | "creating"
  | "planning"
  | "waiting"
  | "responding"
  | "working"
  | "done"
  | "attention";

export type WorkLogActionBucket =
  | "command"
  | "edit"
  | "subagent"
  | "read"
  | "code-search"
  | "web-search"
  | "web-fetch"
  | "browser"
  | "other";

export const BUILTIN_DOKOD_DOMAINS = [
  "account_skill",
  "agent",
  "assistant",
  "automation",
  "browser",
  "connector",
  "drive",
  "inbox",
  "thread",
  "workspace",
] as const;

export type BuiltinDokodDomain = (typeof BUILTIN_DOKOD_DOMAINS)[number];

const BUILTIN_DOKOD_DOMAIN_SET: ReadonlySet<string> = new Set(BUILTIN_DOKOD_DOMAINS);

const KNOWN_CONNECTOR_LABELS: Readonly<Record<string, string>> = {
  gmail: "Gmail",
  google: "Google",
  googlecalendar: "Google Calendar",
  googledrive: "Google Drive",
  googledocs: "Google Docs",
  googlesheets: "Google Sheets",
  googleslides: "Google Slides",
  googlesuper: "Google",
  github: "GitHub",
  gitlab: "GitLab",
  slack: "Slack",
  notion: "Notion",
  linear: "Linear",
  jira: "Jira",
  outlook: "Outlook",
  microsoftteams: "Microsoft Teams",
  onedrive: "OneDrive",
  figma: "Figma",
  vercel: "Vercel",
  lark: "Lark",
  discord: "Discord",
  telegram: "Telegram",
  dropbox: "Dropbox",
  airtable: "Airtable",
  asana: "Asana",
  trello: "Trello",
  clickup: "ClickUp",
  hubspot: "HubSpot",
  salesforce: "Salesforce",
  stripe: "Stripe",
  sentry: "Sentry",
  datadog: "Datadog",
  confluence: "Confluence",
  shopify: "Shopify",
  zendesk: "Zendesk",
  calendly: "Calendly",
  twitter: "X",
  x: "X",
  linkedin: "LinkedIn",
  youtube: "YouTube",
  spotify: "Spotify",
  reddit: "Reddit",
  hackernews: "Hacker News",
  supabase: "Supabase",
  cloudflare: "Cloudflare",
  posthog: "PostHog",
  atlassian: "Atlassian",
  canva: "Canva",
  intercom: "Intercom",
  monday: "Monday",
  paypal: "PayPal",
};

type ProgressKey =
  | "common.chat.tool.assistantProgress.recalling"
  | "common.chat.tool.assistantProgress.recallingFor"
  | "common.chat.tool.assistantProgress.viewingTask"
  | "common.chat.tool.progress.runningCommand"
  | "common.chat.tool.progress.delegatingTask"
  | "common.chat.tool.progress.delegatingTaskNamed"
  | "common.chat.tool.progress.readingFileNamed"
  | "common.chat.tool.progress.searchingFilesFor"
  | "common.chat.tool.progress.readingHistory"
  | "common.chat.tool.progress.preparingReply"
  | "common.chat.tool.progress.sendingMessage"
  | "common.chat.tool.progress.skippingReply"
  | "common.chat.tool.progress.usingBrowser"
  | "common.chat.tool.progress.waitingApproval"
  | "common.chat.tool.progress.runningTool"
  | "common.chat.tool.progress.searchingTools"
  | "common.chat.tool.progress.searchingToolsFor"
  | "common.chat.tool.progress.listingThreads"
  | "common.chat.tool.progress.searchingHistory"
  | "common.chat.tool.progress.organizingThread"
  | "common.chat.tool.progress.relayingTasks"
  | "common.chat.tool.progress.checkingQueue"
  | "common.chat.tool.progress.updatingQueue"
  | "common.chat.tool.progress.switchingDirectory"
  | "common.chat.tool.progress.switchingWorkspace"
  | "common.chat.tool.progress.settingDelay"
  | "common.chat.tool.progress.updatingPullRequestLinks"
  | "common.chat.tool.progress.stoppingTask"
  | "common.chat.tool.progress.browsingDrive"
  | "common.chat.tool.progress.readingDriveFile"
  | "common.chat.tool.progress.savingToDrive"
  | "common.chat.tool.progress.savingDriveFileNamed"
  | "common.chat.tool.progress.organizingDrive"
  | "common.chat.tool.progress.checkingWorkspaces"
  | "common.chat.tool.progress.requestingEnvVars"
  | "common.chat.tool.progress.requestingSignIn"
  | "common.chat.tool.progress.publishingPreview"
  | "common.chat.tool.progress.unpublishingPreview"
  | "common.chat.tool.progress.configuringProxy"
  | "common.chat.tool.progress.previewingHtml"
  | "common.chat.tool.progress.previewingHtmlNamed"
  | "common.chat.tool.progress.openingSite"
  | "common.chat.tool.progress.capturingPage"
  | "common.chat.tool.progress.inspectingPage"
  | "common.chat.tool.progress.checkingAutomations"
  | "common.chat.tool.progress.updatingAutomation"
  | "common.chat.tool.progress.deletingAutomation"
  | "common.chat.tool.progress.runningAutomation"
  | "common.chat.tool.progress.checkingInbox"
  | "common.chat.tool.progress.updatingInbox"
  | "common.chat.tool.progress.checkingSkills"
  | "common.chat.tool.progress.updatingSkill"
  | "common.chat.tool.progress.checkingAgents"
  | "common.chat.tool.progress.checkingConnectors"
  | "common.chat.tool.progress.searchingConnectors"
  | "common.chat.tool.progress.requestingConnector";

type ActionKey =
  | "common.chat.tool.commandExecution"
  | "common.chat.tool.actions.searchTools"
  | "common.chat.tool.actions.delegateTask"
  | "common.chat.tool.actions.sendTaskMessage"
  | "common.chat.tool.actions.relayTasks"
  | "common.chat.tool.actions.readHistory"
  | "common.chat.tool.actions.searchHistory"
  | "common.chat.tool.actions.listThreads"
  | "common.chat.tool.actions.organizeThread"
  | "common.chat.tool.actions.readQueue"
  | "common.chat.tool.actions.updateQueue"
  | "common.chat.tool.actions.awaitInput"
  | "common.chat.tool.actions.updatePullRequestLinks"
  | "common.chat.tool.actions.switchDirectory"
  | "common.chat.tool.actions.switchWorkspace"
  | "common.chat.tool.actions.setDelay"
  | "common.chat.tool.actions.stopTask"
  | "common.chat.tool.actions.prepareReply"
  | "common.chat.tool.actions.sendMessage"
  | "common.chat.tool.actions.skipReply"
  | "common.chat.tool.actions.browseDrive"
  | "common.chat.tool.actions.readDriveFile"
  | "common.chat.tool.actions.saveToDrive"
  | "common.chat.tool.actions.organizeDrive"
  | "common.chat.tool.actions.listWorkspaces"
  | "common.chat.tool.actions.requestEnvVars"
  | "common.chat.tool.actions.requestSignIn"
  | "common.chat.tool.actions.publishPreview"
  | "common.chat.tool.actions.unpublishPreview"
  | "common.chat.tool.actions.configureProxy"
  | "common.chat.tool.actions.previewHtml"
  | "common.chat.tool.actions.openPage"
  | "common.chat.tool.actions.capturePage"
  | "common.chat.tool.actions.inspectPage"
  | "common.chat.tool.actions.useBrowser"
  | "common.chat.tool.actions.readAutomations"
  | "common.chat.tool.actions.writeAutomation"
  | "common.chat.tool.actions.deleteAutomation"
  | "common.chat.tool.actions.runAutomation"
  | "common.chat.tool.actions.readInbox"
  | "common.chat.tool.actions.writeInbox"
  | "common.chat.tool.actions.readSkills"
  | "common.chat.tool.actions.writeSkill"
  | "common.chat.tool.actions.listAgents"
  | "common.chat.tool.actions.listConnectors"
  | "common.chat.tool.actions.searchConnectors"
  | "common.chat.tool.actions.connectService";

interface TargetBinding {
  readonly key: ProgressKey;
  readonly param: "file" | "name" | "query" | "site";
}

export interface DokodBuiltinToolSpec {
  readonly domain: BuiltinDokodDomain;
  readonly progressKey: ProgressKey;
  readonly namedProgress?: TargetBinding;
  readonly actionKey: ActionKey;
  readonly avatarActivity: ChatAvatarActivity;
  readonly workLogBucket: WorkLogActionBucket;
  readonly target?: (args: Record<string, unknown> | undefined) => string | undefined;
  /** The target the tool's JSON result names, for a call whose arguments cannot. */
  readonly resultTarget?: (result: Record<string, unknown> | undefined) => string | undefined;
  /** The spec for a call whose arguments make it another action than this one. */
  readonly variant?: (args: Record<string, unknown> | undefined) => DokodBuiltinToolSpec | undefined;
  /** The spec while the personal assistant itself makes the call, in its own voice. */
  readonly assistantVariant?: (args: Record<string, unknown> | undefined) => DokodBuiltinToolSpec;
}

const ASSISTANT_PROGRESS_KEYS: Readonly<Record<string, string>> = {
  "common.chat.tool.progress.synthesizing": "common.chat.tool.assistantProgress.synthesizing",
  "common.chat.tool.progress.preparingReply": "common.chat.tool.assistantProgress.preparingReply",
  "common.chat.tool.progress.delegatingTask": "common.chat.tool.assistantProgress.delegatingTask",
  "common.chat.tool.progress.delegatingTaskNamed": "common.chat.tool.assistantProgress.delegatingTaskNamed",
  "common.chat.tool.progress.waitingApproval": "common.chat.tool.assistantProgress.waitingApproval",
};

/** Words live statuses in the personal assistant's voice where it has its own copy. */
export function assistantProgressTranslate(translate: DokodTranslateFn): DokodTranslateFn {
  return (key, params) => translate(ASSISTANT_PROGRESS_KEYS[key] ?? key, params);
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function stringField(
  input: Record<string, unknown> | undefined,
  key: string,
): string | undefined {
  const value = input?.[key];
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function stringArrayField(
  input: Record<string, unknown> | undefined,
  key: string,
): readonly string[] | undefined {
  const value = input?.[key];
  if (!Array.isArray(value)) return undefined;
  const items = value
    .filter((entry): entry is string => typeof entry === "string" && entry.trim().length > 0)
    .map((entry) => entry.trim());
  return items.length > 0 ? items : undefined;
}

function compactText(value: string | undefined, maxChars: number): string | undefined {
  const normalized = value?.replace(/\s+/gu, " ").trim();
  if (!normalized) return undefined;
  const chars = Array.from(normalized);
  return chars.length <= maxChars
    ? normalized
    : `${chars.slice(0, maxChars - 1).join("").trimEnd()}…`;
}

function baseName(path: string | undefined): string | undefined {
  const trimmed = path?.trim();
  if (!trimmed) return undefined;
  const leaf = trimmed.replace(/[\\/]+$/u, "").split(/[\\/]/u).pop();
  return compactText(leaf, 36);
}

function siteHost(url: string | undefined): string | undefined {
  if (!url) return undefined;
  try {
    return new URL(url).hostname.replace(/^www\./iu, "") || undefined;
  } catch {
    return undefined;
  }
}

export function humanizeIdentifier(value: string | null | undefined): string {
  const trimmed = value?.trim() ?? "";
  if (!trimmed) return "";
  return trimmed
    .replace(/([a-z0-9])([A-Z])/gu, "$1 $2")
    .replace(/[_-]+/gu, " ")
    .replace(/\s+/gu, " ")
    .trim()
    .replace(/\b[a-z]/gu, (char) => char.toUpperCase());
}

export function knownConnectorLabel(key: string): string | undefined {
  if (key === "feishu") return t("common.channels.feishu");
  if (key === "tencentdocs" || key === "docsqqcom") {
    return t("common.connectors.tencentDocs");
  }
  return KNOWN_CONNECTOR_LABELS[key];
}

export function isOwnMcpServer(server: string): boolean {
  const normalized = server.trim().toLowerCase();
  return /^dokod(?:_(?:[0-9a-f]{16}|[0-9a-f]{64}))?$/.test(normalized);
}

export function isBuiltinDokodDomain(domain: string): domain is BuiltinDokodDomain {
  return BUILTIN_DOKOD_DOMAIN_SET.has(domain);
}

export function resolveConnectorDisplayName(
  connectorKey: string | undefined,
  hint: string | undefined,
): string | null {
  const strippedKey = (connectorKey ?? "")
    .trim()
    .replace(/^(?:connector|mcp):/iu, "");
  const normalizedKey = strippedKey.toLowerCase().replace(/[^a-z0-9]+/gu, "");
  const normalizedHint = (hint ?? "").trim().toUpperCase();

  if (normalizedKey === "google" || normalizedKey === "googlesuper") {
    if (/(?:EMAIL|MAIL|GMAIL|THREAD|DRAFT|INBOX|LABEL)/.test(normalizedHint)) {
      return "Gmail";
    }
    if (/(?:EVENT|CALENDAR|FREE_SLOTS|SCHEDULE)/.test(normalizedHint)) {
      return "Google Calendar";
    }
    if (/(?:SPREADSHEET|SHEET)/.test(normalizedHint)) {
      return "Google Sheets";
    }
    if (/(?:DOCUMENT|DOCS?\b)/.test(normalizedHint)) {
      return "Google Docs";
    }
    if (/(?:SLIDE|PRESENTATION)/.test(normalizedHint)) {
      return "Google Slides";
    }
    if (/(?:DRIVE|FILE|FOLDER)/.test(normalizedHint)) {
      return "Google Drive";
    }
    return "Google";
  }

  const known = normalizedKey ? knownConnectorLabel(normalizedKey) : undefined;
  if (known) {
    return known;
  }
  if (strippedKey) {
    return humanizeIdentifier(strippedKey);
  }
  return null;
}

function formatConnectorActionLabel(
  tool: string | undefined,
  connectorKey: string | undefined,
): string | undefined {
  const trimmed = tool?.trim();
  if (!trimmed) return undefined;
  const normalizedKey = (connectorKey ?? "")
    .trim()
    .replace(/^(?:connector|mcp):/iu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, "");
  let candidate = trimmed;
  if (normalizedKey) {
    const parts = trimmed.split("_");
    if (parts.length > 1) {
      const head = parts[0]!.toLowerCase().replace(/[^a-z0-9]+/gu, "");
      if (head === normalizedKey) {
        candidate = parts.slice(1).join("_");
      }
    }
  }
  const words = candidate
    .replace(/([a-z0-9])([A-Z])/gu, "$1 $2")
    .replace(/[_-]+/gu, " ")
    .replace(/\s+/gu, " ")
    .trim()
    .toLowerCase();
  return words ? `${words[0]!.toUpperCase()}${words.slice(1)}` : undefined;
}

/** `owner/repo#123` for a GitHub pull request URL. */
function pullRequestTarget(url: string | undefined): string | undefined {
  const match = url?.match(/github\.com\/([^/\s]+\/[^/\s]+)\/pull\/(\d+)/iu);
  return match ? `${match[1]}#${match[2]}` : undefined;
}

const BROWSER_INSPECT_SPEC: DokodBuiltinToolSpec = {
  domain: "browser",
  progressKey: "common.chat.tool.progress.inspectingPage",
  actionKey: "common.chat.tool.actions.inspectPage",
  avatarActivity: "browsing",
  workLogBucket: "browser",
};

const BROWSER_INTERACT_SPEC: DokodBuiltinToolSpec = {
  domain: "browser",
  progressKey: "common.chat.tool.progress.usingBrowser",
  actionKey: "common.chat.tool.actions.useBrowser",
  avatarActivity: "browsing",
  workLogBucket: "browser",
};

const BROWSER_OPEN_SPEC: DokodBuiltinToolSpec = {
  domain: "browser",
  progressKey: "common.chat.tool.progress.usingBrowser",
  namedProgress: { key: "common.chat.tool.progress.openingSite", param: "site" },
  actionKey: "common.chat.tool.actions.openPage",
  avatarActivity: "browsing",
  workLogBucket: "browser",
  target: (args) => siteHost(stringField(args, "url")),
};

const THREAD_WORKSPACE_MOVE_SPEC: DokodBuiltinToolSpec = {
  domain: "thread",
  progressKey: "common.chat.tool.progress.switchingWorkspace",
  actionKey: "common.chat.tool.actions.switchWorkspace",
  avatarActivity: "executing",
  workLogBucket: "other",
  resultTarget: (result) => compactText(stringField(asRecord(result?.target), "name"), 48),
};

const THREAD_READ_SPEC: DokodBuiltinToolSpec = {
  domain: "thread",
  progressKey: "common.chat.tool.progress.readingHistory",
  actionKey: "common.chat.tool.actions.readHistory",
  avatarActivity: "searching",
  workLogBucket: "other",
};

const THREAD_READ_RECALL_SPEC: DokodBuiltinToolSpec = {
  ...THREAD_READ_SPEC,
  progressKey: "common.chat.tool.assistantProgress.recalling",
};

const THREAD_READ_TASK_SPEC: DokodBuiltinToolSpec = {
  ...THREAD_READ_SPEC,
  progressKey: "common.chat.tool.assistantProgress.viewingTask",
};

const THREAD_READ_PENDING_SPEC: DokodBuiltinToolSpec = {
  ...THREAD_READ_SPEC,
  progressKey: "common.chat.tool.progress.runningTool",
};

const THREAD_SEARCH_SPEC: DokodBuiltinToolSpec = {
  domain: "thread",
  progressKey: "common.chat.tool.progress.searchingHistory",
  namedProgress: { key: "common.chat.tool.progress.searchingFilesFor", param: "query" },
  actionKey: "common.chat.tool.actions.searchHistory",
  avatarActivity: "searching",
  workLogBucket: "other",
  target: (args) => compactText(stringField(args, "query"), 32),
};

const THREAD_SEARCH_RECALL_SPEC: DokodBuiltinToolSpec = {
  ...THREAD_SEARCH_SPEC,
  progressKey: "common.chat.tool.assistantProgress.recalling",
  namedProgress: { key: "common.chat.tool.assistantProgress.recallingFor", param: "query" },
};

/** Tools that no longer exist, for the conversations that called them. */
const RETIRED_TOOL_SPECS: Readonly<Record<string, DokodBuiltinToolSpec>> = {
  browser_page_screenshot: {
    domain: "browser",
    progressKey: "common.chat.tool.progress.capturingPage",
    actionKey: "common.chat.tool.actions.capturePage",
    avatarActivity: "browsing",
    workLogBucket: "browser",
  },
};

const CHECK_CONNECTIONS_SPEC: DokodBuiltinToolSpec = {
  domain: "connector",
  progressKey: "common.chat.tool.progress.checkingConnectors",
  actionKey: "common.chat.tool.actions.listConnectors",
  avatarActivity: "searching",
  workLogBucket: "other",
};

const REQUEST_CONNECTION_SPEC: DokodBuiltinToolSpec = {
  domain: "connector",
  progressKey: "common.chat.tool.progress.requestingConnector",
  actionKey: "common.chat.tool.actions.connectService",
  avatarActivity: "waiting",
  workLogBucket: "other",
};

export const DOKOD_BUILTIN_TOOL_REGISTRY: Readonly<Record<string, DokodBuiltinToolSpec>> = {
  // thread & assistant direct tools
  thread_create: {
    domain: "thread",
    progressKey: "common.chat.tool.progress.delegatingTask",
    namedProgress: { key: "common.chat.tool.progress.delegatingTaskNamed", param: "name" },
    actionKey: "common.chat.tool.actions.delegateTask",
    avatarActivity: "orchestrating",
    workLogBucket: "subagent",
    target: (args) => compactText(stringField(args, "title"), 32),
  },
  thread_send: {
    domain: "thread",
    progressKey: "common.chat.tool.progress.delegatingTask",
    actionKey: "common.chat.tool.actions.sendTaskMessage",
    avatarActivity: "orchestrating",
    workLogBucket: "subagent",
  },
  usage_limit_relay: {
    domain: "thread",
    progressKey: "common.chat.tool.progress.relayingTasks",
    actionKey: "common.chat.tool.actions.relayTasks",
    avatarActivity: "orchestrating",
    workLogBucket: "subagent",
  },
  subtask_create: {
    domain: "thread",
    progressKey: "common.chat.tool.progress.delegatingTask",
    namedProgress: { key: "common.chat.tool.progress.delegatingTaskNamed", param: "name" },
    actionKey: "common.chat.tool.actions.delegateTask",
    avatarActivity: "orchestrating",
    workLogBucket: "subagent",
    target: (args) => compactText(stringField(args, "title"), 32),
  },
  subtask_send: {
    domain: "thread",
    progressKey: "common.chat.tool.progress.delegatingTask",
    actionKey: "common.chat.tool.actions.sendTaskMessage",
    avatarActivity: "orchestrating",
    workLogBucket: "subagent",
  },
  subtask_interrupt: {
    domain: "thread",
    progressKey: "common.chat.tool.progress.stoppingTask",
    actionKey: "common.chat.tool.actions.stopTask",
    avatarActivity: "orchestrating",
    workLogBucket: "other",
  },
  thread_read: {
    ...THREAD_READ_SPEC,
    // Claude Code reports a call with `{}` before its arguments arrive, so an
    // empty input does not yet say which conversation is read.
    assistantVariant: (args) => {
      if (stringField(args, "thread_id")) return THREAD_READ_TASK_SPEC;
      return args && Object.keys(args).length === 0 ? THREAD_READ_PENDING_SPEC : THREAD_READ_RECALL_SPEC;
    },
  },
  thread_search: {
    ...THREAD_SEARCH_SPEC,
    assistantVariant: () => THREAD_SEARCH_RECALL_SPEC,
  },
  threads_list: {
    domain: "thread",
    progressKey: "common.chat.tool.progress.listingThreads",
    actionKey: "common.chat.tool.actions.listThreads",
    avatarActivity: "searching",
    workLogBucket: "other",
  },
  router_conversations_list: {
    domain: "thread",
    progressKey: "common.chat.tool.progress.listingThreads",
    actionKey: "common.chat.tool.actions.listThreads",
    avatarActivity: "searching",
    workLogBucket: "other",
  },
  thread_organize: {
    domain: "thread",
    progressKey: "common.chat.tool.progress.organizingThread",
    actionKey: "common.chat.tool.actions.organizeThread",
    avatarActivity: "editing",
    workLogBucket: "other",
    target: (args) => compactText(stringField(args, "title"), 32),
  },
  thread_queue_read: {
    domain: "thread",
    progressKey: "common.chat.tool.progress.checkingQueue",
    actionKey: "common.chat.tool.actions.readQueue",
    avatarActivity: "searching",
    workLogBucket: "other",
  },
  thread_queue_write: {
    domain: "thread",
    progressKey: "common.chat.tool.progress.updatingQueue",
    actionKey: "common.chat.tool.actions.updateQueue",
    avatarActivity: "planning",
    workLogBucket: "other",
  },
  thread_await_input: {
    domain: "thread",
    progressKey: "common.chat.tool.progress.waitingApproval",
    actionKey: "common.chat.tool.actions.awaitInput",
    avatarActivity: "waiting",
    workLogBucket: "other",
  },
  thread_cwd_handoff: {
    domain: "thread",
    progressKey: "common.chat.tool.progress.switchingDirectory",
    actionKey: "common.chat.tool.actions.switchDirectory",
    avatarActivity: "executing",
    workLogBucket: "other",
    variant: (args) => (stringField(args, "computer_id") ? THREAD_WORKSPACE_MOVE_SPEC : undefined),
  },
  task_pull_request_write: {
    domain: "thread",
    progressKey: "common.chat.tool.progress.updatingPullRequestLinks",
    actionKey: "common.chat.tool.actions.updatePullRequestLinks",
    avatarActivity: "editing",
    workLogBucket: "other",
    target: (args) => pullRequestTarget(stringField(args, "url")),
  },
  background_wait: {
    domain: "thread",
    progressKey: "common.chat.tool.progress.waitingApproval",
    actionKey: "common.chat.tool.actions.awaitInput",
    avatarActivity: "waiting",
    workLogBucket: "other",
  },
  delay_wait: {
    domain: "thread",
    progressKey: "common.chat.tool.progress.settingDelay",
    actionKey: "common.chat.tool.actions.setDelay",
    avatarActivity: "waiting",
    workLogBucket: "other",
  },
  run_interrupt: {
    domain: "thread",
    progressKey: "common.chat.tool.progress.stoppingTask",
    actionKey: "common.chat.tool.actions.stopTask",
    avatarActivity: "orchestrating",
    workLogBucket: "other",
  },
  assistant_reply: {
    domain: "thread",
    progressKey: "common.chat.tool.progress.preparingReply",
    actionKey: "common.chat.tool.actions.prepareReply",
    avatarActivity: "responding",
    workLogBucket: "other",
  },
  assistant_message_send: {
    domain: "assistant",
    progressKey: "common.chat.tool.progress.sendingMessage",
    actionKey: "common.chat.tool.actions.sendMessage",
    avatarActivity: "responding",
    workLogBucket: "other",
  },
  assistant_ask: {
    domain: "assistant",
    progressKey: "common.chat.tool.progress.waitingApproval",
    actionKey: "common.chat.tool.actions.awaitInput",
    avatarActivity: "waiting",
    workLogBucket: "other",
  },
  assistant_ask_resolve: {
    domain: "assistant",
    progressKey: "common.chat.tool.progress.preparingReply",
    actionKey: "common.chat.tool.actions.prepareReply",
    avatarActivity: "responding",
    workLogBucket: "other",
  },
  assistant_reply_skip: {
    domain: "thread",
    progressKey: "common.chat.tool.progress.skippingReply",
    actionKey: "common.chat.tool.actions.skipReply",
    avatarActivity: "working",
    workLogBucket: "other",
  },
  attachment_command: {
    domain: "thread",
    progressKey: "common.chat.tool.progress.runningCommand",
    actionKey: "common.chat.tool.commandExecution",
    avatarActivity: "executing",
    workLogBucket: "command",
  },

  // drive
  drive_list: {
    domain: "drive",
    progressKey: "common.chat.tool.progress.browsingDrive",
    actionKey: "common.chat.tool.actions.browseDrive",
    avatarActivity: "searching",
    workLogBucket: "other",
    target: (args) => compactText(stringField(args, "query"), 32),
  },
  drive_read: {
    domain: "drive",
    progressKey: "common.chat.tool.progress.readingDriveFile",
    namedProgress: { key: "common.chat.tool.progress.readingFileNamed", param: "file" },
    actionKey: "common.chat.tool.actions.readDriveFile",
    avatarActivity: "searching",
    workLogBucket: "read",
    target: (args) => baseName(stringField(args, "path")),
  },
  drive_write: {
    domain: "drive",
    progressKey: "common.chat.tool.progress.savingToDrive",
    namedProgress: { key: "common.chat.tool.progress.savingDriveFileNamed", param: "file" },
    actionKey: "common.chat.tool.actions.saveToDrive",
    avatarActivity: "editing",
    workLogBucket: "edit",
    target: (args) => baseName(stringField(args, "name")),
  },
  drive_organize: {
    domain: "drive",
    progressKey: "common.chat.tool.progress.organizingDrive",
    actionKey: "common.chat.tool.actions.organizeDrive",
    avatarActivity: "editing",
    workLogBucket: "other",
    target: (args) => compactText(stringField(args, "name"), 32),
  },

  // workspace
  workspace_list: {
    domain: "workspace",
    progressKey: "common.chat.tool.progress.checkingWorkspaces",
    actionKey: "common.chat.tool.actions.listWorkspaces",
    avatarActivity: "searching",
    workLogBucket: "other",
    target: (args) => compactText(stringField(args, "query"), 32),
  },

  environment_variables_request: {
    domain: "workspace",
    progressKey: "common.chat.tool.progress.requestingEnvVars",
    actionKey: "common.chat.tool.actions.requestEnvVars",
    avatarActivity: "waiting",
    workLogBucket: "other",
  },
  workspace_preview_publish: {
    domain: "workspace",
    progressKey: "common.chat.tool.progress.publishingPreview",
    actionKey: "common.chat.tool.actions.publishPreview",
    avatarActivity: "executing",
    workLogBucket: "other",
  },
  workspace_preview_unpublish: {
    domain: "workspace",
    progressKey: "common.chat.tool.progress.unpublishingPreview",
    actionKey: "common.chat.tool.actions.unpublishPreview",
    avatarActivity: "executing",
    workLogBucket: "other",
  },
  workspace_proxy: {
    domain: "workspace",
    progressKey: "common.chat.tool.progress.configuringProxy",
    actionKey: "common.chat.tool.actions.configureProxy",
    avatarActivity: "executing",
    workLogBucket: "other",
  },
  workspace_html_preview: {
    domain: "workspace",
    progressKey: "common.chat.tool.progress.previewingHtml",
    namedProgress: { key: "common.chat.tool.progress.previewingHtmlNamed", param: "file" },
    actionKey: "common.chat.tool.actions.previewHtml",
    avatarActivity: "searching",
    workLogBucket: "read",
    target: (args) => baseName(stringField(args, "path")),
  },

  // browser
  browser_tab_new: BROWSER_OPEN_SPEC,
  browser_script_run: BROWSER_INTERACT_SPEC,
  browser_tab_claim: BROWSER_INTERACT_SPEC,
  browser_tab_handoff: BROWSER_INTERACT_SPEC,
  browser_sign_in_request: {
    domain: "browser",
    progressKey: "common.chat.tool.progress.requestingSignIn",
    actionKey: "common.chat.tool.actions.requestSignIn",
    avatarActivity: "waiting",
    workLogBucket: "other",
  },
  browser_tab_list: BROWSER_INSPECT_SPEC,
  browser_tab_close: BROWSER_INTERACT_SPEC,
  browser_tab_release: BROWSER_INTERACT_SPEC,
  browser_page_record: BROWSER_INTERACT_SPEC,
  browser_proxy_list: BROWSER_INSPECT_SPEC,
  browser_proxy_write: BROWSER_INTERACT_SPEC,

  // automation
  automation_read: {
    domain: "automation",
    progressKey: "common.chat.tool.progress.checkingAutomations",
    actionKey: "common.chat.tool.actions.readAutomations",
    avatarActivity: "searching",
    workLogBucket: "other",
  },
  automation_write: {
    domain: "automation",
    progressKey: "common.chat.tool.progress.updatingAutomation",
    actionKey: "common.chat.tool.actions.writeAutomation",
    avatarActivity: "editing",
    workLogBucket: "other",
    target: (args) => compactText(stringField(args, "title"), 32),
  },
  automation_delete: {
    domain: "automation",
    progressKey: "common.chat.tool.progress.deletingAutomation",
    actionKey: "common.chat.tool.actions.deleteAutomation",
    avatarActivity: "editing",
    workLogBucket: "other",
  },
  automation_run: {
    domain: "automation",
    progressKey: "common.chat.tool.progress.runningAutomation",
    actionKey: "common.chat.tool.actions.runAutomation",
    avatarActivity: "executing",
    workLogBucket: "other",
  },

  // inbox
  inbox_read: {
    domain: "inbox",
    progressKey: "common.chat.tool.progress.checkingInbox",
    actionKey: "common.chat.tool.actions.readInbox",
    avatarActivity: "searching",
    workLogBucket: "other",
  },
  inbox_asset_read: {
    domain: "inbox",
    progressKey: "common.chat.tool.progress.checkingInbox",
    actionKey: "common.chat.tool.actions.readInbox",
    avatarActivity: "searching",
    workLogBucket: "other",
  },
  inbox_write: {
    domain: "inbox",
    progressKey: "common.chat.tool.progress.updatingInbox",
    actionKey: "common.chat.tool.actions.writeInbox",
    avatarActivity: "editing",
    workLogBucket: "other",
    target: (args) => compactText(stringField(args, "title"), 32),
  },
  inbox_leave_note: {
    domain: "inbox",
    progressKey: "common.chat.tool.progress.updatingInbox",
    actionKey: "common.chat.tool.actions.writeInbox",
    avatarActivity: "editing",
    workLogBucket: "other",
    target: (args) => compactText(stringField(args, "title"), 32),
  },

  // account_skill
  account_skill_list: {
    domain: "account_skill",
    progressKey: "common.chat.tool.progress.checkingSkills",
    actionKey: "common.chat.tool.actions.readSkills",
    avatarActivity: "searching",
    workLogBucket: "other",
  },
  account_skill_write: {
    domain: "account_skill",
    progressKey: "common.chat.tool.progress.updatingSkill",
    actionKey: "common.chat.tool.actions.writeSkill",
    avatarActivity: "editing",
    workLogBucket: "other",
    target: (args) => compactText(stringField(args, "dir"), 32),
  },

  // agent
  agents_list: {
    domain: "agent",
    progressKey: "common.chat.tool.progress.checkingAgents",
    actionKey: "common.chat.tool.actions.listAgents",
    avatarActivity: "searching",
    workLogBucket: "other",
    target: (args) => compactText(stringField(args, "query"), 32),
  },

  // connector
  connector_catalog_search: {
    domain: "connector",
    progressKey: "common.chat.tool.progress.searchingConnectors",
    actionKey: "common.chat.tool.actions.searchConnectors",
    avatarActivity: "searching",
    workLogBucket: "other",
    target: (args) => compactText(stringField(args, "query"), 32),
  },
  service_connect_request: REQUEST_CONNECTION_SPEC,
  feishu_connections: CHECK_CONNECTIONS_SPEC,
  feishu_authorize: REQUEST_CONNECTION_SPEC,
  feishu_authorization: CHECK_CONNECTIONS_SPEC,
};

function builtinToolSpec(name: string): DokodBuiltinToolSpec | undefined {
  return DOKOD_BUILTIN_TOOL_REGISTRY[name] ?? RETIRED_TOOL_SPECS[name];
}

const DOKOD_DOMAIN_FALLBACKS: Readonly<
  Record<BuiltinDokodDomain, Omit<DokodBuiltinToolSpec, "domain" | "namedProgress" | "target">>
> = {
  account_skill: {
    progressKey: "common.chat.tool.progress.checkingSkills",
    actionKey: "common.chat.tool.actions.readSkills",
    avatarActivity: "orchestrating",
    workLogBucket: "other",
  },
  agent: {
    progressKey: "common.chat.tool.progress.checkingAgents",
    actionKey: "common.chat.tool.actions.listAgents",
    avatarActivity: "searching",
    workLogBucket: "other",
  },
  assistant: {
    progressKey: "common.chat.tool.progress.preparingReply",
    actionKey: "common.chat.tool.actions.prepareReply",
    avatarActivity: "responding",
    workLogBucket: "other",
  },
  automation: {
    progressKey: "common.chat.tool.progress.checkingAutomations",
    actionKey: "common.chat.tool.actions.readAutomations",
    avatarActivity: "orchestrating",
    workLogBucket: "other",
  },
  browser: {
    progressKey: "common.chat.tool.progress.usingBrowser",
    actionKey: "common.chat.tool.actions.useBrowser",
    avatarActivity: "browsing",
    workLogBucket: "browser",
  },
  connector: CHECK_CONNECTIONS_SPEC,
  drive: {
    progressKey: "common.chat.tool.progress.browsingDrive",
    actionKey: "common.chat.tool.actions.browseDrive",
    avatarActivity: "searching",
    workLogBucket: "other",
  },
  inbox: {
    progressKey: "common.chat.tool.progress.checkingInbox",
    actionKey: "common.chat.tool.actions.readInbox",
    avatarActivity: "searching",
    workLogBucket: "other",
  },
  thread: {
    progressKey: "common.chat.tool.progress.runningTool",
    actionKey: "common.chat.tool.actions.readHistory",
    avatarActivity: "orchestrating",
    workLogBucket: "other",
  },
  workspace: {
    progressKey: "common.chat.tool.progress.checkingWorkspaces",
    actionKey: "common.chat.tool.actions.listWorkspaces",
    avatarActivity: "executing",
    workLogBucket: "other",
  },
};

export type ResolvedMcpInvocation =
  | {
      readonly kind: "dokod-search";
      readonly domain?: string;
      readonly connectorName?: string;
      readonly query?: string;
      readonly names?: readonly string[];
    }
  | {
      readonly kind: "dokod-connector";
      readonly connectorKey: string;
      readonly connectorName: string;
      readonly tool?: string;
      readonly args?: Record<string, unknown>;
    }
  | {
      readonly kind: "dokod-builtin";
      readonly domain?: BuiltinDokodDomain;
      readonly tool?: string;
      readonly spec?: DokodBuiltinToolSpec;
      readonly args?: Record<string, unknown>;
    }
  | {
      readonly kind: "external-mcp";
      readonly server: string;
      readonly connectorName: string;
      readonly tool: string;
      readonly args?: Record<string, unknown>;
    };

export function resolveMcpInvocation(
  call: NonNullable<Item["mcpToolCall"]>,
): ResolvedMcpInvocation {
  const server = (call.server ?? "").trim();
  const tool = (call.tool ?? "").trim();
  const normalizedTool = tool.toLowerCase();
  const input = asRecord(call.input);

  if (isOwnMcpServer(server)) {
    if (normalizedTool === "tool_search") {
      const rawDomain = stringField(input, "domain");
      const normalizedDomain = rawDomain?.toLowerCase();
      const query = stringField(input, "query");
      const names = stringArrayField(input, "names");
      const connectorName =
        rawDomain && !isBuiltinDokodDomain(normalizedDomain ?? "")
          ? resolveConnectorDisplayName(rawDomain, query ?? names?.[0]) ?? undefined
          : undefined;
      return {
        kind: "dokod-search",
        domain: rawDomain,
        connectorName,
        query,
        names,
      };
    }

    if (normalizedTool === "tool_call") {
      const rawDomain = stringField(input, "domain");
      const normalizedDomain = rawDomain?.toLowerCase();
      const innerTool = stringField(input, "tool");
      const normalizedInnerTool = innerTool?.toLowerCase();
      const innerArgs = asRecord(input?.arguments);

      if (rawDomain && !isBuiltinDokodDomain(normalizedDomain ?? "")) {
        const connectorName =
          resolveConnectorDisplayName(rawDomain, innerTool) ?? humanizeIdentifier(rawDomain);
        return {
          kind: "dokod-connector",
          connectorKey: rawDomain,
          connectorName,
          tool: innerTool,
          args: innerArgs,
        };
      }

      const spec = normalizedInnerTool
        ? builtinToolSpec(normalizedInnerTool)
        : undefined;
      const domain =
        spec?.domain ??
        (normalizedDomain && isBuiltinDokodDomain(normalizedDomain)
          ? normalizedDomain
          : undefined);
      return {
        kind: "dokod-builtin",
        domain,
        tool: innerTool,
        spec,
        args: innerArgs,
      };
    }

    const spec = builtinToolSpec(normalizedTool);
    return {
      kind: "dokod-builtin",
      domain: spec?.domain,
      tool: tool || undefined,
      spec,
      args: input,
    };
  }

  const connectorName =
    resolveConnectorDisplayName(server, tool) ?? humanizeIdentifier(server);
  return {
    kind: "external-mcp",
    server,
    connectorName: connectorName || server,
    tool,
    args: input,
  };
}

const TASK_DELEGATION_TOOL_NAMES: ReadonlySet<string> = new Set([
  "thread_create",
  "thread_send",
  "subtask_create",
  "subtask_send",
]);

function isTaskDelegationToolName(name: string | undefined): boolean {
  const trimmed = name?.trim().toLowerCase();
  if (!trimmed) return false;
  if (TASK_DELEGATION_TOOL_NAMES.has(trimmed)) return true;
  return /(?:^|[._:/-])(?:thread_create|thread_send|subtask_create|subtask_send)$/u.test(trimmed);
}

/**
 * Returns true when an item represents a pure task-delegation action
 * (`thread_create` / `thread_send`, including MCP-prefixed runtime names).
 */
export function isTaskDelegationToolCall(item: Item | null | undefined): boolean {
  if (!item) return false;
  if (item.mcpToolCall) {
    const resolved = resolveMcpInvocation(item.mcpToolCall);
    if (resolved.kind === "dokod-builtin") {
      return isTaskDelegationToolName(resolved.tool);
    }
    if (resolved.kind === "external-mcp" && !resolved.server) {
      return isTaskDelegationToolName(resolved.tool);
    }
    return false;
  }
  if (item.otherTool) {
    return isTaskDelegationToolName(item.otherTool.name);
  }
  return false;
}

const REPLY_SKIP_TOOL_NAMES: ReadonlySet<string> = new Set([
  "assistant_reply_skip",
]);

function isReplySkipToolName(name: string | undefined): boolean {
  const trimmed = name?.trim().toLowerCase();
  if (!trimmed) return false;
  if (REPLY_SKIP_TOOL_NAMES.has(trimmed)) return true;
  return /(?:^|[._:/-])assistant_reply_skip$/u.test(trimmed);
}

/**
 * Returns true when an item represents `assistant_reply_skip`
 * (including `tool_call` gateway and MCP-prefixed runtime names).
 */
export function isReplySkipToolCall(item: Item | null | undefined): boolean {
  if (!item) return false;
  if (item.mcpToolCall) {
    const resolved = resolveMcpInvocation(item.mcpToolCall);
    if (resolved.kind === "dokod-builtin") {
      return isReplySkipToolName(resolved.tool);
    }
    if (resolved.kind === "external-mcp" && !resolved.server) {
      return isReplySkipToolName(resolved.tool);
    }
    return false;
  }
  if (item.otherTool) {
    return isReplySkipToolName(item.otherTool.name);
  }
  return false;
}

export interface McpToolPresentation {
  readonly runningLabel: string;
  readonly title: string;
  readonly summary?: string;
  readonly avatarActivity: ChatAvatarActivity;
  readonly workLogBucket: WorkLogActionBucket;
  readonly connectorName?: string;
  readonly liveWallText: string;
  readonly liveWallMono: boolean;
}

/**
 * What a spec reads from the call's JSON result. Codex and Antigravity keep the
 * structured result in `output`; Claude Code and Antigravity keep it as JSON in
 * `text`. A call still running or one that failed has no such result.
 */
function targetFromResult(
  spec: DokodBuiltinToolSpec,
  call: NonNullable<Item["mcpToolCall"]>,
): string | undefined {
  if (!spec.resultTarget) return undefined;
  return spec.resultTarget(asRecord(call.output)) ?? spec.resultTarget(jsonRecord(call.text));
}

function jsonRecord(text: string | undefined): Record<string, unknown> | undefined {
  if (!text?.trimStart().startsWith("{")) return undefined;
  try {
    return asRecord(JSON.parse(text));
  } catch {
    return undefined;
  }
}

export function presentMcpToolCall(
  call: NonNullable<Item["mcpToolCall"]>,
  translate: DokodTranslateFn = t,
  assistantVoice = false,
): McpToolPresentation {
  const resolved = resolveMcpInvocation(call);

  switch (resolved.kind) {
    case "dokod-search": {
      const target =
        resolved.connectorName ??
        compactText(resolved.query ?? resolved.names?.[0] ?? resolved.domain, 36);
      const runningLabel = resolved.connectorName
        ? translate("common.chat.tool.progress.searchingToolsFor", {
            name: resolved.connectorName,
          })
        : translate("common.chat.tool.progress.searchingTools");
      const title = translate("common.chat.tool.actions.searchTools");
      return {
        runningLabel,
        title,
        summary: target,
        avatarActivity: "searching",
        workLogBucket: "other",
        liveWallText: target ? `${title} - ${target}` : title,
        liveWallMono: false,
      };
    }

    case "dokod-connector": {
      const action = formatConnectorActionLabel(resolved.tool, resolved.connectorKey);
      const runningLabel = translate("common.chat.tool.progress.usingConnector", {
        name: resolved.connectorName,
      });
      return {
        runningLabel,
        title: action ?? resolved.connectorName,
        summary: action ? resolved.connectorName : undefined,
        avatarActivity: "orchestrating",
        workLogBucket: "other",
        connectorName: resolved.connectorName,
        liveWallText: action ? `${resolved.connectorName} - ${action}` : resolved.connectorName,
        liveWallMono: false,
      };
    }

    case "dokod-builtin": {
      const spec =
        (assistantVoice ? resolved.spec?.assistantVariant?.(resolved.args) : undefined) ??
        resolved.spec?.variant?.(resolved.args) ??
        resolved.spec;
      if (spec) {
        const target = spec.target?.(resolved.args) ?? targetFromResult(spec, call);
        const runningLabel =
          target && spec.namedProgress
            ? translate(spec.namedProgress.key, {
                [spec.namedProgress.param]: target,
              })
            : translate(spec.progressKey);
        const title = translate(spec.actionKey);
        return {
          runningLabel,
          title,
          summary: target,
          avatarActivity: spec.avatarActivity,
          workLogBucket: spec.workLogBucket,
          liveWallText: target ? `${title} - ${target}` : title,
          liveWallMono: false,
        };
      }

      if (resolved.domain) {
        const fallback = DOKOD_DOMAIN_FALLBACKS[resolved.domain];
        const title = translate(fallback.actionKey);
        return {
          runningLabel: translate(fallback.progressKey),
          title,
          avatarActivity: fallback.avatarActivity,
          workLogBucket: fallback.workLogBucket,
          liveWallText: title,
          liveWallMono: false,
        };
      }

      const defaultTitle = translate("common.chat.tool.defaultName");
      return {
        runningLabel: translate("common.chat.tool.progress.runningTool"),
        title: defaultTitle,
        avatarActivity: "orchestrating",
        workLogBucket: "other",
        liveWallText: defaultTitle,
        liveWallMono: false,
      };
    }

    case "external-mcp": {
      const action = formatConnectorActionLabel(resolved.tool, resolved.server);
      const connectorName = resolved.connectorName;
      const runningLabel = connectorName
        ? translate("common.chat.tool.progress.usingConnector", { name: connectorName })
        : translate("common.chat.tool.progress.runningTool");
      return {
        runningLabel,
        title: action ?? (connectorName || translate("common.chat.tool.defaultName")),
        summary: action && connectorName ? connectorName : undefined,
        avatarActivity: "orchestrating",
        workLogBucket: "other",
        connectorName: connectorName || undefined,
        liveWallText:
          connectorName && action
            ? `${connectorName} - ${action}`
            : connectorName || action || translate("common.chat.tool.defaultName"),
        liveWallMono: false,
      };
    }
  }
}
