import type { DiscordBotDiagnostics, DiscordRegistration } from "@dokod/sdk";

export const DISCORD_DEVELOPER_PORTAL_URL = "https://discord.com/developers/applications";
export const DISCORD_BOT_TOKEN_MAX_LENGTH = 256;

/** The listener's stable code when Discord refuses the gateway because the intent is off. */
export const DISCORD_INTENT_DISABLED_ERROR = "message_content_intent_disabled";

export type DiscordBotTokenErrorKind = "too_long" | "invalid_format";

// A bot token is three dot-separated base64url segments; an Application ID,
// Public Key or Client Secret copied by mistake has no dots.
const DISCORD_BOT_TOKEN_RE = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;

export function validateDiscordBotToken(token: string): DiscordBotTokenErrorKind | null {
  if (token.length > DISCORD_BOT_TOKEN_MAX_LENGTH) return "too_long";
  if (!DISCORD_BOT_TOKEN_RE.test(token)) return "invalid_format";
  return null;
}

/**
 * Whether the last permission check found that Discord no longer accepts the
 * bot token. Every other check failure is transient and says nothing about it.
 */
export function discordTokenRejected(
  permissions: { readonly checkErrorCode?: string } | undefined,
): boolean {
  return permissions?.checkErrorCode === "DISCORD_BOT_TOKEN_INVALID";
}

export type DiscordDiagnosticIssue = "intent_disabled" | "no_servers" | "gateway_disconnected";

/** Issues in the order the owner should fix them: without the intent nothing else works. */
export function discordDiagnosticIssues(
  diagnostics: DiscordBotDiagnostics | undefined,
): DiscordDiagnosticIssue[] {
  if (!diagnostics) return [];
  const issues: DiscordDiagnosticIssue[] = [];
  if (!diagnostics.messageContentIntent) issues.push("intent_disabled");
  if (diagnostics.guildCount <= 0) issues.push("no_servers");
  if (!diagnostics.gatewayConnected) issues.push("gateway_disconnected");
  return issues;
}

export interface DiscordCardIssue {
  readonly kind: "intent_disabled" | "no_servers";
  /** The Discord page where the owner fixes it. */
  readonly href: string;
}

/**
 * The bot problem a connected Discord card points out, if any. The intent comes
 * first because nothing reaches the assistant without it; a rejected token is
 * reported as a listener error instead.
 */
export function discordCardIssue(
  lastError: string | undefined,
  permissions:
    | {
        readonly checkErrorCode?: string;
        readonly updateUrl?: string;
        readonly discord?: DiscordBotDiagnostics;
      }
    | undefined,
  active: boolean,
): DiscordCardIssue | null {
  if (discordTokenRejected(permissions)) return null;
  const first = active ? discordDiagnosticIssues(permissions?.discord)[0] : undefined;
  if (lastError === DISCORD_INTENT_DISABLED_ERROR || first === "intent_disabled") {
    return { kind: "intent_disabled", href: permissions?.updateUrl || DISCORD_DEVELOPER_PORTAL_URL };
  }
  const inviteUrl = permissions?.discord?.inviteUrl;
  if (first === "no_servers" && inviteUrl) return { kind: "no_servers", href: inviteUrl };
  return null;
}

export interface DiscordState {
  readonly open: boolean;
  readonly busy: boolean;
  readonly connectionId: string;
  /** Entering a new token for the open connection. */
  readonly replacing: boolean;
  readonly botToken: string;
  /** A saved registration is already connected and bound to the application's owner. */
  readonly registration: DiscordRegistration | null;
  readonly error: string;
  /** Discord refused the token because Message Content Intent is off; the token stays for a retry. */
  readonly intentDisabled: boolean;
}

export interface DiscordController {
  readonly store: DiscordState;
  open(id?: string, options?: { replacing?: boolean }): void;
  close(): void;
  changeToken(value: string): void;
  submit(): Promise<void>;
  startReplacing(): void;
  /** Saves the entered token for the open connection. */
  replaceCredentials(): Promise<void>;
  reload(): Promise<void>;
}
