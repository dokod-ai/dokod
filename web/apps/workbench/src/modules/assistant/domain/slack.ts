import type { SlackRegistration } from "@dokod/sdk";

/** Slack App Manifest display_information.name hard limit. */
export const SLACK_BOT_NAME_MAX_LENGTH = 35;
export const SLACK_TOKEN_MAX_LENGTH = 4096;
export const DEFAULT_SLACK_BOT_NAME = "doko";

type SlackBotNameErrorKind = "too_long" | "invalid_chars" | "reserved_word";

const SLACK_NAME_CONTROL_OR_EMOJI_RE =
  /[\p{Cc}\p{Cf}\p{Extended_Pictographic}\uFE0E\uFE0F\u20E3\u{1F1E6}-\u{1F1FF}]/u;
const PRINTABLE_ASCII_NO_SPACE_RE = /^[\x21-\x7e]+$/;

/** Validates a Slack App Manifest name against Slack's length and character rules. */
function validateSlackBotName(raw: string): SlackBotNameErrorKind | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if ([...trimmed].length > SLACK_BOT_NAME_MAX_LENGTH) return "too_long";
  if (SLACK_NAME_CONTROL_OR_EMOJI_RE.test(trimmed)) return "invalid_chars";
  if (/slack/i.test(trimmed)) return "reserved_word";
  return null;
}

/** Returns "<ownerDisplayName>'s doko" when valid for Slack, otherwise "doko". */
export function defaultSlackBotName(ownerDisplayName?: string): string {
  const trimmed = ownerDisplayName?.trim() ?? "";
  if (trimmed) {
    const candidate = `${trimmed}'s ${DEFAULT_SLACK_BOT_NAME}`;
    if (validateSlackBotName(candidate) === null) return candidate;
  }
  return DEFAULT_SLACK_BOT_NAME;
}

/**
 * Whether the last permission check found that Slack no longer accepts the bot
 * token. Every other check failure is transient and says nothing about the token.
 */
export function slackTokenRejected(
  permissions: { readonly checkErrorCode?: string } | undefined,
): boolean {
  return permissions?.checkErrorCode === "SLACK_BOT_TOKEN_INVALID";
}

/** Where the owner generates an App Configuration token. */
export const SLACK_APP_CONFIGURATION_URL = "https://api.slack.com/apps";

export type SlackConfigurationTokenErrorKind = "access_token" | "format" | "too_long";

/**
 * Checks a pasted App Configuration token locally. Slack shows two tokens side by
 * side; only the refresh token (xoxe-) keeps working, the access token
 * (xoxe.xoxp-) lasts 12 hours.
 */
export function validateSlackConfigurationToken(raw: string): SlackConfigurationTokenErrorKind | null {
  const token = raw.trim();
  if (token.startsWith("xoxe.xoxp-")) return "access_token";
  if (token.length > SLACK_TOKEN_MAX_LENGTH) return "too_long";
  if (!token.startsWith("xoxe-") || !PRINTABLE_ASCII_NO_SPACE_RE.test(token)) return "format";
  return null;
}

export interface SlackState {
  readonly open: boolean;
  readonly busy: boolean;
  readonly connectionId: string;
  readonly configurationToken: string;
  readonly registration: SlackRegistration | null;
  /** Latest install link from start or restart; a plain read never returns one. */
  readonly installUrl: string;
  readonly error: string;
  readonly remainingSeconds: number;
}
export interface SlackController {
  readonly store: SlackState;
  open(id?: string): void;
  close(): void;
  changeToken(value: string): void;
  /** Creates the personal App from the entered configuration token. */
  submit(): Promise<void>;
  /** Asks for a fresh install link: first install, expired window, or install again. */
  retry(): Promise<void>;
  reload(): Promise<void>;
}

/** Outcome of applying dokod's current settings to a personal Slack App. */
export type SlackAppUpdateResult = "updated" | "install" | "failed";

export interface SlackAppUpdateState {
  readonly connectionId: string;
  readonly busy: boolean;
  /** The saved configuration token was refused; a new one must be entered. */
  readonly tokenRequired: boolean;
  readonly configurationToken: string;
  /** Present while the App still has to be installed for the update to take effect. */
  readonly installUrl: string;
  readonly error: string;
}
export interface SlackAppUpdateController {
  readonly store: SlackAppUpdateState;
  open(connectionId: string): void;
  close(): void;
  changeToken(value: string): void;
  update(): Promise<SlackAppUpdateResult>;
}

/** Builds Slack's universal app redirect URL that opens the bot DM directly. */
export function slackAppDirectUrl(appId: string, teamId?: string): string {
  const cleanAppId = appId.trim();
  if (!cleanAppId) return "";
  const params = new URLSearchParams({ app: cleanAppId });
  const cleanTeamId = teamId?.trim() ?? "";
  if (cleanTeamId) params.set("team", cleanTeamId);
  return `https://slack.com/app_redirect?${params.toString()}`;
}
