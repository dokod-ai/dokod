import type {
  AssistantReply,
  ProactiveFrequencyPreset,
  ProactiveSuggestionsSettings,
  SaveProactiveSuggestionsInput,
} from "@dokod/sdk";

export const PROACTIVE_FREQUENCY_PRESETS: readonly ProactiveFrequencyPreset[] = [
  "daily",
  "every_12h",
  "weekdays",
  "weekly",
];

export const PROACTIVE_WEEKDAYS = [1, 2, 3, 4, 5, 6, 7] as const;
export const PROACTIVE_MINUTES = [0, 30] as const;

export const DEFAULT_PROACTIVE_SETTINGS: ProactiveSuggestionsSettings = {
  enabled: false,
  frequencyPreset: "daily",
  hour: 9,
  minute: 0,
  weekday: 1,
  timezone: "UTC",
  deliverWeb: true,
  imConnectionIds: [],
  availableImChannels: [],
  nextRunAt: "",
  lastRunAt: "",
  lastSuggestionAt: "",
  scheduleStalled: false,
  lastFailure: "",
};

export function toProactiveSaveInput(
  settings: ProactiveSuggestionsSettings,
): SaveProactiveSuggestionsInput {
  return {
    enabled: settings.enabled,
    frequencyPreset: settings.frequencyPreset,
    hour: settings.hour,
    minute: settings.minute,
    weekday: settings.weekday,
    deliverWeb: settings.deliverWeb,
    imConnectionIds: [...settings.imConnectionIds],
  };
}

export function isProactiveSettingsDirty(
  draft: SaveProactiveSuggestionsInput,
  saved: ProactiveSuggestionsSettings,
): boolean {
  if (
    draft.enabled !== saved.enabled ||
    draft.frequencyPreset !== saved.frequencyPreset ||
    draft.hour !== saved.hour ||
    draft.minute !== saved.minute ||
    draft.weekday !== saved.weekday ||
    draft.deliverWeb !== saved.deliverWeb
  ) {
    return true;
  }
  const left = [...draft.imConnectionIds].sort();
  const right = [...saved.imConnectionIds].sort();
  if (left.length !== right.length) return true;
  return left.some((id, idx) => id !== right[idx]);
}

export function hasSelectedProactiveChannel(
  draft: Pick<SaveProactiveSuggestionsInput, "deliverWeb" | "imConnectionIds">,
): boolean {
  return draft.deliverWeb || draft.imConnectionIds.length > 0;
}

export function formatHourMinute(hour: number, minute: number): string {
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

export function formatProactiveTimestamp(
  raw: string,
  locale: string,
  timeZone?: string,
): string {
  if (!raw) return "";
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return "";
  const options: Intl.DateTimeFormatOptions = {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  };
  if (timeZone) {
    try {
      return new Intl.DateTimeFormat(locale, { ...options, timeZone }).format(parsed);
    } catch {
      // Fall back to local timezone if the timezone identifier is invalid.
    }
  }
  try {
    return new Intl.DateTimeFormat(locale, options).format(parsed);
  } catch {
    return parsed.toISOString();
  }
}

export function isProactiveSuggestionReply(
  reply: Pick<AssistantReply, "kind" | "origin">,
): boolean {
  return reply.kind === "proactive_suggestion" || reply.origin === "proactive_suggestion";
}

export type ProactiveCategoryTone = "warn" | "info" | "err";

export function proactiveCategoryTone(category: string): ProactiveCategoryTone {
  switch (category) {
    case "pending_task":
      return "warn";
    case "risk_or_automation":
      return "err";
    default:
      return "info";
  }
}

export function normalizeProactiveCategoryKey(
  category: string,
): "pending_task" | "next_step" | "risk_or_automation" {
  if (category === "pending_task" || category === "risk_or_automation") {
    return category;
  }
  return "next_step";
}

export const PROACTIVE_KNOWN_ERROR_CODES = [
  "PROACTIVE_SUGGESTIONS_NOT_ENABLED",
  "PROACTIVE_REVIEW_RUNNING",
  "ASSISTANT_NOT_READY",
  "EXECUTION_PROFILE_COMPUTER_NOT_FOUND",
  "AGENT_NOT_INSTALLED",
] as const;

export type ProactiveKnownErrorCode = (typeof PROACTIVE_KNOWN_ERROR_CODES)[number];

const PROACTIVE_KNOWN_ERROR_SET: ReadonlySet<string> = new Set(PROACTIVE_KNOWN_ERROR_CODES);

export function isKnownProactiveErrorCode(code: string | undefined): code is ProactiveKnownErrorCode {
  return Boolean(code && PROACTIVE_KNOWN_ERROR_SET.has(code));
}

export function proactiveErrorMessageKey(
  errorCode: string | undefined,
  fallback: "assistant.proactive.saveFailed" | "assistant.proactive.runNowFailed",
): `assistant.proactive.errors.${ProactiveKnownErrorCode}` | "assistant.proactive.saveFailed" | "assistant.proactive.runNowFailed" {
  if (isKnownProactiveErrorCode(errorCode)) {
    return `assistant.proactive.errors.${errorCode}`;
  }
  return fallback;
}
