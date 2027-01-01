import {
  Fragment,
  Suspense,
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Button } from "@dokod/ui-system/components/button";
import { Spinner } from "@dokod/ui-system/components/spinner";
import { SparklesLinedIcon } from "@dokod/ui-system/icons/linear-icons";
import {
  ArrowUpRightIcon,
  PaperclipIcon,
  SuccessLinedIcon,
} from "@dokod/ui-system/icons/system-icons";
import claudeBrandSvg from "../../../shared/chat/artwork/models/claude-color.svg";
import openaiBrandSvg from "../../../shared/chat/artwork/models/openai.svg";
import { playUiSound } from "@dokod/ui-system/sound";
import { useDokodI18n } from "../../../i18n";
import { AssistantChatSetupPanel } from "./AssistantChatSetup";
import type { AssistantChatSetup } from "./useAssistantChatSetup";
import { ChatInlineChoiceButton } from "../../../shared/chat/ChatInlineChoiceButton";
import type { InlineChoiceItem } from "../../../shared/chat/inlineChoices";
import { FallbackErrorBoundary } from "../../../shared/SurfaceErrorBoundary";
import { usePaneVisibility } from "../../../shared/useVisibleSnapshot";
import {
  LIGHT_TRIAL_FOLLOW_UP_STARTER_IDS,
  formatLightTrialTopicSnippet,
  isLightTrialTopicId,
  type LightTrialConversation,
  type LightTrialFollowUpStarterId,
  type LightTrialTopicId,
  type LightTrialTurn,
} from "../domain/lightTrialConversation";
import {
  lightTrialTopicChoices,
  lightTrialTopicQuestion,
  lightTrialTopicReply,
  topicChoices,
  topicQuoteOverlay,
  useTopicQuoteDemo,
} from "./lightTrialTopics";

export type LightTrialHostReadiness =
  | "needs_install"
  | "installing"
  | "needs_auth"
  | "ready";

export const LIGHT_TRIAL_THINKING_DELAY_MS = 1000;
/** The answer to a picked topic is already written, so it comes at once. */
const LIGHT_TRIAL_TOPIC_THINKING_DELAY_MS = 300;
export const LIGHT_TRIAL_STREAM_TICK_MS = 24;
const LIGHT_TRIAL_STREAM_TARGET_TICKS = 40;
const LIGHT_TRIAL_STREAM_MIN_STEP = 2;

type LightTrialRevealPhase = "thinking" | "streaming" | "done";

interface LightTrialRevealState {
  readonly turn: LightTrialTurn | null;
  readonly phase: LightTrialRevealPhase;
  readonly visibleChars: number;
}

const settledLightTrialTurns = new WeakSet<LightTrialTurn>();

const LIGHT_TRIAL_LINK_URLS: Readonly<Record<string, string>> = {
  // Fill in the public repository URL here to make [GitHub](github) open externally.
  github: "",
};

interface LightTrialTextSegment {
  readonly text: string;
  readonly bold: boolean;
  readonly href?: string;
  readonly isLink?: boolean;
}

type LightTrialReplyBlock =
  | {
      readonly kind: "paragraph";
      readonly segments: readonly LightTrialTextSegment[];
    }
  | {
      readonly kind: "list";
      readonly items: readonly (readonly LightTrialTextSegment[])[];
    };

function resolveLightTrialHref(rawHref: string): string {
  const trimmed = rawHref.trim();
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return LIGHT_TRIAL_LINK_URLS[trimmed] ?? "";
}

function parseInlineSegments(line: string): readonly LightTrialTextSegment[] {
  const segments: LightTrialTextSegment[] = [];
  const inlinePattern = /\*\*([^*]+)\*\*|\[([^\]]+)\]\(([^)]+)\)/g;
  let lastIndex = 0;
  for (const match of line.matchAll(inlinePattern)) {
    const start = match.index ?? 0;
    if (start > lastIndex) {
      segments.push({ text: line.slice(lastIndex, start), bold: false });
    }
    if (match[1]) {
      segments.push({ text: match[1], bold: true });
    } else if (match[2] && match[3]) {
      segments.push({
        text: match[2],
        bold: false,
        href: resolveLightTrialHref(match[3]) || undefined,
        isLink: true,
      });
    }
    lastIndex = start + match[0].length;
  }
  if (lastIndex < line.length) {
    segments.push({ text: line.slice(lastIndex), bold: false });
  }
  return segments;
}

function parseLightTrialReplyBlocks(
  text: string,
): readonly LightTrialReplyBlock[] {
  const blocks: LightTrialReplyBlock[] = [];
  let listItems: (readonly LightTrialTextSegment[])[] = [];
  const flushList = () => {
    if (listItems.length > 0) {
      blocks.push({ kind: "list", items: listItems });
      listItems = [];
    }
  };
  for (const rawLine of text.split("\n")) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      flushList();
      continue;
    }
    if (trimmed.startsWith("- ")) {
      listItems.push(parseInlineSegments(trimmed.slice(2).trim()));
    } else {
      flushList();
      blocks.push({ kind: "paragraph", segments: parseInlineSegments(trimmed) });
    }
  }
  flushList();
  return blocks;
}

function countLightTrialBlockChars(
  blocks: readonly LightTrialReplyBlock[],
): number {
  let total = 0;
  for (const block of blocks) {
    if (block.kind === "paragraph") {
      for (const seg of block.segments) total += Array.from(seg.text).length;
    } else {
      for (const item of block.items) {
        for (const seg of item) total += Array.from(seg.text).length;
      }
    }
  }
  return total;
}

function renderReplySegments(
  segments: readonly LightTrialTextSegment[],
  budget: { remaining: number },
  keyPrefix: string,
): ReactNode[] {
  const nodes: ReactNode[] = [];
  for (let i = 0; i < segments.length; i += 1) {
    if (budget.remaining <= 0) break;
    const seg = segments[i]!;
    const chars = Array.from(seg.text);
    const slice =
      budget.remaining >= chars.length
        ? seg.text
        : chars.slice(0, budget.remaining).join("");
    budget.remaining -= Math.min(chars.length, budget.remaining);
    if (!slice) continue;
    nodes.push(
      seg.isLink ? (
        seg.href ? (
          <a
            key={`${keyPrefix}-s${i}`}
            className="dokod-light-trial__reply-link"
            href={seg.href}
            target="_blank"
            rel="noopener noreferrer"
          >
            {slice}
          </a>
        ) : (
          <a
            key={`${keyPrefix}-s${i}`}
            className="dokod-light-trial__reply-link"
            role="link"
            aria-disabled="true"
          >
            {slice}
          </a>
        )
      ) : seg.bold ? (
        <strong key={`${keyPrefix}-s${i}`}>{slice}</strong>
      ) : (
        <Fragment key={`${keyPrefix}-s${i}`}>{slice}</Fragment>
      ),
    );
  }
  return nodes;
}

function countSegmentChars(segments: readonly LightTrialTextSegment[]): number {
  let count = 0;
  for (const seg of segments) count += Array.from(seg.text).length;
  return count;
}

function LightTrialCasualDiagram(): ReactNode {
  const { t } = useDokodI18n();
  return (
    <div
      className="dokod-lt-diagram"
      data-testid="assistant-light-trial-casual-diagram-0"
      data-agent-annotation-exclude="true"
      aria-hidden="true"
    >
      <span className="dokod-lt-input-node">
        <span>{t("assistant.opening.trial.casualDiagrams.fanoutInput")}</span>
      </span>
      <svg className="dokod-lt-wire-svg dokod-lt-fork-svg" viewBox="0 0 22 102">
        <path className="dokod-lt-wire-base" d="M0 51 H6 C12 51 12 15 20 15" />
        <path className="dokod-lt-wire-base" d="M0 51 H20" />
        <path className="dokod-lt-wire-base" d="M6 51 C12 51 12 87 20 87" />
        <path className="dokod-lt-wire-base" d="M17 12.5 L20 15 L17 17.5" />
        <path className="dokod-lt-wire-base" d="M17 48.5 L20 51 L17 53.5" />
        <path className="dokod-lt-wire-base" d="M17 84.5 L20 87 L17 89.5" />
      </svg>
      <div className="dokod-lt-lanes">
        <div className="dokod-lt-lane">
          <span className="dokod-lt-lane-text">
            {t("assistant.opening.trial.casualDiagrams.fanoutLane1")}
          </span>
          <span className="dokod-lt-lane-meta">
            {t("assistant.opening.trial.casualDiagrams.fanoutTag1")}
          </span>
        </div>
        <div className="dokod-lt-lane">
          <span className="dokod-lt-lane-text">
            {t("assistant.opening.trial.casualDiagrams.fanoutLane2")}
          </span>
          <span className="dokod-lt-lane-meta">
            {t("assistant.opening.trial.casualDiagrams.fanoutTag2")}
          </span>
        </div>
        <div className="dokod-lt-lane">
          <span className="dokod-lt-lane-text dokod-lt-lane-text--pair">
            <span className="dokod-lt-agent-token">
              <img
                src={claudeBrandSvg}
                alt=""
                className="dokod-lt-brand-img"
              />
              <span>{t("assistant.opening.trial.casualDiagrams.fanoutLane3Left")}</span>
            </span>
            <span className="dokod-lt-arrow">→</span>
            <span className="dokod-lt-agent-token">
              <span
                className="dokod-lt-brand-mask"
                style={{
                  maskImage: `url("${openaiBrandSvg}")`,
                  WebkitMaskImage: `url("${openaiBrandSvg}")`,
                }}
              />
              <span>{t("assistant.opening.trial.casualDiagrams.fanoutLane3Right")}</span>
            </span>
          </span>
          <span className="dokod-lt-lane-meta dokod-lt-lane-meta--ok">
            {t("assistant.opening.trial.casualDiagrams.fanoutTag3")}
          </span>
        </div>
      </div>
      <svg className="dokod-lt-wire-svg dokod-lt-fork-svg" viewBox="0 0 22 102">
        <path className="dokod-lt-wire-base" d="M0 15 C10 15 10 51 16 51 H20" />
        <path className="dokod-lt-wire-base" d="M0 51 H20" />
        <path className="dokod-lt-wire-base" d="M0 87 C10 87 10 51 16 51" />
        <path className="dokod-lt-wire-base" d="M17 48.5 L20 51 L17 53.5" />
      </svg>
      <div className="dokod-lt-endpoint">
        <span className="dokod-lt-endpoint-head">
          <span>{t("assistant.opening.trial.casualDiagrams.fanoutReturnTitle")}</span>
        </span>
        <span className="dokod-lt-endpoint-sub">
          {t("assistant.opening.trial.casualDiagrams.fanoutReturnSub")}
        </span>
      </div>
    </div>
  );
}

function renderLightTrialReplyBlocks(
  blocks: readonly LightTrialReplyBlock[],
  maxVisibleChars: number,
  replyVariant: LightTrialTurn["replyVariant"],
): ReactNode {
  const budget = { remaining: maxVisibleChars };
  const nodes: ReactNode[] = [];
  const showDiagram = replyVariant === "casual-chat";
  for (let blockIdx = 0; blockIdx < blocks.length; blockIdx += 1) {
    if (budget.remaining <= 0) break;
    const block = blocks[blockIdx]!;
    if (block.kind === "paragraph") {
      const content = renderReplySegments(
        block.segments,
        budget,
        `p-${blockIdx}`,
      );
      if (content.length > 0) {
        nodes.push(
          <p key={`p-${blockIdx}`} className="dokod-light-trial__reply-text">
            {content}
          </p>,
        );
      }
    } else {
      const renderedItems: ReactNode[] = [];
      for (let itemIdx = 0; itemIdx < block.items.length; itemIdx += 1) {
        if (budget.remaining <= 0) break;
        const itemSegments = block.items[itemIdx]!;
        const diagramReady =
          showDiagram && itemIdx === 0 && budget.remaining >= countSegmentChars(itemSegments);
        const content = renderReplySegments(
          itemSegments,
          budget,
          `l-${blockIdx}-${itemIdx}`,
        );
        if (content.length > 0) {
          renderedItems.push(
            <li key={`l-${blockIdx}-${itemIdx}`}>
              <span className="dokod-light-trial__reply-item-copy">
                {content}
              </span>
              {diagramReady ? <LightTrialCasualDiagram /> : null}
            </li>,
          );
        }
      }
      if (renderedItems.length > 0) {
        nodes.push(
          <ul
            key={`ul-${blockIdx}`}
            className={
              showDiagram
                ? "dokod-light-trial__reply-list dokod-light-trial__reply-list--diagrams"
                : "dokod-light-trial__reply-list"
            }
          >
            {renderedItems}
          </ul>,
        );
      }
    }
  }
  return nodes;
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

const FOLLOW_UP_TRANSLATION_KEYS: Readonly<
  Record<LightTrialFollowUpStarterId, string>
> = {
  "github-repo": "assistant.opening.starters.githubRepo",
  "daily-briefing": "assistant.opening.starters.dailyBriefing",
};

function resolveTrialReplyText(
  turn: LightTrialTurn,
  t: (key: string, params?: Record<string, string | number>) => string,
  offersMac: boolean,
): string {
  if (turn.offersSetup) {
    const useMac = turn.offersSetupPlace
      ? turn.offersSetupPlace === "mac"
      : offersMac;
    return t(useMac ? "assistant.chatSetup.offer" : "assistant.chatSetup.offerCloud");
  }
  if (isLightTrialTopicId(turn.replyVariant)) {
    return lightTrialTopicReply(turn.replyVariant, t);
  }
  switch (turn.replyVariant) {
    case "casual-chat":
      return t("assistant.opening.trial.replies.casualChat");
    case "github-repo":
      return t("assistant.opening.trial.replies.githubRepo");
    case "github-connected":
      return t("assistant.opening.trial.replies.githubConnected");
    case "daily-briefing":
      return t("assistant.opening.trial.replies.dailyBriefing");
    case "custom-chat":
      return t("assistant.opening.trial.replies.customChat");
    case "custom-task": {
      const topic = formatLightTrialTopicSnippet(turn.userText);
      if (topic) {
        return t("assistant.opening.trial.replies.customTaskWithTopic", {
          topic,
        });
      }
      return t("assistant.opening.trial.replies.customTask");
    }
  }
}

/** The reply of a turn with the question about the topics. A ready host offers its own next steps instead. */
function resolveTurnText(
  turns: readonly LightTrialTurn[],
  index: number,
  t: (key: string, params?: Record<string, string | number>) => string,
  offersMac: boolean,
  hostReady: boolean,
): string {
  const reply = resolveTrialReplyText(turns[index]!, t, offersMac);
  if (hostReady && index === turns.length - 1) return reply;
  const question = lightTrialTopicQuestion(turns, index, t);
  return question ? `${reply}\n\n${question}` : reply;
}

/**
 * In-stream light trial exchange shown when a brand-new user with no computer
 * or installed Agent sends their first message from an empty main conversation.
 * Catches the first message with a natural, restrained reply and places a
 * lightweight setup hint strip directly underneath instead of interrupting
 * immediately with a blocking modal.
 */
export const AssistantLightTrialView = memo(function AssistantLightTrialView({
  trial,
  readiness,
  prelude = false,
  continuingTask = false,
  chatSetup,
  onConfigureAgent,
  onCompleteAgentSetup,
  onPreloadConfigure,
  onSelectFollowUpStarter,
}: {
  readonly trial: LightTrialConversation;
  readonly readiness: LightTrialHostReadiness;
  /** Read-only prelude mode shown above real messages after transitioning to the main conversation. */
  readonly prelude?: boolean;
  readonly continuingTask?: boolean;
  /** Set while the conversation itself sets the computer up; replaces the hint that leads to the computers page. */
  readonly chatSetup?: AssistantChatSetup | null;
  readonly onConfigureAgent?: () => void;
  readonly onCompleteAgentSetup?: () => void;
  readonly onPreloadConfigure?: () => void;
  readonly onSelectFollowUpStarter?: (
    prompt: string,
    starterId: LightTrialFollowUpStarterId | LightTrialTopicId,
  ) => boolean | Promise<boolean>;
}) {
  const { t } = useDokodI18n();
  const paneVisible = usePaneVisibility();
  const bottomRef = useRef<HTMLDivElement>(null);
  const mountedRef = useRef(true);
  const [pickedFollowUpId, setPickedFollowUpId] =
    useState<LightTrialFollowUpStarterId | null>(null);
  const lastTurn = trial.turns[trial.turns.length - 1] ?? null;
  const offersMac = Boolean(chatSetup?.offersMac);
  const lastReplyText = useMemo(
    () =>
      lastTurn
        ? resolveTurnText(trial.turns, trial.turns.length - 1, t, offersMac, readiness === "ready")
        : "",
    [lastTurn, offersMac, readiness, t, trial.turns],
  );
  const lastReplyTextRef = useRef(lastReplyText);
  lastReplyTextRef.current = lastReplyText;

  const [revealState, setRevealState] = useState<LightTrialRevealState>(() =>
    lastTurn && !settledLightTrialTurns.has(lastTurn)
      ? { turn: lastTurn, phase: "thinking", visibleChars: 0 }
      : { turn: lastTurn, phase: "done", visibleChars: Number.MAX_SAFE_INTEGER },
  );

  // Earlier turns always settle immediately so sending a follow-up while an
  // earlier turn is still thinking/streaming never leaves stale spinners.
  if (trial.turns.length > 1) {
    for (let i = 0; i < trial.turns.length - 1; i += 1) {
      settledLightTrialTurns.add(trial.turns[i]!);
    }
  }

  const effectiveReveal: LightTrialRevealState =
    prelude || lastTurn === null || lastTurn.settled || settledLightTrialTurns.has(lastTurn)
      ? { turn: lastTurn, phase: "done", visibleChars: Number.MAX_SAFE_INTEGER }
      : revealState.turn === lastTurn
        ? revealState
        : { turn: lastTurn, phase: "thinking", visibleChars: 0 };

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!lastTurn) return;
    if (prelude || lastTurn.settled || settledLightTrialTurns.has(lastTurn)) {
      settledLightTrialTurns.add(lastTurn);
      setRevealState({
        turn: lastTurn,
        phase: "done",
        visibleChars: Number.MAX_SAFE_INTEGER,
      });
      return;
    }

    setRevealState({ turn: lastTurn, phase: "thinking", visibleChars: 0 });
    let streamTimer: ReturnType<typeof globalThis.setInterval> | null = null;
    const thinkTimer = globalThis.setTimeout(() => {
      const initialTotal = countLightTrialBlockChars(
        parseLightTrialReplyBlocks(lastReplyTextRef.current),
      );
      if (initialTotal === 0 || prefersReducedMotion()) {
        settledLightTrialTurns.add(lastTurn);
        setRevealState({
          turn: lastTurn,
          phase: "done",
          visibleChars: initialTotal,
        });
        return;
      }

      const step = Math.max(
        LIGHT_TRIAL_STREAM_MIN_STEP,
        Math.ceil(initialTotal / LIGHT_TRIAL_STREAM_TARGET_TICKS),
      );
      let visible = Math.min(initialTotal, step);
      if (visible >= initialTotal) {
        settledLightTrialTurns.add(lastTurn);
        setRevealState({
          turn: lastTurn,
          phase: "done",
          visibleChars: initialTotal,
        });
        return;
      }

      setRevealState({ turn: lastTurn, phase: "streaming", visibleChars: visible });
      streamTimer = globalThis.setInterval(() => {
        const totalChars = countLightTrialBlockChars(
          parseLightTrialReplyBlocks(lastReplyTextRef.current),
        );
        visible = Math.min(totalChars, visible + step);
        if (visible >= totalChars) {
          if (streamTimer !== null) {
            globalThis.clearInterval(streamTimer);
            streamTimer = null;
          }
          settledLightTrialTurns.add(lastTurn);
          setRevealState({
            turn: lastTurn,
            phase: "done",
            visibleChars: totalChars,
          });
          return;
        }
        setRevealState({
          turn: lastTurn,
          phase: "streaming",
          visibleChars: visible,
        });
      }, LIGHT_TRIAL_STREAM_TICK_MS);
    }, isLightTrialTopicId(lastTurn.replyVariant)
      ? LIGHT_TRIAL_TOPIC_THINKING_DELAY_MS
      : LIGHT_TRIAL_THINKING_DELAY_MS);

    return () => {
      globalThis.clearTimeout(thinkTimer);
      if (streamTimer !== null) {
        globalThis.clearInterval(streamTimer);
      }
    };
  }, [lastTurn]);

  useEffect(() => {
    setPickedFollowUpId(null);
  }, [trial.accountId, trial.scopeKey, trial.turns.length, readiness, paneVisible]);

  useEffect(() => {
    if (prelude) return;
    const el = bottomRef.current;
    if (!el || typeof el.scrollIntoView !== "function") return;
    el.scrollIntoView({ block: "end" });
  }, [prelude, trial.turns.length, readiness, effectiveReveal.phase, chatSetup?.setup?.phase, chatSetup?.setup?.place]);

  const configuring = readiness === "installing";
  const hostReady = readiness === "ready";
  const needsAuth = readiness === "needs_auth";

  const followUpStarters = useMemo(
    () =>
      LIGHT_TRIAL_FOLLOW_UP_STARTER_IDS.map((id) => ({
        id,
        label: t(FOLLOW_UP_TRANSLATION_KEYS[id]),
      })),
    [t],
  );

  const introIndex = trial.turns.findIndex((turn) => turn.replyVariant === "casual-chat");
  const offersTopics = !prelude && !hostReady && introIndex >= 0 && Boolean(onSelectFollowUpStarter);
  const introRef = useRef<HTMLDivElement>(null);
  const latestTopicsRef = useRef<HTMLDivElement>(null);
  const topicAnchorRef = useRef<HTMLElement | null>(null);
  const [activeTopic, setActiveTopic] = useState<InlineChoiceItem | null>(null);
  const [topicResetKey, setTopicResetKey] = useState(0);
  const handleHoverTopic = useCallback(
    (item: InlineChoiceItem | null, anchor?: HTMLElement | null) => {
      topicAnchorRef.current = item ? (anchor ?? null) : null;
      setActiveTopic(item);
    },
    [],
  );
  useEffect(() => {
    if (!offersTopics) return;
    void topicChoices.preload().catch(() => undefined);
    void topicQuoteOverlay.preload().catch(() => undefined);
  }, [offersTopics]);
  const introIsLatest = offersTopics && introIndex === trial.turns.length - 1;
  useTopicQuoteDemo({
    turn: introIsLatest ? lastTurn : null,
    ready: introIsLatest && paneVisible && effectiveReveal.phase === "done",
    groupRef: latestTopicsRef,
    choice: introIsLatest ? lightTrialTopicChoices(trial.turns, introIndex, t)[0] : undefined,
    onHover: handleHoverTopic,
  });
  const handlePickTopic = (id: LightTrialTopicId, label: string) => {
    handleHoverTopic(null);
    setTopicResetKey((key) => key + 1);
    void onSelectFollowUpStarter?.(label, id);
  };

  const handleActionClick = useCallback(() => {
    if (configuring) return;
    playUiSound("tick");
    if (needsAuth) {
      onCompleteAgentSetup?.();
      return;
    }
    onConfigureAgent?.();
  }, [configuring, needsAuth, onCompleteAgentSetup, onConfigureAgent]);

  const handlePickFollowUp = useCallback(
    (id: LightTrialFollowUpStarterId, prompt: string) => {
      if (pickedFollowUpId !== null || !onSelectFollowUpStarter) return;
      setPickedFollowUpId(id);
      void Promise.resolve(onSelectFollowUpStarter(prompt, id))
        .then((accepted) => {
          if (!accepted && mountedRef.current) {
            setPickedFollowUpId(null);
          }
        })
        .catch(() => {
          if (mountedRef.current) {
            setPickedFollowUpId(null);
          }
        });
    },
    [onSelectFollowUpStarter, pickedFollowUpId],
  );

  const isFollowUpExiting = pickedFollowUpId !== null;
  const hintText = hostReady
    ? continuingTask
      ? t("assistant.opening.trial.continuingHintText")
      : t("assistant.opening.trial.readyHintText")
    : needsAuth
      ? t("assistant.opening.trial.needsAuthHintText")
      : t("assistant.opening.trial.setupHintText");
  const actionLabel = configuring
    ? t("assistant.opening.trial.configuringAction")
    : needsAuth
      ? t("assistant.opening.trial.completeSetupAction")
      : t("assistant.opening.trial.configureAction");

  return (
    <div
      className="dokod-light-trial"
      role={prelude ? undefined : "log"}
      aria-live={prelude ? undefined : "polite"}
      data-prelude={prelude ? "true" : undefined}
      data-testid={prelude ? "assistant-light-trial-prelude" : "assistant-light-trial"}
    >
      {trial.turns.map((turn, index) => {
        const isLast = index === trial.turns.length - 1;
        const replyText = resolveTurnText(trial.turns, index, t, offersMac, hostReady);
        const topics = offersTopics ? lightTrialTopicChoices(trial.turns, index, t) : [];
        const replyBlocks = parseLightTrialReplyBlocks(replyText);
        const turnPhase: LightTrialRevealPhase = isLast
          ? effectiveReveal.phase
          : "done";
        const isThinking = turnPhase === "thinking";
        const isStreaming = turnPhase === "streaming";
        const maxVisibleChars = isStreaming
          ? effectiveReveal.visibleChars
          : Number.MAX_SAFE_INTEGER;
        const thinkingLabel = t("assistant.conversation.processing");
        return (
          <div
            key={turn.id}
            className="dokod-light-trial__turn"
            data-testid={`assistant-light-trial-turn-${index}`}
            data-intent-kind={turn.intentKind}
          >
            <div className="dokod-light-trial__user-row">
              <div
                className="dokod-light-trial__user-bubble"
                data-testid="assistant-light-trial-user-message"
              >
                {turn.userText ? (
                  <p className="dokod-light-trial__user-text">{turn.userText}</p>
                ) : null}
                {turn.attachmentNames.length > 0 ? (
                  <div className="dokod-light-trial__attachments">
                    {turn.attachmentNames.map((name, attIdx) => (
                      <span
                        key={`${turn.id}-att-${attIdx}`}
                        className="dokod-light-trial__attachment-chip"
                      >
                        <PaperclipIcon size={11} aria-hidden />
                        <span className="dokod-light-trial__attachment-name">
                          {name}
                        </span>
                      </span>
                    ))}
                  </div>
                ) : null}
              </div>
            </div>

            <div className="dokod-light-trial__assistant-row">
              <div className="dokod-light-trial__body">
                {isThinking ? (
                  <div
                    role="status"
                    aria-label={thinkingLabel}
                    className="thread-processing dokod-light-trial__thinking inline-flex min-w-0 max-w-full items-center gap-2"
                    data-testid="assistant-light-trial-thinking"
                  >
                    <span
                      className="agent-processing-typing-bubble"
                      aria-hidden="true"
                    >
                      <span />
                      <span />
                      <span />
                    </span>
                    <p className="chat-activity-status">
                      <span className="chat-activity-status__text">
                        {thinkingLabel}
                      </span>
                    </p>
                  </div>
                ) : (
                  <div className="dokod-light-trial__bubble">
                    <div
                      ref={index === introIndex ? introRef : undefined}
                      className="dokod-light-trial__reply-content"
                      data-testid="assistant-light-trial-reply"
                      data-streaming={isStreaming ? "true" : undefined}
                    >
                      {renderLightTrialReplyBlocks(replyBlocks, maxVisibleChars, turn.replyVariant)}
                      {offersTopics && index === introIndex ? (
                        <FallbackErrorBoundary fallback={null}>
                          <Suspense fallback={null}>
                            <topicQuoteOverlay.Component
                              hostRef={introRef}
                              anchorRef={topicAnchorRef}
                              activeQuote={activeTopic?.quote ?? null}
                              activeChoice={activeTopic?.label ?? null}
                              syncKey={trial.turns.length}
                              resetKey={topicResetKey}
                            />
                          </Suspense>
                        </FallbackErrorBoundary>
                      ) : null}
                    </div>

                    {topics.length > 0 && turnPhase === "done" ? (
                      <div
                        ref={isLast ? latestTopicsRef : undefined}
                        data-testid={isLast ? "assistant-light-trial-topics" : undefined}
                      >
                        <FallbackErrorBoundary fallback={null}>
                          <Suspense fallback={null}>
                            <topicChoices.Component
                              choices={topics.map((topic) => topic.label)}
                              choiceItems={topics}
                              dismissed={!isLast}
                              waitForPointerMove
                              onHoverChoice={handleHoverTopic}
                              onSelectChoice={(label) => {
                                const topic = topics.find((item) => item.label === label);
                                if (topic) handlePickTopic(topic.id, label);
                              }}
                            />
                          </Suspense>
                        </FallbackErrorBoundary>
                      </div>
                    ) : null}

                    {!prelude && isLast && turnPhase === "done" && chatSetup ? (
                      <AssistantChatSetupPanel key={turn.id} setup={chatSetup} turn={turn} />
                    ) : !prelude && isLast && turnPhase === "done" ? (
                      <div
                        className="dokod-light-trial-hint"
                        role="status"
                        data-testid="assistant-light-trial-hint"
                        data-readiness={readiness}
                        data-ready={hostReady ? "true" : undefined}
                      >
                        <div className="dokod-light-trial-hint__lead">
                          {hostReady ? (
                            <SuccessLinedIcon
                              size={14}
                              aria-hidden
                              className="dokod-light-trial-hint__icon dokod-light-trial-hint__icon--ready"
                            />
                          ) : (
                            <SparklesLinedIcon
                              size={14}
                              aria-hidden
                              className="dokod-light-trial-hint__icon dokod-light-trial-hint__icon--info"
                            />
                          )}
                          <span className="dokod-light-trial-hint__text">
                            {hintText}
                          </span>
                        </div>
                        {!hostReady ? (
                          <div className="dokod-light-trial-hint__actions">
                            <Button
                              type="button"
                              variant={configuring ? "outline" : "default"}
                              size="xs"
                              className="dokod-light-trial-hint__action"
                              data-testid={
                                needsAuth
                                  ? "assistant-light-trial-complete-setup"
                                  : "assistant-light-trial-configure"
                              }
                              disabled={configuring}
                              aria-busy={configuring || undefined}
                              onMouseEnter={
                                needsAuth ? undefined : onPreloadConfigure
                              }
                              onFocus={needsAuth ? undefined : onPreloadConfigure}
                              onPointerDown={
                                needsAuth ? undefined : onPreloadConfigure
                              }
                              onClick={handleActionClick}
                            >
                              {configuring ? <Spinner size={12} /> : null}
                              <span className="dokod-light-trial-hint__action-label">
                                {actionLabel}
                              </span>
                              {configuring ? null : (
                                <ArrowUpRightIcon size={11} aria-hidden />
                              )}
                            </Button>
                          </div>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                )}

                {!prelude &&
                isLast &&
                turnPhase === "done" &&
                hostReady &&
                !chatSetup &&
                !continuingTask &&
                onSelectFollowUpStarter ? (
                  <div
                    className="chat-inline-choices-wrap dokod-light-trial__followups"
                    data-exiting={isFollowUpExiting ? "true" : undefined}
                    aria-hidden={isFollowUpExiting || undefined}
                  >
                    <div
                      className="chat-inline-choices"
                      role="group"
                      aria-label={t("assistant.opening.trial.followUpAria")}
                      data-testid="assistant-light-trial-followups"
                    >
                      {followUpStarters.map(({ id, label }, index) => (
                        <ChatInlineChoiceButton
                          key={id}
                          index={index}
                          label={label}
                          data-testid={`assistant-light-trial-followup-${id}`}
                          picked={pickedFollowUpId === id}
                          dismissed={isFollowUpExiting && pickedFollowUpId !== id}
                          onClick={() => handlePickFollowUp(id, label)}
                        />
                      ))}
                    </div>
                  </div>
                ) : null}
              </div>
            </div>
          </div>
        );
      })}
      <div ref={bottomRef} aria-hidden="true" />
    </div>
  );
});
