import { createAutomationGitHubClient } from "./github.js";
import { decodeMediaMetadata } from "../resources/media-metadata.js";
import type { DokodTransport } from "../transport/client.js";
import { DokodClientError } from "../transport/errors.js";
import type {
  Automation,
  AutomationAttachment,
  AutomationGitHubTrigger,
  AutomationPage,
  AutomationRun,
  AutomationRunOrigin,
  AutomationRunPage,
  AutomationTrigger,
  AutomationSchedulePreview,
  AutomationWrite,
} from "./models.js";

function decodeAutomationAttachment(raw: AutomationAttachment): AutomationAttachment {
  const { width, height, ...rest } = raw;
  const media = decodeMediaMetadata({ width, height });
  return {
    ...rest,
    ...(media.width !== undefined ? { width: media.width } : {}),
    ...(media.height !== undefined ? { height: media.height } : {}),
  };
}

function decodeAutomationTrigger(raw: AutomationTrigger): AutomationTrigger {
  const id = raw.id ? { id: raw.id } : {};
  switch (raw.type) {
    case "cron":
      return {
        ...id,
        type: "cron",
        cron: raw.cron ?? "",
        timezone: raw.timezone ?? "",
      };
    case "interval":
      return {
        ...id,
        type: "interval",
        every: raw.every ?? 0,
        unit: raw.unit,
        ...(raw.startAt ? { startAt: raw.startAt } : {}),
      };
    case "once":
      return {
        ...id,
        type: "once",
        at: raw.at ?? "",
      };
    case "github": {
      const out: AutomationGitHubTrigger = {
        ...id,
        type: "github",
        event: raw.event,
        repositoryConnectionId: raw.repositoryConnectionId ?? "",
        ...(raw.repository ? { repository: raw.repository } : {}),
      };
      if (raw.users?.length) out.users = raw.users;
      if (raw.branches?.length) out.branches = raw.branches;
      if (raw.labels?.length) out.labels = raw.labels;
      if (raw.contains) out.contains = raw.contains;
      if (raw.regex) out.regex = raw.regex;
      if (raw.reviewStates?.length) out.reviewStates = raw.reviewStates;
      if (raw.workflows?.length) out.workflows = raw.workflows;
      if (raw.outcomes?.length) out.outcomes = raw.outcomes;
      if (raw.excludeDrafts === true) out.excludeDrafts = true;
      if (raw.ignoreBaseFailures === true) out.ignoreBaseFailures = true;
      return out;
    }
    default:
      return raw;
  }
}

function definition(value: Automation, uncertain = false): Automation {
  if (
    !value?.id ||
    !Array.isArray(value.triggers) ||
    !value.triggers.length ||
    typeof value.revision !== "string"
  )
    throw new DokodClientError(
      "Invalid automation receipt",
      200,
      "INVALID_RESPONSE",
      uncertain,
    );
  return {
    ...value,
    executionMode: value.executionMode === "project" ? "project" : "main",
    triggers: value.triggers.map(decodeAutomationTrigger),
    attachments: (value.attachments ?? []).map(decodeAutomationAttachment),
    publishToInbox: value.publishToInbox === true,
    nextRuns: value.nextRuns ?? [],
    pauseReason: value.pauseReason ?? "",
    syncErrorCode: value.syncErrorCode ?? "",
    nextRunsError: value.nextRunsError ?? "",
  };
}
function runOrigin(value?: AutomationRunOrigin): AutomationRunOrigin {
  if (!value) return { kind: "" };
  const kind = value.kind === "manual" || value.kind === "schedule" || value.kind === "github" ? value.kind : "";
  return {
    kind,
    ...(value.schedule ? { schedule: value.schedule } : {}),
    ...(value.github ? { github: value.github } : {}),
  };
}

function run(value: AutomationRun, uncertain = false): AutomationRun {
  if (!value?.id || typeof value.state !== "string")
    throw new DokodClientError(
      "Invalid automation run receipt",
      200,
      "INVALID_RESPONSE",
      uncertain,
    );
  return {
    ...value,
    reason: value.reason ?? "",
    routerConversationId: value.routerConversationId ?? "",
    computerId: value.computerId ?? "",
    waitReason: value.waitReason ?? "",
    resultPreview: value.resultPreview ?? "",
    origin: runOrigin(value.origin),
    submittedAt: value.submittedAt ?? "",
  };
}
function runsPage(page: AutomationRunPage): AutomationRunPage {
    return { runs: (page.runs ?? []).map(value => run(value)), nextPageToken: page.nextPageToken ?? "" };
}

export function createAutomationClient(transport: DokodTransport<"automation">) {
  const { api } = transport;
  return {
    github: createAutomationGitHubClient(transport),
    async list(
      size: number,
      token: string,
      signal: AbortSignal,
      triggerKind?: "time" | "event",
    ): Promise<AutomationPage> {
      const page = await api.listAutomations<AutomationPage>(signal, {
        query: { pageSize: size, pageToken: token, trigger_kind: triggerKind },
      });
      return {
        automations: (page.automations ?? []).map((value) => definition(value)),
        nextPageToken: page.nextPageToken ?? "",
      };
    },
    get: (id: string, signal: AbortSignal) => api.getAutomation<Automation>(signal, { path: { id } }).then(definition),
    create: (input: AutomationWrite, signal: AbortSignal) =>
      api.createAutomation<Automation>(signal, { body: input }).then(value => definition(value, true)),
    update: (id: string, expectedRevision: string, input: AutomationWrite, signal: AbortSignal) =>
      api
        .updateAutomation<Automation>(signal, { path: { id }, body: { ...input, expectedRevision } })
        .then((value) => definition(value, true)),
    pause: (id: string, signal: AbortSignal) =>
      api.pauseAutomation<Automation>(signal, { path: { id }, body: {} }).then(value => definition(value, true)),
    resume: (id: string, signal: AbortSignal) =>
      api.resumeAutomation<Automation>(signal, { path: { id }, body: {} }).then(value => definition(value, true)),
    delete: (id: string, signal: AbortSignal) =>
      api.deleteAutomation<Automation>(signal, { path: { id } }).then(value => definition(value, true)),
    run: (id: string, signal: AbortSignal) =>
      api.runAutomation<AutomationRun>(signal, { path: { id }, body: {} }).then(value => run(value, true)),
    runs: (id: string, size: number, token: string, signal: AbortSignal) =>
      api
        .listAutomationRuns<AutomationRunPage>(signal, {
          path: { automationId: id },
          query: { pageSize: size, pageToken: token },
        })
        .then(runsPage),
    getRun: (id: string, signal: AbortSignal) =>
      api.getAutomationRun<AutomationRun>(signal, { path: { id } }).then(run),
    cancelRun: (id: string, signal: AbortSignal) =>
      api.cancelAutomationRun<AutomationRun>(signal, { path: { id }, body: {} }).then(value => run(value, true)),
    async preview(
      triggers: AutomationTrigger[],
      signal: AbortSignal,
    ): Promise<AutomationSchedulePreview> {
      const value = await api.previewAutomationSchedule<AutomationSchedulePreview>(signal, { body: { triggers } });
      return {
        nextRuns: value.nextRuns ?? [],
        nextRunsError: value.nextRunsError ?? "",
      };
    },
  };
}
export type AutomationClient = ReturnType<typeof createAutomationClient>;
