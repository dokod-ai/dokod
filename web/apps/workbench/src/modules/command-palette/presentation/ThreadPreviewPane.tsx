import "../../../shared/inlineCard.css";
import { Component, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useSnapshot } from "valtio";
import { useService } from "@dokod/infra/di";
import { Skeleton } from "@dokod/ui-system/components/skeleton";
import { RefreshIcon } from "@dokod/ui-system/icons/system-icons";
import { AgentConversationFlow } from "../../../shared/chat/ConversationMessages";
import { conversationMessageText, type DokodTranscriptMessage } from "../../../shared/chat/conversation";
import { AgentMessageMarkdown } from "../../../shared/chat/ChatMarkdown";
import { VoiceCallRecordRow } from "../../../shared/chat/VoiceCallRecordRow";
import { QuestionOptionCopy } from "../../../shared/chat/QuestionOptionCopy";
import { truncateCollapsedUserText } from "../../../shared/chat/textPreview";
import { AgentThreadCreatorPresentationProvider, AgentTimelineViewport } from "../../../shared/chat/ChatLayout";
import { AgentTranscriptNavigationProvider, useAgentTranscriptNavigation } from "../../../shared/chat/transcriptNavigation";
import { lazyInlineCard } from "../../../shared/chat/lazyInlineCard";
import { firstMatchElement, paintMatches } from "../../../shared/paintMatches";
import { useDokodI18n } from "../../../i18n";
import { ErrorStateAction, WorkbenchError } from "../../../shared/WorkbenchError";
import type { ConversationMessage } from "../../agent/contract";
import { ICommandPalette } from "../contract";
import {
  projectPalettePreview,
  resolvePreviewPayloadTitle,
  type PreviewPayloadInput,
  type ProjectedPalettePreview,
} from "../domain/previewProjection";

/** Longer than a usual preview read, so moving through results dims the last preview without flashing a skeleton. */
const SKELETON_DELAY_MS = 400;

const PreviewSubTaskCard = lazyInlineCard(
  async () => ({
    default: await (await import("../../agent/presentation")).loadSubTaskCard(),
  }),
  {
    fallback: <Skeleton className="my-1.5 h-[38px] w-full rounded-lg" />,
  },
);

function Centered({ children, role }: { children: ReactNode; role?: "status" | "alert" }) {
  return (
    <div
      role={role}
      className="flex flex-1 items-center justify-center p-6 text-center type-small text-[var(--text-secondary)]"
    >
      {children}
    </div>
  );
}

function PreviewSkeleton() {
  return (
    <div className="grid gap-6 p-4" aria-hidden>
      {[0, 1, 2].map(group => (
        <div key={group} className="grid gap-2">
          <Skeleton className="h-3 w-1/4" />
          <Skeleton className="h-3 w-full" />
          <Skeleton className="h-3 w-3/4" />
        </div>
      ))}
    </div>
  );
}

export interface PreviewSubTaskOpenRequest {
  readonly rootThreadId: string;
  readonly childId: string;
  readonly title?: string;
  readonly agentKey?: string;
  readonly parentTitle?: string;
  readonly readOnly?: boolean;
}

/** The transcript is virtualized, so a match deep in a long Thread is revealed through the transcript before it can be painted. */
function PreviewTranscript({
  projected,
  terms,
  messageId,
  parentTitle,
  onOpenSubTask,
}: {
  projected: ProjectedPalettePreview;
  terms: readonly string[];
  messageId?: string;
  parentTitle?: string;
  onOpenSubTask?: (request: PreviewSubTaskOpenRequest) => void;
}) {
  const { t } = useDokodI18n();
  const navigation = useAgentTranscriptNavigation();
  const host = useRef<HTMLDivElement>(null);
  const { conversation, isRouter, references, subtaskCards, readOnly } = projected;
  const subtaskAttachments = useMemo(() => {
    if (isRouter || !subtaskCards.length) return undefined;
    const rootThreadId = conversation.thread.id;
    return subtaskCards.map((entry) => ({
      id: entry.id,
      anchorRunId: entry.runId,
      placement: "in-reply" as const,
      missingAnchorBehavior: "trailing" as const,
      ...(entry.occurredAt > 0 ? { occurredAt: entry.occurredAt } : {}),
      ...(entry.anchorOrdinal > 0 ? { anchorOrdinal: entry.anchorOrdinal } : {}),
      content: (
        <PreviewSubTaskCard
          rootThreadId={rootThreadId}
          childId={entry.requestId}
          readOnly
          onOpen={(childId, title, agentKey) =>
            onOpenSubTask?.({
              rootThreadId,
              childId,
              title,
              agentKey,
              parentTitle,
              readOnly,
            })
          }
        />
      ),
    }));
  }, [conversation.thread.id, isRouter, onOpenSubTask, parentTitle, readOnly, subtaskCards]);
  const renderUserMessage = useCallback((message: ConversationMessage) => {
    const body = conversationMessageText(message) ?? "";
    if (!body) return undefined;
    const rendered = message.bodyTruncated ? truncateCollapsedUserText(body) : body;
    return (
      <div className="thread-user-message chat-input-bubble">
        <AgentMessageMarkdown content={rendered} plainFormatting onLinkClick={() => undefined} />
      </div>
    );
  }, []);
  const renderReferenceRow = useCallback(
    (message: DokodTranscriptMessage): ReactNode => {
      const entry = references.get(message.id);
      return entry?.kind === "voice-call" ? <VoiceCallRecordRow call={entry.call} createdAt={entry.createdAt} /> : null;
    },
    [references],
  );
  const renderReferenceMessage = useCallback(
    (message: DokodTranscriptMessage): ReactNode => {
      const entry = references.get(message.id);
      if (!entry) return null;
      if (entry.kind === "reply") {
        return (
          <div className="chat-assistant-markdown">
            <AgentMessageMarkdown content={entry.markdown} onLinkClick={() => undefined} />
          </div>
        );
      }
      if (entry.kind === "question") {
        return (
          <div className="grid gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-3 py-2">
            {entry.title ? (
              <div className="dokod-question-card__title">
                <AgentMessageMarkdown content={entry.title} onLinkClick={() => undefined} />
              </div>
            ) : null}
            {entry.prompt ? (
              <div className="chat-assistant-markdown">
                <AgentMessageMarkdown content={entry.prompt} onLinkClick={() => undefined} />
              </div>
            ) : null}
            {entry.options?.length ? (
              <div className="dokod-inline-card__options">
                {entry.options.map((option) => (
                  <div key={option.id} className="dokod-inline-card__option" data-readonly="true">
                    <QuestionOptionCopy option={option} />
                  </div>
                ))}
              </div>
            ) : null}
            {entry.answer ? (
              <div className="type-small text-[var(--text-secondary)]">{entry.answer}</div>
            ) : null}
          </div>
        );
      }
      if (entry.kind === "guest") {
        return (
          <div className="flex items-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-3 py-2 type-small text-[var(--text-secondary)]">
            <span className="min-w-0 truncate">{entry.title}</span>
          </div>
        );
      }
      return (
        <div className="dokod-alert" role="status">
          <span>{t("common.chat.messages.unrenderableMessage")}</span>
        </div>
      );
    },
    [references, t],
  );
  useEffect(() => {
    const root = host.current;
    if (!root || !terms.length) return undefined;
    const request = new AbortController();
    let release = () => {};
    const paint = (scroll: boolean) => {
      release();
      release = paintMatches(root, terms);
      if (scroll) firstMatchElement(root, terms)?.scrollIntoView({ block: "center" });
    };
    const frame = requestAnimationFrame(() => paint(false));
    const identity = conversation.thread.id;
    const settled = setTimeout(() => {
      if (!messageId || !navigation || !identity) return paint(true);
      navigation.revealMessage(identity, messageId, request.signal, undefined, { behavior: "instant" }).then(
        () =>
          setTimeout(() => {
            if (!request.signal.aborted) paint(false);
          }, 120),
        () => {
          if (!request.signal.aborted) paint(true);
        },
      );
    }, 250);
    return () => {
      request.abort();
      cancelAnimationFrame(frame);
      clearTimeout(settled);
      release();
    };
  }, [conversation, terms, messageId, navigation]);
  return (
    <div ref={host} className="dokod-workbench dokod-palette__preview flex min-h-0 flex-1 flex-col">
      <AgentThreadCreatorPresentationProvider lookup={() => null}>
        <AgentTimelineViewport>
          <AgentConversationFlow
            conversation={conversation}
            isLoading={false}
            loadingLabel={t("common.commandPalette.loadingConversation")}
            empty={null}
            hideSettledRunDuration
            hideSettledRunWork={isRouter}
            minimalTimeline
            renderUserMessage={renderUserMessage}
            renderReferenceRow={isRouter ? renderReferenceRow : undefined}
            renderReferenceMessage={isRouter ? renderReferenceMessage : undefined}
            runAttachments={subtaskAttachments}
            onLinkAction={() => undefined}
            labels={{
              toolCallsLabel: count => t("common.commandPalette.toolCalls", { count }),
              thinkingLabel: t("common.commandPalette.thinkingLabel"),
              processing: t("common.commandPalette.processingLabel"),
            }}
          />
        </AgentTimelineViewport>
      </AgentThreadCreatorPresentationProvider>
    </div>
  );
}

function PreviewConversation({
  terms,
  payload,
  messageId,
  parentTitle,
  onOpenSubTask,
}: {
  terms: readonly string[];
  payload: PreviewPayloadInput;
  messageId?: string;
  parentTitle?: string;
  onOpenSubTask?: (request: PreviewSubTaskOpenRequest) => void;
}) {
  const { t } = useDokodI18n();
  const projected = useMemo(() => {
    try {
      return projectPalettePreview(payload);
    } catch {
      return null;
    }
  }, [payload]);
  if (!projected) return <WorkbenchError layout="block" scene="chat" className="flex-1" message={t("common.commandPalette.previewUnavailable")} />;
  if (!projected.conversation.messages.length && !projected.subtaskCards.length) {
    return <Centered>{t("common.commandPalette.previewEmpty")}</Centered>;
  }
  return (
    <AgentTranscriptNavigationProvider>
      <PreviewTranscript
        projected={projected}
        terms={terms}
        messageId={messageId}
        parentTitle={parentTitle}
        onOpenSubTask={onOpenSubTask}
      />
    </AgentTranscriptNavigationProvider>
  );
}

/** A transcript the renderer cannot draw must not take the search panel, or the page, down with it. */
class PreviewBoundary extends Component<{ children: ReactNode; fallbackText: string }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? <WorkbenchError layout="block" scene="chat" className="flex-1" message={this.props.fallbackText} /> : this.props.children;
  }
}

export function ThreadPreviewPane({
  terms,
  onBeforeRetry,
  onOpenSubTask,
  fallbackTitle,
  mainRouterConversationId,
  headerAction,
}: {
  terms: readonly string[];
  onBeforeRetry?: () => void;
  onOpenSubTask?: (request: PreviewSubTaskOpenRequest) => void;
  fallbackTitle?: string;
  mainRouterConversationId?: string;
  headerAction?: ReactNode;
}) {
  const { t } = useDokodI18n();
  const service = useService(ICommandPalette);
  const { preview, groups, selected, loading: searchLoading } = useSnapshot(service.store);
  const [retainedReady, setRetainedReady] = useState<{
    key: string;
    title: string;
    payload: PreviewPayloadInput;
    messageId?: string;
  } | null>(null);
  const [loadingElapsed, setLoadingElapsed] = useState(false);

  const mainConversationLabel = t("assistant.routerConversations.mainConversation");
  const untitledLabel = t("common.commandPalette.untitledThread");

  const findThreadTitle = useCallback(
    (targetKey: string | undefined): string => {
      if (!targetKey || !groups?.length) return "";
      for (const group of groups) {
        for (const item of group.items) {
          if (item.kind !== "thread") continue;
          const matchesKey =
            item.key === targetKey ||
            (Boolean(item.messageId) && `${item.key}@${item.messageId}` === targetKey);
          if (!matchesKey) continue;
          if (
            item.untitled &&
            item.threadOrigin === "router" &&
            mainRouterConversationId &&
            item.threadId === mainRouterConversationId
          ) {
            return mainConversationLabel;
          }
          return item.title || untitledLabel;
        }
      }
      return "";
    },
    [groups, mainConversationLabel, mainRouterConversationId, untitledLabel],
  );

  useEffect(() => {
    if (preview.phase === "ready") {
      const resolvedTitle = resolvePreviewPayloadTitle(preview.payload, {
        fallbackTitle: findThreadTitle(preview.key) || fallbackTitle,
        mainRouterConversationId,
        mainConversationLabel,
        untitledLabel,
      });
      setRetainedReady({
        key: preview.key,
        title: resolvedTitle,
        payload: preview.payload,
        messageId: preview.messageId,
      });
    } else if (preview.phase === "error" || (preview.phase === "idle" && !searchLoading)) {
      setRetainedReady(null);
    }
  }, [fallbackTitle, findThreadTitle, mainConversationLabel, mainRouterConversationId, preview, searchLoading, untitledLabel]);

  // Kept apart from the title above: new result groups must not restart the skeleton delay.
  useEffect(() => {
    setLoadingElapsed(false);
    if (preview.phase !== "loading" && !(preview.phase === "idle" && searchLoading)) return undefined;
    const timer = window.setTimeout(() => {
      setLoadingElapsed(true);
    }, SKELETON_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [preview, searchLoading]);

  const selectedTitle = useMemo(() => {
    if (preview.phase === "ready") {
      return resolvePreviewPayloadTitle(preview.payload, {
        fallbackTitle: findThreadTitle(preview.key) || fallbackTitle,
        mainRouterConversationId,
        mainConversationLabel,
        untitledLabel,
      });
    }
    const targetKey = preview.phase === "idle" ? selected : preview.key;
    const matchedTitle = findThreadTitle(targetKey);
    if (matchedTitle) return matchedTitle;
    if (searchLoading && retainedReady) {
      return retainedReady.title || untitledLabel;
    }
    return fallbackTitle || "";
  }, [
    fallbackTitle,
    findThreadTitle,
    mainConversationLabel,
    mainRouterConversationId,
    preview,
    retainedReady,
    searchLoading,
    selected,
    untitledLabel,
  ]);

  return (
    <section
      role="region"
      aria-label={t("common.commandPalette.previewRegionAriaLabel")}
      className="dokod-search-preview"
    >
      <div className={headerAction ? "dokod-search-preview__head dokod-search-preview__head--split" : "dokod-search-preview__head"}>
        <span className="min-w-0 truncate type-small-strong">{selectedTitle}</span>
        {headerAction ? <div className="flex shrink-0 items-center gap-1.5">{headerAction}</div> : null}
      </div>
      {preview.phase === "loading" || (preview.phase === "idle" && searchLoading) ? (
        loadingElapsed ? (
          <PreviewSkeleton />
        ) : retainedReady ? (
          <div className="flex min-h-0 flex-1 flex-col opacity-65 transition-opacity duration-100">
            <PreviewBoundary key={retainedReady.key} fallbackText={t("common.commandPalette.previewUnavailable")}>
              <PreviewConversation
                terms={terms}
                payload={retainedReady.payload}
                messageId={retainedReady.messageId}
                parentTitle={retainedReady.title}
                onOpenSubTask={onOpenSubTask}
              />
            </PreviewBoundary>
          </div>
        ) : null
      ) : preview.phase === "error" ? (
        <WorkbenchError
          layout="block"
          scene="chat"
          className="flex-1"
          message={t("common.commandPalette.previewUnavailable")}
        >
          <ErrorStateAction
            data-palette-action-btn=""
            onMouseDown={event => event.preventDefault()}
            onClick={() => {
              onBeforeRetry?.();
              service.retryPreview();
            }}
          >
            <RefreshIcon size={14} aria-hidden />
            {t("common.actions.retry")}
          </ErrorStateAction>
        </WorkbenchError>
      ) : preview.phase === "ready" ? (
        <PreviewBoundary key={preview.key} fallbackText={t("common.commandPalette.previewUnavailable")}>
          <PreviewConversation
            terms={terms}
            payload={preview.payload}
            messageId={preview.messageId}
            parentTitle={selectedTitle}
            onOpenSubTask={onOpenSubTask}
          />
        </PreviewBoundary>
      ) : null}
    </section>
  );
}
