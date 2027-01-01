export const SIGNED_OUT_ASSISTANT_DRAFT_STORAGE_KEY =
  "dokod.assistant.signed-out-draft";
export const SIGNED_OUT_LIGHT_TRIAL_STORAGE_KEY =
  "dokod.assistant.signed-out-light-trial";
export const SIGNED_OUT_POST_LOGIN_INTENT_STORAGE_KEY =
  "dokod.assistant.signed-out-post-login-intent";
export const SIGNED_OUT_SIGN_IN_REVEAL_STORAGE_KEY =
  "dokod.workbench.signed-out-sign-in-reveal";
export const CASUAL_CHAT_SEEN_STORAGE_KEY =
  "dokod.assistant.casual-chat-seen";
export const MAIN_LIGHT_TRIAL_PRELUDE_STORAGE_KEY_PREFIX =
  "dokod.assistant.light-trial-prelude:";
export const SIGNED_OUT_ASSISTANT_DRAFT_TTL_MS = 15 * 60 * 1000;
const SIGNED_OUT_SIGN_IN_REVEAL_TTL_MS = 5 * 60 * 1000;
const MAX_FUTURE_CLOCK_SKEW_MS = 60 * 1000;
const MAX_SIGNED_OUT_LIGHT_TRIAL_TURNS = 20;

export type SignedOutPostLoginIntent = "setup-computer";

const LIGHT_TRIAL_TOPIC_IDS = [
  "topic-parallel",
  "topic-keep-running",
  "topic-any-computer",
  "topic-save-cost",
] as const;
type StoredLightTrialTopicId = (typeof LIGHT_TRIAL_TOPIC_IDS)[number];

export interface StoredSignedOutLightTrialTurn {
  readonly id: string;
  readonly userText: string;
  readonly attachmentNames: readonly string[];
  readonly source: "starter" | "manual";
  readonly starterId?:
    | "casual-chat"
    | "github-repo"
    | "setup-agent"
    | "daily-briefing"
    | StoredLightTrialTopicId;
  readonly intentKind: "chat" | "task";
  readonly replyVariant:
    | "casual-chat"
    | "github-repo"
    | "github-connected"
    | "daily-briefing"
    | "custom-chat"
    | "custom-task"
    | StoredLightTrialTopicId;
  readonly offersSetup?: boolean;
  readonly offersSetupPlace?: "mac" | "cloud";
}

export interface SignedOutDraftStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface SignedOutDraftOptions {
  readonly storage?: SignedOutDraftStorage | null;
  readonly now?: number;
  readonly ttlMs?: number;
  readonly accountId?: string;
}

interface StoredSignedOutDraft {
  readonly text: string;
  readonly savedAt: number;
  readonly accountId?: string;
}

function resolveSessionStorage(
  storage?: SignedOutDraftStorage | null,
): SignedOutDraftStorage | null {
  if (storage !== undefined) return storage;
  try {
    return typeof sessionStorage !== "undefined" ? sessionStorage : null;
  } catch {
    return null;
  }
}

export function clearSignedOutAssistantDraft(
  options?: Pick<SignedOutDraftOptions, "storage">,
): void {
  const storage = resolveSessionStorage(options?.storage);
  if (!storage) return;
  try {
    storage.removeItem(SIGNED_OUT_ASSISTANT_DRAFT_STORAGE_KEY);
  } catch {
    // Ignore storage restrictions.
  }
}

function readStoredRecord(
  storage: SignedOutDraftStorage,
  options?: Pick<SignedOutDraftOptions, "now" | "ttlMs">,
): StoredSignedOutDraft | null {
  let raw: string | null = null;
  try {
    raw = storage.getItem(SIGNED_OUT_ASSISTANT_DRAFT_STORAGE_KEY);
  } catch {
    return null;
  }
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as {
      text?: unknown;
      savedAt?: unknown;
      accountId?: unknown;
    } | null;
    const text = typeof parsed?.text === "string" ? parsed.text : "";
    const savedAt =
      typeof parsed?.savedAt === "number" && Number.isFinite(parsed.savedAt)
        ? parsed.savedAt
        : NaN;
    const accountId =
      parsed?.accountId === undefined
        ? undefined
        : typeof parsed.accountId === "string" && parsed.accountId.trim()
          ? parsed.accountId.trim()
          : null;
    const now = options?.now ?? Date.now();
    const ttlMs = options?.ttlMs ?? SIGNED_OUT_ASSISTANT_DRAFT_TTL_MS;
    const ageMs = now - savedAt;
    if (
      !text.trim() ||
      !Number.isFinite(savedAt) ||
      accountId === null ||
      ageMs > ttlMs ||
      ageMs < -MAX_FUTURE_CLOCK_SKEW_MS
    ) {
      clearSignedOutAssistantDraft({ storage });
      return null;
    }
    return accountId ? { text, savedAt, accountId } : { text, savedAt };
  } catch {
    clearSignedOutAssistantDraft({ storage });
    return null;
  }
}

/**
 * Stages non-empty text written on the signed-out Home composer in tab-scoped
 * sessionStorage with a short TTL so signing in (via modal or OAuth redirect)
 * restores the draft without ever auto-sending it.
 */
export function writeSignedOutAssistantDraft(
  text: string,
  options?: Pick<SignedOutDraftOptions, "storage" | "now">,
): boolean {
  if (!text.trim()) {
    clearSignedOutAssistantDraft(options);
    return false;
  }
  const storage = resolveSessionStorage(options?.storage);
  if (!storage) return false;
  const savedAt = options?.now ?? Date.now();
  try {
    storage.setItem(
      SIGNED_OUT_ASSISTANT_DRAFT_STORAGE_KEY,
      JSON.stringify({ text, savedAt }),
    );
    return true;
  } catch {
    clearSignedOutAssistantDraft({ storage });
    return false;
  }
}

/**
 * Binds any staged signed-out draft to the first authenticated account in this
 * tab. If the draft already belongs to a different account, clears it immediately.
 */
export function bindSignedOutAssistantDraftAccount(
  accountId: string,
  options?: Pick<SignedOutDraftOptions, "storage" | "now" | "ttlMs">,
): boolean {
  const storage = resolveSessionStorage(options?.storage);
  if (!storage) return false;
  const record = readStoredRecord(storage, options);
  if (!record) return false;
  const owner = accountId.trim();
  if (!owner) {
    clearSignedOutAssistantDraft({ storage });
    return false;
  }
  if (record.accountId) {
    if (record.accountId === owner) return true;
    clearSignedOutAssistantDraft({ storage });
    return false;
  }
  try {
    storage.setItem(
      SIGNED_OUT_ASSISTANT_DRAFT_STORAGE_KEY,
      JSON.stringify({ text: record.text, savedAt: record.savedAt, accountId: owner }),
    );
    return true;
  } catch {
    clearSignedOutAssistantDraft({ storage });
    return false;
  }
}

/**
 * Clears any draft already bound to an authenticated account while leaving
 * unbound drafts typed on the signed-out page intact across signed-out reloads.
 */
export function clearBoundSignedOutAssistantDraft(
  options?: Pick<SignedOutDraftOptions, "storage" | "now" | "ttlMs">,
): void {
  const storage = resolveSessionStorage(options?.storage);
  if (!storage) return;
  const record = readStoredRecord(storage, options);
  if (record?.accountId) {
    clearSignedOutAssistantDraft({ storage });
  }
}

/**
 * Reads a staged signed-out Home draft without removing a valid entry.
 * Entries bound to a different (or any authenticated, when peeking signed-out)
 * account, as well as expired or malformed entries, are cleared immediately.
 */
export function peekSignedOutAssistantDraft(
  options?: SignedOutDraftOptions,
): string | null {
  const storage = resolveSessionStorage(options?.storage);
  if (!storage) return null;
  const record = readStoredRecord(storage, options);
  if (!record) return null;
  if (options?.accountId !== undefined) {
    const owner = options.accountId.trim();
    if (!owner || record.accountId !== owner) {
      clearSignedOutAssistantDraft({ storage });
      return null;
    }
  } else if (record.accountId) {
    clearSignedOutAssistantDraft({ storage });
    return null;
  }
  return record.text;
}

/**
 * Reads and immediately removes any staged signed-out Home draft so it can
 * never be replayed across accounts or subsequent reloads.
 */
export function consumeSignedOutAssistantDraft(
  options?: SignedOutDraftOptions,
): string | null {
  const storage = resolveSessionStorage(options?.storage);
  if (!storage) return null;
  const text = peekSignedOutAssistantDraft({
    storage,
    now: options?.now,
    ttlMs: options?.ttlMs,
    accountId: options?.accountId,
  });
  clearSignedOutAssistantDraft({ storage });
  return text;
}

export function clearSignedOutPostLoginIntent(
  options?: Pick<SignedOutDraftOptions, "storage">,
): void {
  const storage = resolveSessionStorage(options?.storage);
  if (!storage) return;
  try {
    storage.removeItem(SIGNED_OUT_POST_LOGIN_INTENT_STORAGE_KEY);
  } catch {
    // Ignore storage restrictions.
  }
}

export function writeSignedOutPostLoginIntent(
  intent: SignedOutPostLoginIntent,
  options?: Pick<SignedOutDraftOptions, "storage" | "now">,
): boolean {
  const storage = resolveSessionStorage(options?.storage);
  if (!storage) return false;
  try {
    storage.setItem(
      SIGNED_OUT_POST_LOGIN_INTENT_STORAGE_KEY,
      JSON.stringify({ intent, savedAt: options?.now ?? Date.now() }),
    );
    return true;
  } catch {
    return false;
  }
}

export function consumeSignedOutPostLoginIntent(
  options?: Pick<SignedOutDraftOptions, "storage" | "now" | "ttlMs">,
): SignedOutPostLoginIntent | null {
  const storage = resolveSessionStorage(options?.storage);
  if (!storage) return null;
  let raw: string | null = null;
  try {
    raw = storage.getItem(SIGNED_OUT_POST_LOGIN_INTENT_STORAGE_KEY);
  } catch {
    return null;
  }
  clearSignedOutPostLoginIntent({ storage });
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as { intent?: unknown; savedAt?: unknown } | null;
    const savedAt =
      typeof parsed?.savedAt === "number" && Number.isFinite(parsed.savedAt)
        ? parsed.savedAt
        : NaN;
    const now = options?.now ?? Date.now();
    const ttlMs = options?.ttlMs ?? SIGNED_OUT_ASSISTANT_DRAFT_TTL_MS;
    const ageMs = now - savedAt;
    if (
      parsed?.intent !== "setup-computer" ||
      !Number.isFinite(savedAt) ||
      ageMs > ttlMs ||
      ageMs < -MAX_FUTURE_CLOCK_SKEW_MS
    ) {
      return null;
    }
    return "setup-computer";
  } catch {
    return null;
  }
}

const VALID_LIGHT_TRIAL_STARTER_IDS = new Set<string>([
  "casual-chat",
  "github-repo",
  "setup-agent",
  "daily-briefing",
  ...LIGHT_TRIAL_TOPIC_IDS,
]);
const VALID_LIGHT_TRIAL_REPLY_VARIANTS = new Set<string>([
  "casual-chat",
  "github-repo",
  "github-connected",
  "daily-briefing",
  "custom-chat",
  "custom-task",
  ...LIGHT_TRIAL_TOPIC_IDS,
]);

interface StoredSignedOutLightTrialRecord {
  readonly turns: readonly StoredSignedOutLightTrialTurn[];
  readonly savedAt: number;
  readonly accountId?: string;
}

function sanitizeLightTrialTurns(raw: unknown): StoredSignedOutLightTrialTurn[] {
  if (!Array.isArray(raw)) return [];
  const turns: StoredSignedOutLightTrialTurn[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const id = typeof rec.id === "string" ? rec.id.trim() : "";
    const userText = typeof rec.userText === "string" ? rec.userText.trim() : "";
    const source = rec.source === "starter" || rec.source === "manual" ? rec.source : null;
    const intentKind =
      rec.intentKind === "chat" || rec.intentKind === "task" ? rec.intentKind : null;
    const replyVariant =
      typeof rec.replyVariant === "string" &&
      VALID_LIGHT_TRIAL_REPLY_VARIANTS.has(rec.replyVariant)
        ? (rec.replyVariant as StoredSignedOutLightTrialTurn["replyVariant"])
        : null;
    const starterId =
      typeof rec.starterId === "string" && VALID_LIGHT_TRIAL_STARTER_IDS.has(rec.starterId)
        ? (rec.starterId as NonNullable<StoredSignedOutLightTrialTurn["starterId"]>)
        : undefined;
    const attachmentNames = Array.isArray(rec.attachmentNames)
      ? rec.attachmentNames.filter((name): name is string => typeof name === "string" && Boolean(name.trim()))
      : [];
    if (!id || (!userText && attachmentNames.length === 0) || !source || !intentKind || !replyVariant) {
      continue;
    }
    const offersSetup = rec.offersSetup === true ? true : undefined;
    const offersSetupPlace =
      offersSetup && (rec.offersSetupPlace === "mac" || rec.offersSetupPlace === "cloud")
        ? rec.offersSetupPlace
        : undefined;
    turns.push({
      id,
      userText,
      attachmentNames,
      source,
      ...(starterId ? { starterId } : {}),
      intentKind,
      replyVariant,
      ...(offersSetup ? { offersSetup: true } : {}),
      ...(offersSetupPlace ? { offersSetupPlace } : {}),
    });
    if (turns.length >= MAX_SIGNED_OUT_LIGHT_TRIAL_TURNS) break;
  }
  return turns;
}

export function clearSignedOutLightTrialTurns(
  options?: Pick<SignedOutDraftOptions, "storage">,
): void {
  const storage = resolveSessionStorage(options?.storage);
  if (!storage) return;
  try {
    storage.removeItem(SIGNED_OUT_LIGHT_TRIAL_STORAGE_KEY);
  } catch {
    // Ignore storage restrictions.
  }
}

function readStoredLightTrialRecord(
  storage: SignedOutDraftStorage,
  options?: Pick<SignedOutDraftOptions, "now" | "ttlMs">,
): StoredSignedOutLightTrialRecord | null {
  let raw: string | null = null;
  try {
    raw = storage.getItem(SIGNED_OUT_LIGHT_TRIAL_STORAGE_KEY);
  } catch {
    return null;
  }
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as {
      turns?: unknown;
      savedAt?: unknown;
      accountId?: unknown;
    } | null;
    const turns = sanitizeLightTrialTurns(parsed?.turns);
    const savedAt =
      typeof parsed?.savedAt === "number" && Number.isFinite(parsed.savedAt)
        ? parsed.savedAt
        : NaN;
    const accountId =
      parsed?.accountId === undefined
        ? undefined
        : typeof parsed.accountId === "string" && parsed.accountId.trim()
          ? parsed.accountId.trim()
          : null;
    const now = options?.now ?? Date.now();
    const ttlMs = options?.ttlMs ?? SIGNED_OUT_ASSISTANT_DRAFT_TTL_MS;
    const ageMs = now - savedAt;
    if (
      turns.length === 0 ||
      !Number.isFinite(savedAt) ||
      accountId === null ||
      ageMs > ttlMs ||
      ageMs < -MAX_FUTURE_CLOCK_SKEW_MS
    ) {
      clearSignedOutLightTrialTurns({ storage });
      return null;
    }
    return accountId ? { turns, savedAt, accountId } : { turns, savedAt };
  } catch {
    clearSignedOutLightTrialTurns({ storage });
    return null;
  }
}

export function writeSignedOutLightTrialTurns(
  turns: readonly StoredSignedOutLightTrialTurn[],
  options?: Pick<SignedOutDraftOptions, "storage" | "now">,
): boolean {
  const sanitized = sanitizeLightTrialTurns(turns);
  if (sanitized.length === 0) {
    clearSignedOutLightTrialTurns(options);
    return false;
  }
  const storage = resolveSessionStorage(options?.storage);
  if (!storage) return false;
  try {
    storage.setItem(
      SIGNED_OUT_LIGHT_TRIAL_STORAGE_KEY,
      JSON.stringify({ turns: sanitized, savedAt: options?.now ?? Date.now() }),
    );
    return true;
  } catch {
    clearSignedOutLightTrialTurns({ storage });
    return false;
  }
}

export function peekSignedOutLightTrialTurns(
  options?: SignedOutDraftOptions,
): StoredSignedOutLightTrialTurn[] | null {
  const storage = resolveSessionStorage(options?.storage);
  if (!storage) return null;
  const record = readStoredLightTrialRecord(storage, options);
  if (!record) return null;
  if (options?.accountId !== undefined) {
    const owner = options.accountId.trim();
    if (!owner || record.accountId !== owner) {
      clearSignedOutLightTrialTurns({ storage });
      return null;
    }
  } else if (record.accountId) {
    clearSignedOutLightTrialTurns({ storage });
    return null;
  }
  return [...record.turns];
}

export function consumeSignedOutLightTrialTurns(
  options?: SignedOutDraftOptions,
): StoredSignedOutLightTrialTurn[] | null {
  const storage = resolveSessionStorage(options?.storage);
  if (!storage) return null;
  const turns = peekSignedOutLightTrialTurns({
    storage,
    now: options?.now,
    ttlMs: options?.ttlMs,
    accountId: options?.accountId,
  });
  clearSignedOutLightTrialTurns({ storage });
  return turns;
}

export function clearPendingSignInReveal(
  options?: Pick<SignedOutDraftOptions, "storage">,
): void {
  const storage = resolveSessionStorage(options?.storage);
  if (!storage) return;
  try {
    storage.removeItem(SIGNED_OUT_SIGN_IN_REVEAL_STORAGE_KEY);
  } catch {
    // Ignore storage restrictions.
  }
}

/**
 * Records that the user initiated sign-in from the signed-out workbench so a
 * full-page OAuth redirect can still play the signed-out -> signed-in reveal
 * animations once the authenticated workbench finishes loading.
 */
export function markPendingSignInReveal(
  options?: Pick<SignedOutDraftOptions, "storage" | "now">,
): boolean {
  const storage = resolveSessionStorage(options?.storage);
  if (!storage) return false;
  try {
    storage.setItem(
      SIGNED_OUT_SIGN_IN_REVEAL_STORAGE_KEY,
      JSON.stringify({ savedAt: options?.now ?? Date.now() }),
    );
    return true;
  } catch {
    clearPendingSignInReveal({ storage });
    return false;
  }
}

function resolveLocalStorage(
  storage?: SignedOutDraftStorage | null,
): SignedOutDraftStorage | null {
  if (storage !== undefined) return storage;
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

export function hasSeenCasualChatOpening(
  options?: Pick<SignedOutDraftOptions, "storage">,
): boolean {
  const storage = resolveLocalStorage(options?.storage);
  if (!storage) return false;
  try {
    return storage.getItem(CASUAL_CHAT_SEEN_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

export function markCasualChatOpeningSeen(
  options?: Pick<SignedOutDraftOptions, "storage">,
): boolean {
  const storage = resolveLocalStorage(options?.storage);
  if (!storage) return false;
  try {
    storage.setItem(CASUAL_CHAT_SEEN_STORAGE_KEY, "1");
    return true;
  } catch {
    return false;
  }
}

function mainLightTrialPreludeKey(accountId: string): string {
  return `${MAIN_LIGHT_TRIAL_PRELUDE_STORAGE_KEY_PREFIX}${accountId.trim()}`;
}

/**
 * Persists structured light-trial turns handed off to the account's active main
 * Thread so refreshing the page keeps the onboarding prelude above real messages
 * without writing synthetic turns into backend Thread storage.
 */
export function writeMainLightTrialPrelude(
  accountId: string,
  threadId: string,
  turns: readonly StoredSignedOutLightTrialTurn[],
  options?: Pick<SignedOutDraftOptions, "storage">,
): boolean {
  const trimmedAccount = accountId.trim();
  const trimmedThread = threadId.trim();
  if (!trimmedAccount || !trimmedThread) return false;
  const sanitized = sanitizeLightTrialTurns(turns);
  if (sanitized.length === 0) return false;
  const storage = resolveLocalStorage(options?.storage);
  if (!storage) return false;
  try {
    storage.setItem(
      mainLightTrialPreludeKey(trimmedAccount),
      JSON.stringify({ threadId: trimmedThread, turns: sanitized }),
    );
    return true;
  } catch {
    return false;
  }
}

export function readMainLightTrialPrelude(
  accountId: string,
  threadId: string,
  options?: Pick<SignedOutDraftOptions, "storage">,
): StoredSignedOutLightTrialTurn[] | null {
  const trimmedAccount = accountId.trim();
  const trimmedThread = threadId.trim();
  if (!trimmedAccount || !trimmedThread) return null;
  const storage = resolveLocalStorage(options?.storage);
  if (!storage) return null;
  let raw: string | null = null;
  try {
    raw = storage.getItem(mainLightTrialPreludeKey(trimmedAccount));
  } catch {
    return null;
  }
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as {
      threadId?: unknown;
      turns?: unknown;
    } | null;
    if (typeof parsed?.threadId !== "string" || parsed.threadId.trim() !== trimmedThread) {
      return null;
    }
    const turns = sanitizeLightTrialTurns(parsed.turns);
    return turns.length > 0 ? turns : null;
  } catch {
    return null;
  }
}

export function clearMainLightTrialPrelude(
  accountId: string,
  options?: Pick<SignedOutDraftOptions, "storage">,
): void {
  const trimmedAccount = accountId.trim();
  if (!trimmedAccount) return;
  const storage = resolveLocalStorage(options?.storage);
  if (!storage) return;
  try {
    storage.removeItem(mainLightTrialPreludeKey(trimmedAccount));
  } catch {
    // Ignore storage restrictions.
  }
}

export function peekPendingSignInReveal(
  options?: Pick<SignedOutDraftOptions, "storage" | "now" | "ttlMs">,
): boolean {
  const storage = resolveSessionStorage(options?.storage);
  if (!storage) return false;
  let raw: string | null = null;
  try {
    raw = storage.getItem(SIGNED_OUT_SIGN_IN_REVEAL_STORAGE_KEY);
  } catch {
    return false;
  }
  if (!raw) return false;
  try {
    const parsed = JSON.parse(raw) as { savedAt?: unknown } | null;
    const savedAt =
      typeof parsed?.savedAt === "number" && Number.isFinite(parsed.savedAt)
        ? parsed.savedAt
        : NaN;
    const now = options?.now ?? Date.now();
    const ttlMs = options?.ttlMs ?? SIGNED_OUT_SIGN_IN_REVEAL_TTL_MS;
    const ageMs = now - savedAt;
    if (!Number.isFinite(savedAt) || ageMs > ttlMs || ageMs < -MAX_FUTURE_CLOCK_SKEW_MS) {
      clearPendingSignInReveal({ storage });
      return false;
    }
    return true;
  } catch {
    clearPendingSignInReveal({ storage });
    return false;
  }
}
