import type {
  TelegramBotDiagnostics,
  TelegramBotSettings,
  TelegramManagedPairing,
  TelegramRegistration,
} from "@dokod/sdk";

export type TelegramDiagnosticIssue =
  | "webhook_external"
  | "webhook_other_connection"
  | "webhook_unset"
  | "webhook_delivery_failing"
  | "webhook_unknown"
  | "privacy_mode_enabled"
  | "cannot_join_groups"
  | "topics_disabled";

export type TelegramTakeOverIssue =
  | "webhook_external"
  | "webhook_other_connection"
  | "webhook_unset";

export type TelegramWebhookIssue =
  | TelegramTakeOverIssue
  | "webhook_delivery_failing"
  | "webhook_unknown";

export const TELEGRAM_WEBHOOK_DIAGNOSTIC_KEYS = {
  webhook_external: "assistant.settings.channels.telegramDiagnostics.webhookExternal",
  webhook_other_connection:
    "assistant.settings.channels.telegramDiagnostics.webhookOtherConnection",
  webhook_unset: "assistant.settings.channels.telegramDiagnostics.webhookUnset",
  webhook_delivery_failing:
    "assistant.settings.channels.telegramDiagnostics.webhookDeliveryFailing",
  webhook_unknown: "assistant.settings.channels.telegramDiagnostics.checkFailed",
} as const satisfies Record<TelegramWebhookIssue, string>;

export function isTelegramTakeOverIssue(
  issue: TelegramDiagnosticIssue,
): issue is TelegramTakeOverIssue {
  return (
    issue === "webhook_external" ||
    issue === "webhook_other_connection" ||
    issue === "webhook_unset"
  );
}

export function isTelegramWebhookIssue(
  issue: TelegramDiagnosticIssue,
): issue is TelegramWebhookIssue {
  return issue in TELEGRAM_WEBHOOK_DIAGNOSTIC_KEYS;
}

export function findTelegramWebhookIssue(
  issues: readonly TelegramDiagnosticIssue[],
): TelegramWebhookIssue | undefined {
  return issues.find(isTelegramWebhookIssue);
}

/** The bot setting that resolves an issue; webhook issues are handled explicitly. */
export const TELEGRAM_ISSUE_SETTINGS: Readonly<
  Partial<Record<TelegramDiagnosticIssue, keyof TelegramBotSettings>>
> = {
  privacy_mode_enabled: "canReadAllGroupMessages",
  cannot_join_groups: "canJoinGroups",
  topics_disabled: "hasTopicsEnabled",
};

export type TelegramConnectMode = "checking" | "managed" | "manual";

export const TELEGRAM_BOTFATHER_URL = "https://t.me/BotFather";
export const TELEGRAM_BOT_TOKEN_MAX_LENGTH = 256;

export type TelegramBotTokenErrorKind = "too_long" | "invalid_format";

const TELEGRAM_BOT_TOKEN_RE = /^[0-9]+:[A-Za-z0-9_-]+$/;

/** Matches backend Telegram bot token length and format validation. */
export function validateTelegramBotToken(token: string): TelegramBotTokenErrorKind | null {
  if (token.length > TELEGRAM_BOT_TOKEN_MAX_LENGTH) return "too_long";
  if (!TELEGRAM_BOT_TOKEN_RE.test(token)) return "invalid_format";
  return null;
}

export function telegramDiagnosticIssues(
  diagnostics: TelegramBotDiagnostics | undefined,
): TelegramDiagnosticIssue[] {
  if (!diagnostics) return [];
  const issues: TelegramDiagnosticIssue[] = [];
  if (diagnostics.webhookStatus === "external") {
    issues.push("webhook_external");
  } else if (diagnostics.webhookStatus === "other_connection") {
    issues.push("webhook_other_connection");
  } else if (diagnostics.webhookStatus === "unset") {
    issues.push("webhook_unset");
  } else if (diagnostics.webhookStatus === "unknown") {
    issues.push("webhook_unknown");
  } else if (diagnostics.webhookStatus === "configured" && diagnostics.deliveryFailing) {
    issues.push("webhook_delivery_failing");
  }
  if (!diagnostics.canReadAllGroupMessages) issues.push("privacy_mode_enabled");
  if (!diagnostics.canJoinGroups) issues.push("cannot_join_groups");
  if (!diagnostics.hasTopicsEnabled) issues.push("topics_disabled");
  return issues;
}

export interface TelegramState {
  readonly open: boolean;
  readonly busy: boolean;
  readonly connectionId: string;
  readonly replacing: boolean;
  readonly mode: TelegramConnectMode;
  readonly managedEnabled: boolean;
  readonly managed: TelegramManagedPairing | null;
  readonly managedRemainingSeconds: number;
  readonly botToken: string;
  readonly registration: TelegramRegistration | null;
  readonly error: string;
  readonly receiverConflict: boolean;
}

export interface TelegramController {
  readonly store: TelegramState;
  preload(id: string): void;
  open(connectionId?: string, options?: { replacing?: boolean }): void;
  startReplacing(): void;
  replaceCredentials(): Promise<boolean>;
  close(): void;
  switchMode(mode: "managed" | "manual"): void;
  restartManaged(): Promise<void>;
  changeToken(token: string): void;
  submit(): Promise<void>;
  restart(options?: { readonly takeOver?: boolean }): Promise<void>;
  reload(): Promise<void>;
}
