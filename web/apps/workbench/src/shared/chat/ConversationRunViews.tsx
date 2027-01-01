import {
  memo,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from "react";
import { proxy } from "valtio/vanilla";
import { Button } from "@dokod/ui-system/components/button";
import { RollingText } from "@dokod/ui-system/components/rolling-number";
import { Spinner } from "@dokod/ui-system/components/spinner";
import { playUiSound } from "@dokod/ui-system/sound";
import {
  ArrowRightIcon,
  ChevronDownIcon,
  SuccessLinedIcon,
  TaskIcon,
  TodoLinedIcon,
} from "@dokod/ui-system/icons/system-icons";
import { useDokodI18n, type DokodTranslateFn } from "../../i18n";
import { accountPlanStore } from "../planUpgrade";
import { QuickTooltip } from "../QuickTooltip";
import { useVisibleInterval } from "../useVisibleInterval";
import { usePaneSnapshot } from "../useVisibleSnapshot";
import { AgentMessageMarkdown } from "./ChatMarkdown";
import {
  conversationMessageText,
  isAssistantCommentary,
  isBackgroundReport,
  isCompactSlashCommandText,
  isCompactionMessage,
  isRestartContinuation,
  type DokodTranscriptMessage,
  type TranscriptRun,
} from "./conversation";
import {
  ConversationMessagesConfigContext,
  LocalComputerRemedyContext,
  RunFooterContext,
  failureResetsAt,
  type Attachment,
  type ConversationMessagesProps,
} from "./ConversationMessagesContext";
import { cwdChangeNotice } from "./cwdChangeNotice";
import { runFailureNotice } from "./failure";
import { runFailureTone } from "./failureKeys";
import { LiveWorkStatusLabel, useLiveWorkStatusTransition } from "./LiveWorkStatusLabel";
import { stripMarkdownForPlainText } from "./textPreview";
import {
  describeRunningActivity,
  ToolGroup,
  ToolGroupReasoningItem,
  ToolResult,
  WorkLogKindIcon,
  type ChatAvatarActivity,
} from "./ToolResult";
import { liveThoughtPreview, summarizeWorkGroup, type WorkLogIconKind } from "./workLogSummary";

const messageAnchors = new WeakMap<DokodTranscriptMessage, "memory" | "reply" | "other">();

export function indexRunMessages(messages: readonly DokodTranscriptMessage[]) {
  const lastReply = new Map<string, string>(),
    lastReplyIndex = new Map<string, number>(),
    last = new Map<string, number>(),
    firstReply = new Map<string, number>();
  messages.forEach((m, i) => {
    let anchor = messageAnchors.get(m);
    if (!anchor) {
      anchor = isMemorySync(m) ? "memory"
        : m.revealed ? "other"
        : (m.role === "assistant" && !m.child && m.kind === "text" && !isSystemNoticeMessage(m) && !isAssistantCommentary(m)) ||
            (m.kind === "reference" && m.reference?.refKind === "router_reply")
          ? "reply" : "other";
      messageAnchors.set(m, anchor);
    }
    if (anchor === "memory" || !m.runId) return;
    last.set(m.runId, i);
    if (anchor === "reply") {
      if (!firstReply.has(m.runId)) firstReply.set(m.runId, i);
      lastReply.set(m.runId, m.id);
      lastReplyIndex.set(m.runId, i);
    }
  });
  return { lastReply, lastReplyIndex, firstReply, last };
}

export function runLayout(
  messages: readonly DokodTranscriptMessage[],
  anchors: ReturnType<typeof indexRunMessages>,
  runs: Map<string, TranscriptRun>,
  runAttachments: ConversationMessagesProps["runAttachments"],
  previousInReply: ReadonlyMap<number, Attachment[]>,
  pendingBeforeReplyRunId?: string,
  historyFocused = false,
) {
  const { lastReply, lastReplyIndex, firstReply, last } = anchors;
  const at = new Map<number, Attachment[]>(),
    before = new Map<number, Attachment[]>(),
    beforeActivity: Attachment[] = [],
    indices = new Map<string, number>();
  let nonMemoryPrefixOrdinals: number[] | null = null;
  let nonMemoryPrefixOrdinalIndices: number[] | null = null;
  const findFirstNonMemoryAfterOrdinal = (ordinal: number): number => {
    if (nonMemoryPrefixOrdinals === null || nonMemoryPrefixOrdinalIndices === null) {
      nonMemoryPrefixOrdinals = [];
      nonMemoryPrefixOrdinalIndices = [];
      let runningMax = -Infinity;
      for (let i = 0; i < messages.length; i += 1) {
        const m = messages[i]!;
        if (isMemorySync(m)) continue;
        const ord = Number(m.ordinal);
        if (Number.isFinite(ord) && ord > 0 && ord > runningMax) {
          runningMax = ord;
          nonMemoryPrefixOrdinals.push(ord);
          nonMemoryPrefixOrdinalIndices.push(i);
        }
      }
    }
    let lo = 0;
    let hi = nonMemoryPrefixOrdinals.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (nonMemoryPrefixOrdinals[mid]! > ordinal) {
        hi = mid;
      } else {
        lo = mid + 1;
      }
    }
    return lo < nonMemoryPrefixOrdinalIndices.length ? nonMemoryPrefixOrdinalIndices[lo]! : -1;
  };
  for (const a of runAttachments ?? []) {
    const end = a.anchorRunId ? last.get(a.anchorRunId) : undefined;
    const anchorOrdinal =
      a.anchorOrdinal !== undefined && Number.isFinite(a.anchorOrdinal) && a.anchorOrdinal >= 0
        ? a.anchorOrdinal
        : undefined;
    const ahead =
      a.placement === "before-reply" && a.anchorRunId
        ? firstReply.get(a.anchorRunId)
        : undefined;
    if (
      a.placement === "before-reply" &&
      a.anchorRunId &&
      a.anchorRunId === pendingBeforeReplyRunId &&
      ahead === undefined &&
      (end === undefined || end === messages.length - 1)
    ) {
      beforeActivity.push(a);
      indices.set(a.id, messages.length);
      continue;
    }
    if (anchorOrdinal !== undefined) {
      const next = findFirstNonMemoryAfterOrdinal(anchorOrdinal);
      if (next >= 0) {
        const list = before.get(next) ?? [];
        list.push(a);
        before.set(next, list);
        indices.set(a.id, next);
      } else {
        const list = at.get(messages.length) ?? [];
        list.push(a);
        at.set(messages.length, list);
        indices.set(a.id, messages.length);
      }
      continue;
    }
    const inReply =
      a.placement === "in-reply" && a.anchorRunId
        ? lastReplyIndex.get(a.anchorRunId)
        : undefined;
    const anchoredIndex = ahead ?? inReply ?? end;
    if (anchoredIndex !== undefined) {
      const group = ahead !== undefined ? before : at;
      const list = group.get(anchoredIndex) ?? [];
      list.push(a);
      group.set(anchoredIndex, list);
      indices.set(a.id, anchoredIndex);
      continue;
    }
    const isExplicitLiveUnanchored = !historyFocused && !a.anchorRunId;
    const isActiveUnsettledRun = Boolean(
      !historyFocused &&
        a.anchorRunId &&
        ACTIVE_RUN_STATES.has(runs.get(a.anchorRunId)?.state ?? ""),
    );
    const allowTrailing =
      a.missingAnchorBehavior !== "hide" &&
      (isExplicitLiveUnanchored ||
        isActiveUnsettledRun ||
        (!historyFocused && a.missingAnchorBehavior === "trailing"));
    if (!allowTrailing) {
      continue;
    }
    const list = at.get(messages.length) ?? [];
    list.push(a);
    at.set(messages.length, list);
    indices.set(a.id, messages.length);
  }
  const inReplyAt = new Map<number, Attachment[]>(),
    nonInReplyAt = new Map<number, Attachment[]>();
  for (const [idx, list] of at) {
    const inReplyList: Attachment[] = [];
    const restList: Attachment[] = [];
    for (const item of list) {
      if (item.placement === "in-reply") inReplyList.push(item);
      else restList.push(item);
    }
    if (inReplyList.length > 0) {
      const previous = previousInReply.get(idx);
      inReplyAt.set(idx, previous?.length === inReplyList.length &&
        previous.every((item, i) => item === inReplyList[i]) ? previous : inReplyList);
    }
    if (restList.length > 0) nonInReplyAt.set(idx, restList);
  }
  return { runs, lastReply, last, at, inReplyAt, nonInReplyAt, before, beforeActivity, indices };
}

export const displayAttachment = (a: Attachment, compact?: ReadonlySet<string>) => (
  <div key={a.id} data-chat-attachment={a.id} data-continues-task={compact?.has(a.id) || undefined}>
    {a.content}
  </div>
);

export function isMemorySync(m: DokodTranscriptMessage) {
  return m.semantics?.memorySync === true;
}
export function isWork(m: DokodTranscriptMessage) {
  return !isMemorySync(m) && (m.kind === "reasoning" || m.kind === "tool_call" || isAssistantCommentary(m));
}


function resolveNoticeSeverity(m: DokodTranscriptMessage) {
  const itemKind = m.agentItem?.item?.notice?.kind;
  if (m.notice?.severity) return m.notice.severity;
  if (itemKind === "NOTICE_KIND_ERROR" || itemKind === "NOTICE_KIND_CONTEXT_FULL") {
    return "error";
  }
  return itemKind === "NOTICE_KIND_WARNING" ? "warning" : "info";
}

function isCwdChangeNotice(m: DokodTranscriptMessage): boolean {
  return m.notice?.noticeKind === "continuation" && m.notice.continuation?.kind === "cwd_change";
}

export function SystemNoticeView({
  message: m,
  isLatest = false,
  onLoadFull,
  resolveWorkspaceName,
}: {
  message: DokodTranscriptMessage;
  isLatest?: boolean;
  onLoadFull?: () => Promise<string | null>;
  resolveWorkspaceName?: (computerId: string) => string | undefined;
}) {
  const { t, locale } = useDokodI18n();
  const config = useContext(ConversationMessagesConfigContext);
  const { routerBackup, renderRunFailureActions } = useContext(RunFooterContext);
  const localRemedy = useContext(LocalComputerRemedyContext);
  const accountPlan = usePaneSnapshot(accountPlanStore);
  const [loadedDetail, setLoadedDetail] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const item = m.agentItem?.item;
  const notice = m.notice;
  const itemNotice = item?.notice;

  if (item?.compaction || notice?.noticeKind === "compaction") {
    const running = m.status === "running" || m.status === "working";
    const summary = item?.compaction?.summary?.trim() || notice?.detail?.trim();
    return (
      <div role="status" className="chat-compaction-divider">
        <div className="chat-compaction-divider__line">
          <span aria-hidden="true" />
          <span className="chat-compaction-divider__label">
            {running
              ? t("common.chat.messages.contextCompacting")
              : t("common.chat.messages.contextCompacted")}
          </span>
          <span aria-hidden="true" />
        </div>
        {summary && (
          <details className="chat-notice-details chat-compaction-divider__details">
            <summary
              data-agent-transcript-scroll-away-intent
              onClick={(event) => playUiSound("tick", { event })}
            >
              {t("common.chat.messages.viewDetails")}
              <ArrowRightIcon size={12} aria-hidden />
            </summary>
            <pre>{summary}</pre>
          </details>
        )}
      </div>
    );
  }

  const severity = resolveNoticeSeverity(m);
  if (isBackgroundReport(m)) {
    const task = itemNotice?.detail?.trim().split("\n")[0]?.trim() ?? "";
    const named = task.length > 80 ? `${task.slice(0, 79)}…` : task;
    return (
      <section className="chat-system-notice" data-notice-tone="routine">
        <div className="chat-system-notice__header">
          <QuickTooltip label={task} disabled={!task || task.length <= 80}>
            <span className="chat-system-notice__title">
              {named
                ? t("common.chat.messages.backgroundReportNamed", { task: named })
                : t("common.chat.messages.backgroundReport")}
            </span>
          </QuickTooltip>
        </div>
      </section>
    );
  }
  if (isRestartContinuation(m)) {
    return (
      <section className="chat-system-notice" data-notice-tone="routine">
        <div className="chat-system-notice__header">
          <span className="chat-system-notice__title">
            {t("common.chat.messages.restartContinued")}
          </span>
        </div>
      </section>
    );
  }
  if (itemNotice?.handoffDeliveryFailure) {
    const hdf = itemNotice.handoffDeliveryFailure;
    const taskTitle = hdf.taskTitle?.trim() ?? "";
    const taskThreadId = hdf.taskThreadId?.trim() ?? "";
    const isQuestion = hdf.kind === "HANDOFF_DELIVERY_KIND_QUESTION";
    const heading = isQuestion
      ? taskTitle
        ? t("common.chat.messages.handoffDeliveryQuestionNamed", { task: taskTitle })
        : t("common.chat.messages.handoffDeliveryQuestion")
      : taskTitle
        ? t("common.chat.messages.handoffDeliveryReportNamed", { task: taskTitle })
        : t("common.chat.messages.handoffDeliveryReport");
    const rawFailureClass = itemNotice.failure?.class;
    const failureClass =
      rawFailureClass && rawFailureClass !== "FAILURE_CLASS_UNSPECIFIED"
        ? rawFailureClass
        : "FAILURE_CLASS_UNKNOWN";
    const runId = hdf.runId?.trim() ?? "";
    const agentKey = hdf.agentKey?.trim() || undefined;
    const agentComputerId = hdf.agentComputerId?.trim() || undefined;
    const workspaceComputerId = hdf.workspaceComputerId?.trim() || undefined;
    const createdAtMs = Number(m.createdAtUnixMs);
    const createdAt =
      Number.isFinite(createdAtMs) && createdAtMs > 0
        ? new Date(createdAtMs).toISOString()
        : undefined;
    const usageLimit = failureClass === "FAILURE_CLASS_USAGE_LIMIT";
    const resolveName = resolveWorkspaceName ?? config?.resolveWorkspaceName;
    const reasonText =
      usageLimit && routerBackup === "none"
        ? t("common.chat.failures.usageLimitNoBackup")
        : runFailureNotice(
            failureClass,
            t,
            { ...accountPlan, noLocal: !localRemedy },
            agentComputerId
              ? config?.resolveAgentComputerName?.({ agentComputerId })
              : undefined,
            {
              agent: agentComputerId ? resolveName?.(agentComputerId) : undefined,
              workspace:
                workspaceComputerId && workspaceComputerId !== agentComputerId
                  ? resolveName?.(workspaceComputerId)
                  : undefined,
            },
          );
    const resetsAtUnixMs = Number(itemNotice.failure?.resetsAtUnixMs);
    const failureActions = config && renderRunFailureActions
      ? renderRunFailureActions({
          id: runId || (isLatest ? "" : "__stale_notice__"),
          threadId: config.threadId,
          order: "0",
          state: "failed",
          createdAt,
          errorClass: failureClass,
          errorMessage: itemNotice.failure?.message ?? "",
          errorResetsAtUnixMs:
            resetsAtUnixMs > 0 ? String(resetsAtUnixMs) : undefined,
          agentKey,
          agentComputerId,
          workspaceComputerId,
        })
      : null;
    const alertTone = runFailureTone(failureClass);
    return (
      <section
        className="chat-system-notice chat-system-notice--alert"
        data-notice-tone={alertTone}
        role="alert"
      >
        <div className="chat-system-notice__body">
          <div className="chat-system-notice__title">{heading}</div>
          {reasonText && (
            <p className="chat-system-notice__reason">
              {reasonText}
              {resetsAtUnixMs > 0 && (
                <>
                  {" "}
                  {failureResetsAt(resetsAtUnixMs, t, locale)}
                </>
              )}
            </p>
          )}
          <div className="chat-system-notice__actions">
            {failureActions}
            {taskThreadId && config?.onOpenAgentThread && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="max-w-full h-auto min-h-7 whitespace-normal"
                onClick={() => config.onOpenAgentThread?.(taskThreadId)}
              >
                {t("common.chat.messages.openTask")}
              </Button>
            )}
          </div>
        </div>
      </section>
    );
  }
  const cwdChange =
    isCwdChangeNotice(m)
      ? cwdChangeNotice(notice?.continuation, resolveWorkspaceName)
      : null;
  const title =
    notice?.title?.trim() ||
    itemNotice?.title?.trim() ||
    (cwdChange
      ? t(cwdChange.titleKey)
      : notice?.noticeKind === "native_wake"
        ? t("common.chat.messages.agentContinued")
        : itemNotice?.kind === "NOTICE_KIND_EMPTY_REPLY"
          ? t("common.chat.messages.emptyReply")
          : t("common.chat.messages.systemNoticeDefault"));
  const rawDetail =
    loadedDetail?.trim() ||
    notice?.detail?.trim() ||
    itemNotice?.detail?.trim() ||
    notice?.text?.trim() ||
    conversationMessageText(m)?.trim() ||
    "";
  const detail = rawDetail && rawDetail !== title ? rawDetail : "";
  const nextCwd = cwdChange?.cwd ?? "";
  const targetWorkspaceName = cwdChange?.computerName ?? "";
  const tone =
    severity === "error"
      ? "error"
      : severity === "warning"
        ? "warning"
        : "routine";

  if (itemNotice?.kind === "NOTICE_KIND_ERROR") {
    return (
      <section
        className="chat-system-notice chat-system-notice--alert"
        data-notice-tone="danger"
        role="alert"
      >
        <div className="chat-system-notice__body">
          <div className="chat-system-notice__title">{title}</div>
          {detail && <p className="chat-system-notice__reason">{detail}</p>}
        </div>
      </section>
    );
  }

  return (
    <section
      className="chat-system-notice"
      data-notice-tone={tone}
      role={tone === "error" ? "alert" : tone === "warning" ? "status" : undefined}
    >
      <div className="chat-system-notice__header">
        <span className="chat-system-notice__title">{title}</span>
        {targetWorkspaceName && (
          <span className="chat-system-notice__target">{targetWorkspaceName}</span>
        )}
        {nextCwd && <code className="chat-system-notice__path">{nextCwd}</code>}
      </div>
      {(detail || m.bodyTruncated) && (
        <details
          className="chat-notice-details"
          onToggle={(event) => {
            if (
              event.currentTarget.open &&
              m.bodyTruncated &&
              !loadedDetail &&
              !loading &&
              onLoadFull
            ) {
              setLoading(true);
              void onLoadFull()
                .then((text) => {
                  if (text) setLoadedDetail(text);
                })
                .catch(() => {})
                .finally(() => setLoading(false));
            }
          }}
        >
          <summary
            data-agent-transcript-scroll-away-intent
            onClick={(event) => playUiSound("tick", { event })}
          >
            {t("common.chat.messages.viewDetails")}
            <ArrowRightIcon size={12} aria-hidden />
          </summary>
          <pre>
            {loading && !detail ? t("common.chat.messages.loadingFullReply") : detail}
          </pre>
        </details>
      )}
    </section>
  );
}

export function isSystemNoticeMessage(m: DokodTranscriptMessage): boolean {
  const item = m.agentItem?.item;
  return Boolean(
    m.role === "system" ||
      m.kind === "agent_system_notice" ||
      m.notice ||
      item?.notice ||
      item?.compaction,
  );
}


export const noPreview = proxy<{ current?: DokodTranscriptMessage }>({});

function useWorkMessages(messages: readonly DokodTranscriptMessage[]) {
  const stores = useMemo(
    () => proxy(messages.map((message) => message.preview?.store)),
    [messages],
  );
  const previews = usePaneSnapshot(stores);
  return useMemo(() => {
    let result: DokodTranscriptMessage[] | undefined;
    previews.forEach((preview, index) => {
      if (!preview?.current) return;
      result ??= messages.slice();
      result[index] = preview.current;
    });
    return result ?? messages;
  }, [messages, previews]);
}

export const StreamingToolGroup = memo(function StreamingToolGroup(props: React.ComponentProps<typeof ToolGroup>) {
  return <ToolGroup {...props} messages={useWorkMessages(props.messages)} />;
});


const RUN_DURATION_KEYS = {
  completed: {
    seconds: "common.chat.messages.durationSeconds",
    minutes: "common.chat.messages.durationMinutes",
    minutesSeconds: "common.chat.messages.durationMinutesSeconds",
    empty: undefined,
  },
  working: {
    seconds: "common.chat.messages.workingDurationSeconds",
    minutes: "common.chat.messages.workingDurationMinutes",
    minutesSeconds: "common.chat.messages.workingDurationMinutesSeconds",
    empty: "common.chat.messages.workingDefault",
  },
  stopped: {
    seconds: "common.chat.messages.stoppedDurationSeconds",
    minutes: "common.chat.messages.stoppedDurationMinutes",
    minutesSeconds: "common.chat.messages.stoppedDurationMinutesSeconds",
    empty: "common.chat.messages.stoppedDefault",
  },
};

export function durationLabel(
  seconds: number,
  translate: DokodTranslateFn,
  kind: keyof typeof RUN_DURATION_KEYS = "completed",
) {
  const keys = RUN_DURATION_KEYS[kind];
  if (seconds <= 0 && keys.empty) return translate(keys.empty);
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  if (!minutes) return translate(keys.seconds, { seconds });
  return rest
    ? translate(keys.minutesSeconds, { minutes, seconds: rest })
    : translate(keys.minutes, { minutes });
}
function isMinimalRoutineNotice(
  m: DokodTranscriptMessage,
  compactCommandRunIds?: ReadonlySet<string>,
): boolean {
  if (!isSystemNoticeMessage(m) || isBackgroundReport(m) || isRestartContinuation(m)) {
    return false;
  }
  if (isCompactionMessage(m)) {
    return !compactCommandRunIds?.has(m.runId);
  }
  if (isCwdChangeNotice(m)) return false;
  return resolveNoticeSeverity(m) === "info";
}
export function isMinimalFoldableWork(
  m: DokodTranscriptMessage,
  compactCommandRunIds?: ReadonlySet<string>,
): boolean {
  if (isMemorySync(m)) return false;
  if (
    m.kind === "tool_call" &&
    m.agentItem?.item?.interactionCall &&
    ["running", "working", "waiting"].includes(m.status)
  ) {
    return false;
  }
  return isWork(m) || isMinimalRoutineNotice(m, compactCommandRunIds);
}
function activityToWorkLogIcon(activity?: ChatAvatarActivity): WorkLogIconKind {
  switch (activity) {
    case "searching":
      return "search";
    case "editing":
      return "file-edit";
    case "executing":
      return "command";
    case "orchestrating":
      return "subagent";
    case "thinking":
      return "thinking";
    default:
      return "tool";
  }
}
type WorkingChecklistStep = NonNullable<
  NonNullable<
    NonNullable<NonNullable<DokodTranscriptMessage["agentItem"]>["item"]>["todoList"]
  >["steps"]
>[number];

type WorkingChecklist = {
  current: number;
  total: number;
  currentTitle: string;
  steps: readonly WorkingChecklistStep[];
  explanation?: string;
};

function cleanStepText(raw: string | undefined): string {
  if (!raw) return "";
  const trimmed = raw.trim();
  if (!trimmed) return "";
  return (stripMarkdownForPlainText(trimmed, { stripFencedCode: false }) || trimmed).trim();
}

function deriveWorkingChecklist(
  messages: readonly DokodTranscriptMessage[],
): WorkingChecklist | null {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const msg = messages[i];
    if (!msg || msg.child || msg.semantics?.memorySync) continue;
    const todoList = msg.agentItem?.item?.todoList;
    if (!todoList) continue;
    const steps = todoList.steps;
    if (!steps || steps.length === 0) break;
    const total = steps.length;
    const inProgressIdx = steps.findIndex(
      (step) => step.status === "TODO_STATUS_IN_PROGRESS",
    );
    const completedCount = steps.filter(
      (step) => step.status === "TODO_STATUS_COMPLETED",
    ).length;
    const current =
      inProgressIdx >= 0
        ? inProgressIdx + 1
        : completedCount < total
          ? completedCount + 1
          : total;
    const activeStep =
      inProgressIdx >= 0
        ? steps[inProgressIdx]
        : steps.find((step) => step.status !== "TODO_STATUS_COMPLETED") ??
          steps[steps.length - 1];
    return {
      current,
      total,
      currentTitle: cleanStepText(activeStep?.text),
      steps,
      explanation: todoList.explanation?.trim() || undefined,
    };
  }
  return null;
}

export const WorkingRunHeader = memo(function WorkingRunHeader({
  runId,
  startedAtMs,
  workMessages,
  workExpanded,
  onToggleRun,
}: {
  runId: string;
  startedAtMs: number;
  workMessages: readonly DokodTranscriptMessage[];
  workExpanded: boolean;
  onToggleRun: (runId: string) => void;
}) {
  const { t } = useDokodI18n();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [mountMs] = useState(() => Date.now());
  const effectiveStart = startedAtMs > 0 ? startedAtMs : mountMs;
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [checklistOpen, setChecklistOpen] = useState(false);
  useEffect(() => {
    setNowMs(Date.now());
  }, [effectiveStart]);
  useVisibleInterval(() => setNowMs(Date.now()), 1000, { elementRef: rootRef });
  const elapsedSeconds = Math.max(0, Math.floor((nowMs - effectiveStart) / 1000));
  const checklist = useMemo(() => deriveWorkingChecklist(workMessages), [workMessages]);
  const showChecklist = checklistOpen && checklist !== null;
  const canToggleWork = workMessages.length > 0;

  return (
    <div ref={rootRef} className="chat-run-fold-wrap">
      <div
        className="chat-run-fold chat-run-fold--working"
        data-expanded={workExpanded && canToggleWork ? "true" : undefined}
        role="status"
      >
        {canToggleWork ? (
          <button
            type="button"
            className="chat-run-fold__toggle"
            data-agent-transcript-scroll-away-intent
            aria-label={
              workExpanded
                ? t("common.chat.messages.collapseRunDetailsAria")
                : t("common.chat.messages.expandRunDetailsAria")
            }
            aria-expanded={workExpanded}
            onClick={() => onToggleRun(runId)}
          >
            <span>{durationLabel(elapsedSeconds, t, "working")}</span>
            {workExpanded ? (
              <ChevronDownIcon size={14} aria-hidden />
            ) : (
              <ArrowRightIcon size={14} aria-hidden />
            )}
          </button>
        ) : (
          <span className="chat-run-fold__working-label">
            {durationLabel(elapsedSeconds, t, "working")}
          </span>
        )}
        {checklist ? (
          <button
            type="button"
            className="chat-run-fold__step"
            data-expanded={showChecklist ? "true" : undefined}
            aria-expanded={showChecklist}
            aria-label={
              showChecklist
                ? t("common.chat.messages.collapseStepsAria")
                : t("common.chat.messages.expandStepsAria")
            }
            data-agent-transcript-scroll-away-intent
            onClick={() => setChecklistOpen((prev) => !prev)}
          >
            <TaskIcon size={13} aria-hidden />
            <span className="chat-run-fold__step-count">
              <RollingText
                identityKey={runId}
                text={t("common.chat.messages.workingStepOfTotal", {
                  current: checklist.current,
                  total: checklist.total,
                })}
              />
            </span>
            {checklist.currentTitle ? (
              <span className="chat-run-fold__step-title">
                {checklist.currentTitle}
              </span>
            ) : null}
            {showChecklist ? (
              <ChevronDownIcon size={13} aria-hidden />
            ) : (
              <ArrowRightIcon size={13} aria-hidden />
            )}
          </button>
        ) : null}
      </div>
      {showChecklist ? (
        <div className="chat-run-fold__checklist" role="region">
          {checklist.explanation ? (
            <p className="chat-tool-note">{checklist.explanation}</p>
          ) : null}
          <ul className="chat-tool-todos">
            {checklist.steps.map((step, idx) => {
              const completed = step.status === "TODO_STATUS_COMPLETED";
              const inProgress = step.status === "TODO_STATUS_IN_PROGRESS";
              return (
                <li
                  key={`${step.text ?? ""}:${idx}`}
                  className="chat-tool-todo"
                  data-status={
                    completed ? "completed" : inProgress ? "in-progress" : "pending"
                  }
                >
                  <span className="chat-tool-todo__icon" aria-hidden>
                    {completed ? (
                      <SuccessLinedIcon size={14} />
                    ) : inProgress ? (
                      <Spinner size={12} />
                    ) : (
                      <TodoLinedIcon size={14} />
                    )}
                  </span>
                  <span>{cleanStepText(step.text)}</span>
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
    </div>
  );
});
function WorkLogItemList({
  messages,
  thinkingLabel,
  onLinkClick,
  loadMessageBody,
  streamNotes = false,
}: {
  messages: readonly DokodTranscriptMessage[];
  thinkingLabel: string;
  onLinkClick?: (href: string) => void;
  loadMessageBody?: (id: string, version: string) => Promise<string | null>;
  streamNotes?: boolean;
}) {
  return (
    <div className="chat-worklog-group__list" role="region">
      {messages.map((m) =>
        m.kind === "reasoning" ? (
          <ToolGroupReasoningItem
            key={m.id}
            message={m}
            thinkingLabel={thinkingLabel}
            onLinkClick={onLinkClick}
            minimal
          />
        ) : m.kind === "tool_call" ? (
          <div key={m.id} data-chat-message={m.id}>
            <ToolResult message={m} onLinkClick={onLinkClick} minimal />
          </div>
        ) : isSystemNoticeMessage(m) ? (
          <div
            key={m.id}
            data-chat-message={m.id}
            className="chat-worklog-notice"
          >
            <SystemNoticeView
              message={m}
              onLoadFull={
                loadMessageBody
                  ? () => loadMessageBody(m.id, m.detailVersion || m.version)
                  : undefined
              }
            />
          </div>
        ) : (
          <div key={m.id} data-chat-message={m.id} className="chat-worklog-note">
            <AgentMessageMarkdown
              content={conversationMessageText(m) ?? ""}
              streamKey={streamNotes ? m.id : undefined}
              streaming={streamNotes ? m.status === "running" : undefined}
              onLinkClick={onLinkClick}
            />
          </div>
        ),
      )}
    </div>
  );
}
function useCommentaryLabel(commentary: DokodTranscriptMessage | undefined) {
  const { current } = usePaneSnapshot(commentary?.preview?.store ?? noPreview);
  const { t } = useDokodI18n();
  return current ? describeRunningActivity([current], current.runId, t).label : undefined;
}

const paneConfirmingCounts = new WeakMap<HTMLElement, number>();

/**
 * Mirrors `[data-run-confirming="true"]` onto the enclosing `.chat-pane` so CSS
 * can suppress the duplicate dock notice without putting `:has([data-run-confirming])`
 * on `.chat-pane` (which forces Chromium to re-check the whole conversation subtree
 * on streaming mutations while `.chat-run-confirming` is mounted).
 */
function usePaneRunConfirming(
  ref: RefObject<HTMLElement | null>,
  confirming: boolean,
): void {
  useLayoutEffect(() => {
    if (!confirming) return;
    const pane = ref.current?.closest<HTMLElement>(".chat-pane");
    if (!pane) return;
    const next = (paneConfirmingCounts.get(pane) ?? 0) + 1;
    paneConfirmingCounts.set(pane, next);
    if (next === 1) {
      pane.setAttribute("data-conversation-run-confirming", "true");
    }
    return () => {
      const prev = paneConfirmingCounts.get(pane) ?? 0;
      if (prev <= 1) {
        paneConfirmingCounts.delete(pane);
        pane.removeAttribute("data-conversation-run-confirming");
      } else {
        paneConfirmingCounts.set(pane, prev - 1);
      }
    };
  }, [confirming, ref]);
}

export function ProcessingStatus({
  commentary, label, confirmingLabel, transition, children,
}: {
  commentary?: DokodTranscriptMessage;
  label: string;
  confirmingLabel?: string;
  transition?: ConversationMessagesProps["pendingTransitionStatus"];
  children: ReactNode;
}) {
  const activityLabel = useCommentaryLabel(commentary) || label;
  const confirming = Boolean(activityLabel && activityLabel === confirmingLabel);
  const statusRef = useRef<HTMLDivElement | null>(null);
  usePaneRunConfirming(statusRef, confirming);
  return (
    <QuickTooltip label={transition?.tooltip || undefined}>
      <div
        ref={statusRef}
        role="status"
        aria-label={activityLabel}
        data-run-confirming={confirming ? "true" : undefined}
        data-transition={transition?.kind}
        data-transition-count={transition?.count ? String(transition.count) : undefined}
        className="thread-processing inline-flex min-w-0 max-w-full items-center gap-2"
      >
        {children}
        <span className="agent-processing-typing-bubble" aria-hidden="true">
          <span />
          <span />
          <span />
        </span>
        {activityLabel ? <ScanlightStatusLabel label={activityLabel} /> : null}
      </div>
    </QuickTooltip>
  );
}

export const LiveWorkRow = memo(function LiveWorkRow({
  runId,
  messages: baseMessages,
  commentary,
  activityLabel,
  fallbackActivityLabel,
  confirmingLabel,
  activityKind,
  thinkingLabel,
  expanded,
  onToggleRun,
  onLinkClick,
  loadMessageBody,
}: {
  runId: string;
  messages: readonly DokodTranscriptMessage[];
  commentary?: DokodTranscriptMessage;
  activityLabel: string;
  fallbackActivityLabel: string;
  confirmingLabel?: string;
  activityKind?: ChatAvatarActivity;
  thinkingLabel: string;
  expanded: boolean;
  onToggleRun: (runId: string) => void;
  onLinkClick?: (href: string) => void;
  loadMessageBody?: (id: string, version: string) => Promise<string | null>;
}) {
  const messages = useWorkMessages(baseMessages);
  const { t } = useDokodI18n();
  const latestMessage = messages[messages.length - 1];
  const latestThought =
    latestMessage?.kind === "reasoning"
      ? liveThoughtPreview(latestMessage)
      : undefined;
  const workSummary = useMemo(
    () => (messages.length > 0 ? summarizeWorkGroup(messages, t) : null),
    [messages, t],
  );
  const commentaryLabel = useCommentaryLabel(commentary);
  const displayLabel =
    latestThought ||
    commentaryLabel ||
    activityLabel ||
    workSummary?.summary ||
    fallbackActivityLabel;
  const labelTransition = useLiveWorkStatusTransition(displayLabel, runId);
  const iconKind = latestThought
    ? "thinking"
    : activityLabel
      ? activityToWorkLogIcon(activityKind)
      : (workSummary?.iconKind ?? activityToWorkLogIcon(activityKind));
  const canExpand = messages.length > 0;
  const confirming = Boolean(displayLabel && displayLabel === confirmingLabel);
  const groupRef = useRef<HTMLDivElement | null>(null);
  usePaneRunConfirming(groupRef, confirming);
  return (
    <div
      ref={groupRef}
      className="chat-worklog-group chat-worklog-group--live"
      data-run-confirming={confirming ? "true" : undefined}
      data-expanded={expanded && canExpand ? "true" : undefined}
    >
      {canExpand ? (
        <button
          type="button"
          className="chat-worklog-row chat-worklog-row--live"
          aria-expanded={expanded}
          data-agent-transcript-scroll-away-intent
          onClick={() => onToggleRun(runId)}
        >
          <span className="chat-worklog-row__icon">
            <WorkLogKindIcon kind={iconKind} size={15} />
          </span>
          <LiveWorkStatusLabel transition={labelTransition} />
        </button>
      ) : (
        <div
          className="chat-worklog-row chat-worklog-row--live chat-worklog-row--static"
          role="status"
        >
          <span className="chat-worklog-row__icon">
            <WorkLogKindIcon kind={iconKind} size={15} />
          </span>
          <LiveWorkStatusLabel transition={labelTransition} />
        </div>
      )}
      {expanded && canExpand && (
        <WorkLogItemList
          messages={messages}
          thinkingLabel={thinkingLabel}
          onLinkClick={onLinkClick}
          loadMessageBody={loadMessageBody}
          streamNotes
        />
      )}
    </div>
  );
});
export const MemorySyncRow = memo(function MemorySyncRow({
  rowKey,
  messages: baseMessages,
  label,
  thinkingLabel,
  expanded,
  onToggle,
  onLinkClick,
  loadMessageBody,
}: {
  rowKey: string;
  messages: readonly DokodTranscriptMessage[];
  label: string;
  thinkingLabel: string;
  expanded: boolean;
  onToggle: (rowKey: string) => void;
  onLinkClick?: (href: string) => void;
  loadMessageBody?: (id: string, version: string) => Promise<string | null>;
}) {
  const messages = useWorkMessages(baseMessages);
  return (
    <div
      className="chat-worklog-group"
      data-expanded={expanded ? "true" : undefined}
    >
      <button
        type="button"
        className="chat-worklog-row"
        aria-expanded={expanded}
        data-agent-transcript-scroll-away-intent
        onClick={() => onToggle(rowKey)}
      >
        <span className="chat-worklog-row__icon">
          <WorkLogKindIcon kind="file-edit" size={15} />
        </span>
        <span className="chat-worklog-row__label">{label}</span>
      </button>
      {expanded && (
        <WorkLogItemList
          messages={messages}
          thinkingLabel={thinkingLabel}
          onLinkClick={onLinkClick}
          loadMessageBody={loadMessageBody}
        />
      )}
    </div>
  );
});
export const ACTIVE_RUN_STATES = new Set<string>([
  "pending",
  "running",
  "cancel_requested",
]);
export const SETTLED_RUN_STATES = new Set<string>([
  "completed",
  "failed",
  "interrupted",
  "canceled",
]);
export function isHiddenChildCompaction(m: DokodTranscriptMessage): boolean {
  return Boolean(m.child && isCompactionMessage(m));
}
export function collectCompactCommandRunIds(
  messages: readonly DokodTranscriptMessage[],
): ReadonlySet<string> {
  const seenRunIds = new Set<string>();
  const compactRuns = new Set<string>();
  for (const m of messages) {
    if (!m.runId || m.role !== "user" || m.child || seenRunIds.has(m.runId)) {
      continue;
    }
    seenRunIds.add(m.runId);
    if (isCompactSlashCommandText(conversationMessageText(m))) {
      compactRuns.add(m.runId);
    }
  }
  return compactRuns;
}

const SCANLIGHT_PERIOD_MS = 1850;
const ACTIVITY_CONTINUITY_HOLD_MS = 180;

export function useProcessingLabelContinuity(
  busy: boolean,
  activeLabel: string | undefined,
  fallback: string,
): string {
  const [heldLabel, setHeldLabel] = useState<string | undefined>(activeLabel);

  useLayoutEffect(() => {
    if (!busy) {
      setHeldLabel(undefined);
      return;
    }
    if (activeLabel) {
      setHeldLabel(activeLabel);
      return;
    }
    if (!heldLabel) return;
    const timer = window.setTimeout(() => setHeldLabel(undefined), ACTIVITY_CONTINUITY_HOLD_MS);
    return () => window.clearTimeout(timer);
  }, [busy, activeLabel, heldLabel]);

  if (!busy) return "";
  return activeLabel || heldLabel || fallback;
}

function ScanlightStatusLabel({ label }: { label: string }) {
  const previousRef = useRef(label);
  const [fading, setFading] = useState(false);
  const [phaseDelay, setPhaseDelay] = useState(
    () => `-${Date.now() % SCANLIGHT_PERIOD_MS}ms`,
  );

  useEffect(() => {
    if (previousRef.current === label) return;
    previousRef.current = label;
    setPhaseDelay(`-${Date.now() % SCANLIGHT_PERIOD_MS}ms`);
    setFading(true);
    const timer = window.setTimeout(() => setFading(false), 240);
    return () => window.clearTimeout(timer);
  }, [label]);

  return (
    <p role="status" className="chat-activity-status">
      <span
        key={label}
        className={`chat-activity-status__text${fading ? " chat-activity-status__text--fade-in" : ""}`}
        style={{
          "--chat-scanlight-delay": phaseDelay,
          "--chat-scanlight-period": `${SCANLIGHT_PERIOD_MS}ms`,
        } as CSSProperties}
      >
        {label}
      </span>
    </p>
  );
}
