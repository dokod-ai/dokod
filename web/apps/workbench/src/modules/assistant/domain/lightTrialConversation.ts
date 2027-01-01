export const EMPTY_OPENING_STARTER_IDS = [
  "casual-chat",
  "setup-agent",
] as const;

export type EmptyOpeningStarterId = (typeof EMPTY_OPENING_STARTER_IDS)[number];

export const LIGHT_TRIAL_FOLLOW_UP_STARTER_IDS = [
  "github-repo",
  "daily-briefing",
] as const;

export type LightTrialFollowUpStarterId =
  (typeof LIGHT_TRIAL_FOLLOW_UP_STARTER_IDS)[number];

/** What a new user may ask about after the introduction, in the order of its paragraphs. */
export const LIGHT_TRIAL_TOPIC_IDS = [
  "topic-parallel",
  "topic-keep-running",
  "topic-any-computer",
  "topic-save-cost",
] as const;

export type LightTrialTopicId = (typeof LIGHT_TRIAL_TOPIC_IDS)[number];

export type LightTrialStarterId =
  | EmptyOpeningStarterId
  | LightTrialFollowUpStarterId
  | LightTrialTopicId;

export type LightTrialIntentKind = "chat" | "task";

export type LightTrialReplyVariant =
  | "casual-chat"
  | "github-repo"
  | "github-connected"
  | "daily-briefing"
  | "custom-chat"
  | "custom-task"
  | LightTrialTopicId;

export interface LightTrialDraftBinding {
  readonly routerId: string;
  readonly threadId?: string;
  readonly revision: number;
  readonly text: string;
  readonly attachmentIds: readonly string[];
  readonly attachmentFiles?: readonly (File | undefined)[];
}

export interface LightTrialTurn {
  readonly id: string;
  readonly userText: string;
  readonly attachmentNames: readonly string[];
  readonly source: "starter" | "manual";
  readonly starterId?: LightTrialStarterId;
  readonly draftBinding?: LightTrialDraftBinding;
  readonly intentKind: LightTrialIntentKind;
  readonly replyVariant: LightTrialReplyVariant;
  /** The reply only asks whether to set a computer up. */
  readonly offersSetup?: boolean;
  /** Whether the setup offer copy mentioned a Mac or Cloud Computer, preserved in read-only preludes. */
  readonly offersSetupPlace?: "mac" | "cloud";
  /** Pre-settled turn (e.g. restored across sign-in) skips thinking/streaming replay. */
  readonly settled?: boolean;
}

export interface LightTrialConversation {
  readonly accountId: string;
  readonly scopeKey: string;
  readonly routerId: string;
  readonly turns: readonly LightTrialTurn[];
}

export interface HandedOffLightTrial {
  readonly accountId: string;
  /** Target main Thread ID once created; empty while InitialDraftProgress is in flight. */
  readonly threadId: string;
  readonly turns: readonly LightTrialTurn[];
}

/**
 * Freezes active light-trial turns into a read-only prelude carried over into
 * the real main conversation. When auto-continuation (e.g. chat setup) submits
 * the exact text of setup-offer turns (single or newline-joined multi-turn),
 * those duplicated setup-offer turns are dropped so the user does not see the
 * same prompt twice in a row.
 */
export function buildHandedOffLightTrialTurns(
  turns: readonly LightTrialTurn[],
  dedupeTrailingUserText?: string,
): readonly LightTrialTurn[] {
  const trimmed = dedupeTrailingUserText?.trim() ?? "";
  let list = turns;
  if (trimmed && list.length > 0) {
    const tailStart = list.findLastIndex((turn) => turn.draftBinding) + 1;
    const tailRequests = list
      .slice(tailStart)
      .filter(
        (turn) =>
          turn.intentKind === "task" &&
          turn.starterId !== "setup-agent" &&
          Boolean(turn.userText.trim()),
      );
    const allOfferRequests = list.filter(
      (turn) =>
        turn.offersSetup &&
        turn.intentKind === "task" &&
        turn.starterId !== "setup-agent" &&
        Boolean(turn.userText.trim()),
    );
    const joinRequestText = (items: readonly LightTrialTurn[]) =>
      items.map((turn) => turn.userText.trim()).join("\n");

    let dropped: Set<LightTrialTurn> | null = null;
    if (
      tailRequests.length > 0 &&
      tailRequests.every((turn) => turn.offersSetup) &&
      joinRequestText(tailRequests) === trimmed
    ) {
      dropped = new Set(tailRequests);
    } else if (
      allOfferRequests.length > 0 &&
      joinRequestText(allOfferRequests) === trimmed
    ) {
      dropped = new Set(allOfferRequests);
    } else {
      const last = list[list.length - 1]!;
      if (last.offersSetup && last.userText.trim() === trimmed) {
        dropped = new Set([last]);
      }
    }
    if (dropped) {
      list = list.filter((turn) => !dropped.has(turn));
    }
  }
  return list.map((turn) => ({
    id: turn.id,
    userText: turn.userText,
    attachmentNames: turn.attachmentNames,
    source: turn.source,
    ...(turn.starterId ? { starterId: turn.starterId } : {}),
    intentKind: turn.intentKind,
    replyVariant: turn.replyVariant,
    ...(turn.offersSetup ? { offersSetup: true } : {}),
    ...(turn.offersSetup && turn.offersSetupPlace
      ? { offersSetupPlace: turn.offersSetupPlace }
      : {}),
    settled: true,
  }));
}

export type LightTrialContinuation =
  | { readonly mode: "none" }
  | {
      readonly mode: "composer-draft";
      readonly routerId: string;
      readonly binding: LightTrialDraftBinding;
    }
  | { readonly mode: "text"; readonly routerId: string; readonly text: string };

export interface LightTrialInstallDialogOptions {
  readonly routerId?: string;
  readonly starterText?: string;
  readonly skipContinuation?: boolean;
  readonly draftBinding?: LightTrialDraftBinding;
}

const MAX_LIGHT_TRIAL_TOPIC_CHARS = 36;

// Matches explicit substantive task cues while avoiding false positives on
// capability questions such as "你能帮我做什么" / "你能幫我做什麼".
const SUBSTANTIVE_TASK_CUE_RE =
  /https?:\/\/|\b[a-z0-9_.-]+\/[a-z0-9_.-]+\b|\b(?:github|repo|repository|pr|pull\s+request|issue|bug|fix|debug|review|build|create|setup|set\s+up|schedule|connect|inspect|analyze|analyse|search|write|edit|run|deploy|summarize|summarise|report|briefing|automation|task|test|tests|code)\b|仓库|儲存庫|代码|程式碼|修复|修復|排查|评审|評審|定时|定時|排程|简报|簡報|任务|任務|调研|調研|分析|总结|總結|汇总|彙整|连接|連接|帮我(?:做(?!什[么麼])|查|改|写|建|连|看|修|跑|定|整理|总结|分析|排查)|幫我(?:做(?!什[么麼])|查|改|寫|建|連|看|修|跑|定|整理|總結|分析|排查)/i;

const OPTIONAL_ADDRESSEE_SUFFIX =
  "(?:[\\s,，、!！]*(?:doko(?:酱|醬)?|助手|assistant))?";

const PURE_GREETING_OR_ACK_RE = new RegExp(
  `^(?:` +
    `你好(?:呀|啊|吗|嘛)?|您好|嗨+|哈喽|哈嘍|哈罗|哈囉|在吗|在嗎|早安|早上好|下午好|晚上好|` +
    `谢谢(?:你|啦|呀)?|謝謝(?:你|啦|呀)?|多谢|多謝|感谢|感謝|好的|好呀|好哒|好噠|明白(?:了)?|知道了|了解了|收到|没问题|沒問題|` +
    `hi+|hello+|hey+|yo+|howdy|good\\s+(?:morning|afternoon|evening)|` +
    `thanks?(?:\\s+you)?|thank\\s+you|thx|ok(?:ay)?|got\\s+it|sounds\\s+good|` +
    `bonjour|salut|merci|hallo|danke|hola|gracias|ciao|grazie|ol[áa]|obrigad[oa]|` +
    `привет|здравствуйте|спасибо|merhaba|teşekkür(?:ler| ederim)?|` +
    `こんにちは|おはよう|ありがとう(?:ございます)?|안녕하세요|감사합니다|고마워(?:요)?` +
    `)${OPTIONAL_ADDRESSEE_SUFFIX}$`,
  "i",
);

const CAPABILITY_CHAT_RE =
  /你能(?:帮我|幫我)?(?:做|干|幹)(?:什[么麼]|啥)|你可以(?:帮我|幫我)?(?:做|干|幹)(?:什[么麼]|啥)|你有(?:什[么麼]|啥)(?:功能|能力|用处|用處)|你是(?:谁|誰)|介绍(?:一下)?你(?:自己)?|介紹(?:一下)?你(?:自己)?|随便聊聊|隨便聊聊|先聊聊|聊聊天|what\s+can\s+you\s+(?:do|help(?:\s+me)?\s+with)|who\s+are\s+you|what\s+are\s+you|introduce\s+yourself|just\s+chat(?:ting)?|let'?s\s+chat|discutons\s+un\s+peu|en\s+quoi\s+pouvez-vous\s+m['’]aider|einfach\s+mal\s+plaudern|wobei\s+kannst\s+du\s+(?:mir\s+)?helfen|charlemos\s+un\s+poco|en\s+qu[ée]\s+puedes\s+ayudarme|chiacchieriamo\s+un\s+po['’]|in\s+cosa\s+puoi\s+aiutarmi|bater\s+um\s+papo|em\s+que\s+voc[êe]\s+pode\s+me\s+ajudar|просто\s+пообщаемся|с\s+чем\s+(?:вы\s+можете|ты\s+можешь)\s+помочь|biraz\s+sohbet\s+edelim|nelerde\s+yard[ıi]mc[ıi]\s+olabilirsin|気軽に話してみよう|どんなことを手伝って|何ができ|가볍게\s*이야기해|어떤\s*걸\s*도와줄/i;

export function canStartLightTrial(input: {
  readonly isMainConversation: boolean;
  readonly hasAgentState: boolean;
  readonly hasStartedConversation: boolean;
  readonly historyKnown: boolean;
  readonly historicalTaskCount: number;
  readonly hasRetainedSetupState?: boolean;
  readonly threadPhase?: string;
}): boolean {
  if (!input.isMainConversation || !input.hasAgentState) return false;
  if (input.hasStartedConversation || input.hasRetainedSetupState) return false;
  if (!input.historyKnown || input.historicalTaskCount > 0) return false;
  if (input.threadPhase !== undefined && input.threadPhase !== "ready") return false;
  return true;
}

export function isLightTrialTopicId(id: string | undefined): id is LightTrialTopicId {
  return LIGHT_TRIAL_TOPIC_IDS.some((topicId) => topicId === id);
}

/** The topics offered below a turn: those not picked up to then, after the introduction or another topic only. */
export function lightTrialTopicsAfter(
  turns: readonly LightTrialTurn[],
  index: number,
): readonly LightTrialTopicId[] {
  const variant = turns[index]?.replyVariant;
  if (variant !== "casual-chat" && !isLightTrialTopicId(variant)) return [];
  const picked = new Set(turns.slice(0, index + 1).map((turn) => turn.replyVariant));
  if (!picked.has("casual-chat")) return [];
  return LIGHT_TRIAL_TOPIC_IDS.filter((id) => !picked.has(id));
}

export function classifyLightTrialIntent(input: {
  readonly text: string;
  readonly starterId?: LightTrialStarterId;
  readonly hasAttachments?: boolean;
}): {
  readonly intentKind: LightTrialIntentKind;
  readonly replyVariant: LightTrialReplyVariant;
} {
  if (input.starterId === "casual-chat") {
    return { intentKind: "chat", replyVariant: "casual-chat" };
  }
  if (isLightTrialTopicId(input.starterId)) {
    return { intentKind: "chat", replyVariant: input.starterId };
  }
  if (input.starterId === "github-repo") {
    return { intentKind: "task", replyVariant: "github-repo" };
  }
  if (input.starterId === "daily-briefing") {
    return { intentKind: "task", replyVariant: "daily-briefing" };
  }
  if (input.hasAttachments) {
    return { intentKind: "task", replyVariant: "custom-task" };
  }

  const normalized = input.text
    .trim()
    .replace(/\s+/g, " ")
    .replace(/^[.,!?;:，。！？；：~～\s]+|[.,!?;:，。！？；：~～\s]+$/g, "");

  if (
    normalized &&
    !SUBSTANTIVE_TASK_CUE_RE.test(normalized) &&
    (PURE_GREETING_OR_ACK_RE.test(normalized) || CAPABILITY_CHAT_RE.test(normalized))
  ) {
    return { intentKind: "chat", replyVariant: "custom-chat" };
  }

  return { intentKind: "task", replyVariant: "custom-task" };
}

export function formatLightTrialTopicSnippet(text: string): string {
  const compact = text.trim().replace(/\s+/g, " ");
  if (!compact) return "";
  const chars = Array.from(compact);
  if (chars.length <= MAX_LIGHT_TRIAL_TOPIC_CHARS) return compact;
  return `${chars.slice(0, MAX_LIGHT_TRIAL_TOPIC_CHARS).join("").trimEnd()}…`;
}

export function matchesLightTrialDraftBinding(
  binding: LightTrialDraftBinding | undefined,
  current: LightTrialDraftBinding | null | undefined,
): boolean {
  if (!binding || !current) return false;
  if (binding.routerId !== current.routerId) return false;
  if (binding.threadId !== undefined && binding.threadId !== current.threadId) {
    return false;
  }
  if (binding.revision !== current.revision) return false;
  if (binding.text !== current.text) return false;
  if (binding.attachmentIds.length !== current.attachmentIds.length) return false;
  for (let i = 0; i < binding.attachmentIds.length; i += 1) {
    if (binding.attachmentIds[i] !== current.attachmentIds[i]) return false;
  }
  if (binding.attachmentFiles) {
    if (
      !current.attachmentFiles ||
      binding.attachmentFiles.length !== current.attachmentFiles.length
    ) {
      return false;
    }
    for (let i = 0; i < binding.attachmentFiles.length; i += 1) {
      if (
        !binding.attachmentFiles[i] ||
        binding.attachmentFiles[i] !== current.attachmentFiles[i]
      ) {
        return false;
      }
    }
  }
  return true;
}

export function appendLightTrialTurn(
  current: LightTrialConversation | null,
  input: {
    readonly id: string;
    readonly accountId: string;
    readonly scopeKey: string;
    readonly routerId: string;
    readonly userText: string;
    readonly attachmentNames?: readonly string[];
    readonly source: "starter" | "manual";
    readonly starterId?: LightTrialStarterId;
    readonly replyVariant?: LightTrialReplyVariant;
    readonly draftBinding?: LightTrialDraftBinding;
    /** A request is answered by offering to set a computer up. */
    readonly offerSetup?: boolean;
    readonly offersSetupPlace?: "mac" | "cloud";
  },
): LightTrialConversation {
  const attachmentNames = input.attachmentNames ?? [];
  const hasAttachments =
    attachmentNames.length > 0 || (input.draftBinding?.attachmentIds.length ?? 0) > 0;
  const classified = classifyLightTrialIntent({
    text: input.userText,
    starterId: input.starterId,
    hasAttachments,
  });
  const offersSetup = Boolean(input.offerSetup && classified.intentKind === "task");
  const turn: LightTrialTurn = {
    id: input.id,
    userText: input.userText.trim(),
    attachmentNames,
    source: input.source,
    ...(input.starterId ? { starterId: input.starterId } : {}),
    ...(input.draftBinding ? { draftBinding: input.draftBinding } : {}),
    intentKind: classified.intentKind,
    replyVariant: input.replyVariant ?? classified.replyVariant,
    ...(offersSetup ? { offersSetup: true } : {}),
    ...(offersSetup && input.offersSetupPlace
      ? { offersSetupPlace: input.offersSetupPlace }
      : {}),
  };
  const sameScope =
    current !== null &&
    current.accountId === input.accountId &&
    current.scopeKey === input.scopeKey;
  return {
    accountId: input.accountId,
    scopeKey: input.scopeKey,
    routerId: input.routerId,
    turns: sameScope ? [...current.turns, turn] : [turn],
  };
}

/**
 * Resolves what, if anything, should auto-continue once a computer & Agent
 * finish installing after a light-trial exchange:
 * - Only inspects the latest turn — sending a casual chat turn never implicitly
 *   resurrects an older task turn from earlier in the preview.
 * - Latest manual turn with a draft binding (attachments) -> continues the live
 *   composer draft ONLY when the current draft still matches the exact bound
 *   revision, text, target, and attachment identity; any subsequent edit
 *   invalidates auto-continuation so unsubmitted drafts are never sent.
 * - Latest substantive text turn -> carries over its exact text via `starterText`
 *   without touching unrelated composer drafts or attachments.
 * - Pure casual chat -> never fake-dispatches a background task or hijacks a draft.
 */
export function resolveLightTrialContinuation(
  trial: LightTrialConversation | null,
  currentDraft?: LightTrialDraftBinding | null,
): LightTrialContinuation {
  if (!trial || trial.turns.length === 0) {
    return { mode: "none" };
  }
  const latest = trial.turns[trial.turns.length - 1]!;
  if (latest.intentKind !== "task") {
    return { mode: "none" };
  }
  if (latest.source === "manual" && latest.draftBinding) {
    if (matchesLightTrialDraftBinding(latest.draftBinding, currentDraft)) {
      return {
        mode: "composer-draft",
        routerId: trial.routerId,
        binding: latest.draftBinding,
      };
    }
    return { mode: "none" };
  }
  if (latest.userText) {
    return { mode: "text", routerId: trial.routerId, text: latest.userText };
  }
  return { mode: "none" };
}

/**
 * What the user asked to be done in text so far; none of it was sent. A message with files stays in the composer
 * together with everything asked for before it, so only later messages count.
 */
export function lightTrialRequestText(trial: LightTrialConversation | null): string {
  const turns = trial?.turns ?? [];
  return turns
    .slice(turns.findLastIndex((turn) => turn.draftBinding) + 1)
    .filter((turn) => turn.intentKind === "task" && turn.starterId !== "setup-agent")
    .map((turn) => turn.userText)
    .filter(Boolean)
    .join("\n");
}

/**
 * What the conversation's setup sends once the Agent can run: the composer draft of the last message with files while
 * it is unchanged, otherwise everything asked for in text. A later question never drops an earlier request.
 */
export function resolveChatSetupRequest(
  trial: LightTrialConversation | null,
  currentDraft: LightTrialDraftBinding | null,
): { readonly text: string; readonly options: LightTrialInstallDialogOptions } {
  const bound = trial?.turns.findLast((turn) => turn.draftBinding)?.draftBinding;
  if (trial && bound && matchesLightTrialDraftBinding(bound, currentDraft)) {
    return { text: bound.text, options: { routerId: trial.routerId, draftBinding: bound } };
  }
  const text = lightTrialRequestText(trial);
  return trial && text
    ? { text, options: { routerId: trial.routerId, starterText: text } }
    : { text: "", options: { skipContinuation: true } };
}

export function lightTrialContinuationToDialogOptions(
  continuation: LightTrialContinuation,
): LightTrialInstallDialogOptions {
  if (continuation.mode === "none") {
    return { skipContinuation: true };
  }
  if (continuation.mode === "text") {
    return {
      routerId: continuation.routerId,
      starterText: continuation.text,
    };
  }
  return {
    routerId: continuation.routerId,
    draftBinding: continuation.binding,
  };
}
