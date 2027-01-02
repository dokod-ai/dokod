import { prefersReducedMotion } from "@dokod/ui-system/motion";
import {
  createContext,
  isValidElement,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";
import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { useService } from "@dokod/infra/di";
import { Button } from "@dokod/ui-system/components/button";
import { RollingNumber, RollingText } from "@dokod/ui-system/components/rolling-number";
import type {
  InboxPullRequest,
  InboxPullRequestActivity,
  InboxPullRequestCheck,
  InboxPullRequestCommit,
  InboxPullRequestDetail as PullRequestDetail,
} from "@dokod/sdk";
import {
  CheckIcon,
  ChevronDownIcon,
  CloseIcon,
  EyeIcon,
  FileCodeIcon,
  GitCommitHorizontalIcon,
  GitMergeIcon,
  GitPullRequestClosedIcon,
  OpenLinkLinedIcon,
  SendToChatLinedIcon,
  TodoLinedIcon,
  WarningLinedIcon,
} from "@dokod/ui-system/icons/system-icons";
import { formatLocaleDateTime, useDokodI18n } from "../../../i18n";
import { ErrorStateAction, WorkbenchError } from "../../../shared/WorkbenchError";
import {
  CodeBlock,
  MarkdownInlineCode,
  MarkdownTable,
} from "../../../shared/chat/markdown/ChatMarkdownCodeAndDiagrams";
import {
  remarkCjkStrong,
  remarkLiteralAutolinkBoundary,
} from "../../../shared/chat/markdownPlugins";
import { useActionPreview, type ShowActionPreview } from "../../../shared/actionPreview";
import type { QuoteOriginLocate } from "../../../shared/chat/MarkdownPullRequestContext";
import { locateAndHighlightTextInContainer } from "../../../shared/chat/previewOrigin";
import { AgentTranscriptSelectionActionProvider } from "../../../shared/chat/quoteSelection";
import { useDelayedLoading } from "../../../shared/useDelayedLoading";
import { useSlidingIndicator } from "../../../shared/useSlidingIndicator";
import { IAgentWorkbench } from "../../agent/contract";
import {
  buildPullRequestActivityTimeline,
  countPullRequestChecks,
  sortPullRequestChecks,
  type PullRequestDiagnosticSummary,
} from "../domain/inbox";
import { InboxPullRequestFiles, type PullRequestFilesView } from "./InboxPullRequestFiles";
import {
  createPullRequestQuoteSelectionAction,
  parsePullRequestLocateLocation,
  type CapturedPullRequestQuote,
  type PullRequestQuoteTarget,
} from "./pullRequestQuoteSelection";
import type { InboxPullRequestView } from "./inboxCard";
import {
  githubAvatarUrl,
  InboxPersonAvatar,
  pullRequestCheckIcon,
  safeHttpsUrl,
} from "./inboxOrigin";

const copy = "assistant.inbox.pullRequestDetail";

const tabs = ["summary", "activity", "checks", "files"] as const;
export type InboxPullRequestTab = typeof tabs[number];

interface PullRequestTabView {
  readonly id: string;
  readonly tab: InboxPullRequestTab;
  readonly detail?: PullRequestDetail;
  readonly pr: InboxPullRequestView;
}

export function InboxPullRequestTabs({
  id,
  tab,
  detail,
  pr,
  onTabChange,
}: PullRequestTabView & {
  readonly onTabChange: (tab: InboxPullRequestTab) => void;
}) {
  const { t, locale } = useDokodI18n();
  const prIdentityKey = pr.repository ? `${pr.repository}#${pr.number}` : pr.target;
  const failed = detail?.checks.some(check => check.status === "failed") ?? pr.checksFailed;
  const counts = {
    summary: undefined,
    activity: detail ? detail.activity.length + detail.commits.length : undefined,
    checks: detail?.checks.length,
    files: pr.diff?.changedFiles ?? (detail ? 0 : undefined),
  };
  const indicator = useSlidingIndicator(tab, `${locale}|${counts.activity}|${counts.checks}|${counts.files}|${failed}`);

  return (
    <div className="dokod-inbox-pr-toolbar">
      <div ref={indicator.containerRef} role="tablist" aria-label={t(`${copy}.tabsLabel`)} className="dokod-inbox-pr-tabs">
        {indicator.style ? (
          <span aria-hidden="true" className="dokod-inbox-pr-tab-indicator" data-animated={indicator.animated} style={indicator.style} />
        ) : null}
        {tabs.map((value, index) => (
          <button
            key={value}
            type="button"
            role="tab"
            id={`${id}-tab-${value}`}
            aria-controls={`${id}-panel-${value}`}
            aria-selected={tab === value}
            tabIndex={tab === value ? 0 : -1}
            className="dokod-inbox-pr-tab"
            data-indicator-key={value}
            onClick={() => onTabChange(value)}
            onKeyDown={event => {
              const last = tabs.length - 1;
              let nextIndex = index;
              switch (event.key) {
                case "ArrowLeft": nextIndex = index === 0 ? last : index - 1; break;
                case "ArrowRight": nextIndex = index === last ? 0 : index + 1; break;
                case "Home": nextIndex = 0; break;
                case "End": nextIndex = last; break;
                default: return;
              }
              event.preventDefault();
              const next = tabs[nextIndex];
              onTabChange(next);
              document.getElementById(`${id}-tab-${next}`)?.focus();
            }}
          >
            {t(`${copy}.${value}`)}
            {counts[value] !== undefined ? (
              <span className="dokod-inbox-pr-tab-count">
                <RollingNumber value={counts[value]} identityKey={prIdentityKey} />
              </span>
            ) : null}
            {value === "checks" && failed ? (
              <span className="dokod-inbox-pr-tab-failure" role="img" aria-label={t("assistant.inbox.cards.pullRequest.badges.checksFailed")} />
            ) : null}
          </button>
        ))}
      </div>
    </div>
  );
}

const PullRequestCodeBlockContext = createContext(false);

const PULL_REQUEST_REMARK_PLUGINS = [
  remarkGfm,
  remarkCjkStrong,
  remarkLiteralAutolinkBoundary,
];

function extractMarkdownCodeText(children: ReactNode): string {
  if (typeof children === "string") return children;
  if (typeof children === "number") return String(children);
  if (Array.isArray(children)) {
    let out = "";
    for (const child of children) out += extractMarkdownCodeText(child);
    return out;
  }
  if (isValidElement<{ children?: ReactNode }>(children)) {
    return extractMarkdownCodeText(children.props.children);
  }
  return "";
}

function PullRequestMarkdownPre({
  node,
  children,
  ...props
}: ComponentProps<"pre"> & {
  node?: { children?: readonly { type?: string; tagName?: string }[] };
}) {
  const hasCodeChild =
    node?.children?.some((child) => child.type === "element" && child.tagName === "code") ?? true;
  if (!hasCodeChild) return <pre {...props}>{children}</pre>;
  return (
    <PullRequestCodeBlockContext.Provider value={true}>
      {children}
    </PullRequestCodeBlockContext.Provider>
  );
}

function PullRequestMarkdownCode({
  node,
  className,
  children,
  ...props
}: ComponentProps<"code"> & { node?: unknown }) {
  const insidePre = useContext(PullRequestCodeBlockContext);
  if (!insidePre) {
    return (
      <MarkdownInlineCode node={node} className={className} {...props}>
        {children}
      </MarkdownInlineCode>
    );
  }
  const language = /(?:^|\s)language-([^\s]+)/.exec(className ?? "")?.[1] ?? "";
  return <CodeBlock language={language} code={extractMarkdownCodeText(children)} />;
}

const PULL_REQUEST_MARKDOWN_COMPONENTS: Components = {
  a: ({ href, children }) => {
    const url = safeHttpsUrl(href);
    return url ? (
      <a href={url} target="_blank" rel="noreferrer">{children}</a>
    ) : <>{children}</>;
  },
  img: ({ alt }) => alt || null,
  pre: PullRequestMarkdownPre,
  code: PullRequestMarkdownCode,
  table: MarkdownTable,
};

export function PullRequestMarkdown({ body }: { readonly body: string }) {
  return (
    <Markdown
      remarkPlugins={PULL_REQUEST_REMARK_PLUGINS}
      skipHtml
      components={PULL_REQUEST_MARKDOWN_COMPONENTS}
    >
      {body}
    </Markdown>
  );
}

function PullRequestDiagnosticBlock({
  pr,
  rawPr,
  detail,
  diagnostic,
  identityKey,
  onOpenFiles,
  onOpenChecks,
  onInspectCheck,
}: {
  readonly pr: InboxPullRequestView;
  readonly rawPr?: InboxPullRequest;
  readonly detail?: PullRequestDetail;
  readonly diagnostic: PullRequestDiagnosticSummary;
  readonly identityKey?: unknown;
  readonly onOpenFiles: () => void;
  readonly onOpenChecks: () => void;
  readonly onInspectCheck: (checkName: string) => void;
}) {
  const { t, locale } = useDokodI18n();
  const shortSha = detail?.headSha ? detail.headSha.slice(0, 7) : "";

  if (pr.glyph === "merged") {
    const mergedAtLabel = rawPr?.mergedAt
      ? formatLocaleDateTime(new Date(rawPr.mergedAt), { dateStyle: "medium", timeStyle: "short" }, locale)
      : "";
    return (
      <section className="dokod-inbox-pr-diag dokod-inbox-pr-diag--archived" data-tone="merged" aria-label={t(`${copy}.status`)}>
        <div className="dokod-inbox-pr-diag-archived-head">
          <span className="dokod-inbox-pr-diag-archived-icon" aria-hidden="true">
            <GitMergeIcon size={14} />
          </span>
          <span className="dokod-inbox-pr-diag-archived-title">
            {t("assistant.inbox.cards.pullRequest.badges.merged")}
          </span>
          {pr.baseBranch ? (
            <span className="dokod-inbox-pr-diag-archived-branch">→ {pr.baseBranch}</span>
          ) : null}
        </div>
        <div className="dokod-inbox-pr-diag-archived-meta">
          {pr.authorLogin ? <span>@{pr.authorLogin}</span> : null}
          {mergedAtLabel ? <time dateTime={rawPr?.mergedAt}>{mergedAtLabel}</time> : null}
          {shortSha ? <code className="dokod-inbox-pr-diag-sha">{shortSha}</code> : null}
        </div>
      </section>
    );
  }

  if (pr.glyph === "closed") {
    const closedAtLabel = rawPr?.closedAt
      ? formatLocaleDateTime(new Date(rawPr.closedAt), { dateStyle: "medium", timeStyle: "short" }, locale)
      : "";
    return (
      <section className="dokod-inbox-pr-diag dokod-inbox-pr-diag--archived" data-tone="closed" aria-label={t(`${copy}.status`)}>
        <div className="dokod-inbox-pr-diag-archived-head">
          <span className="dokod-inbox-pr-diag-archived-icon" aria-hidden="true">
            <GitPullRequestClosedIcon size={14} />
          </span>
          <span className="dokod-inbox-pr-diag-archived-title">
            {t("assistant.inbox.cards.pullRequest.badges.closed")}
          </span>
        </div>
        {closedAtLabel || shortSha ? (
          <div className="dokod-inbox-pr-diag-archived-meta">
            {closedAtLabel ? <time dateTime={rawPr?.closedAt}>{closedAtLabel}</time> : null}
            {shortSha ? <code className="dokod-inbox-pr-diag-sha">{shortSha}</code> : null}
          </div>
        ) : null}
      </section>
    );
  }

  // Mergeability fact. The callout below says that there are conflicts, and between which branches.
  const mergeFact = diagnostic.conflicting
    ? null
    : detail?.mergeable === "mergeable"
      ? { tone: "success" as const, icon: <CheckIcon aria-hidden size={13} />, label: t(`${copy}.mergeable`) }
      : { tone: "muted" as const, icon: <TodoLinedIcon aria-hidden size={13} />, label: t(`${copy}.mergeabilityUnknown`) };

  // Review decision fact
  const reviewDecision = detail?.reviewDecision || rawPr?.review || "";
  const reviewFact = reviewDecision === "approved"
    ? { tone: "success" as const, icon: <CheckIcon aria-hidden size={13} />, label: t("assistant.inbox.cards.pullRequest.signals.approved") }
    : reviewDecision === "changes_requested"
      ? { tone: "warning" as const, icon: <WarningLinedIcon aria-hidden size={13} />, label: t("assistant.inbox.cards.pullRequest.badges.changesRequested") }
      : reviewDecision === "review_required"
        ? { tone: "warning" as const, icon: <EyeIcon aria-hidden size={13} />, label: t(`${copy}.reviewRequired`) }
        : rawPr?.reviewRequested
          ? { tone: "info" as const, icon: <EyeIcon aria-hidden size={13} />, label: t("assistant.inbox.cards.pullRequest.signals.reviewRequested") }
          : { tone: "muted" as const, icon: <EyeIcon aria-hidden size={13} />, label: t(`${copy}.noReviewRequired`) };

  // Checks fact
  const { counts } = diagnostic;
  const checksFact = diagnostic.hasFailedChecks
    ? {
        tone: "danger" as const,
        icon: <CloseIcon aria-hidden size={13} />,
        label: counts.failed > 0
          ? t(`${copy}.checksFailedCount`, { count: counts.failed })
          : t("assistant.inbox.cards.pullRequest.badges.checksFailed"),
      }
    : counts.pending > 0 || rawPr?.checks === "pending"
      ? {
          tone: "warning" as const,
          icon: <TodoLinedIcon aria-hidden size={13} />,
          label: counts.pending > 0
            ? t(`${copy}.checksPendingCount`, { count: counts.pending })
            : t(`${copy}.checksPending`),
        }
      : counts.total > 0
        ? {
            tone: "success" as const,
            icon: <CheckIcon aria-hidden size={13} />,
            label: t(`${copy}.checksPassedRatio`, { passed: counts.passed + counts.skipped, total: counts.total }),
          }
        : rawPr?.checks === "passed"
          ? {
              tone: "success" as const,
              icon: <CheckIcon aria-hidden size={13} />,
              label: t("assistant.inbox.cards.pullRequest.badges.checksPassed"),
            }
          : {
              tone: "muted" as const,
              icon: <TodoLinedIcon aria-hidden size={13} />,
              label: t(`${copy}.checksNone`),
            };

  const blockTone = diagnostic.conflicting || diagnostic.hasFailedChecks ? "danger" : "neutral";
  const conflictDesc = pr.headBranch && pr.baseBranch
    ? t(`${copy}.conflictSummaryWithBranches`, { head: pr.headBranch, base: pr.baseBranch })
    : t(`${copy}.conflictSummary`);

  return (
    <section className="dokod-inbox-pr-diag" data-tone={blockTone} aria-label={t(`${copy}.status`)}>
      <div className="dokod-inbox-pr-diag-facts">
        {mergeFact ? (
          <span className="dokod-inbox-pr-diag-fact" data-tone={mergeFact.tone}>
            <span className="dokod-inbox-pr-diag-fact-icon">{mergeFact.icon}</span>
            <span className="dokod-inbox-pr-diag-fact-label">{mergeFact.label}</span>
          </span>
        ) : null}
        <span className="dokod-inbox-pr-diag-fact" data-tone={reviewFact.tone}>
          <span className="dokod-inbox-pr-diag-fact-icon">{reviewFact.icon}</span>
          <span className="dokod-inbox-pr-diag-fact-label">{reviewFact.label}</span>
        </span>
        <button
          type="button"
          className="dokod-inbox-pr-diag-fact dokod-inbox-pr-diag-fact--button"
          data-tone={checksFact.tone}
          onClick={onOpenChecks}
        >
          <span className="dokod-inbox-pr-diag-fact-icon">{checksFact.icon}</span>
          <span className="dokod-inbox-pr-diag-fact-label">
            <RollingText text={checksFact.label} identityKey={identityKey} />
          </span>
        </button>
        {diagnostic.autoMergeActive ? (
          <span className="dokod-inbox-pr-diag-fact" data-tone="info">
            <span className="dokod-inbox-pr-diag-fact-icon">
              <GitMergeIcon aria-hidden size={13} />
            </span>
            <span className="dokod-inbox-pr-diag-fact-label">
              {diagnostic.autoMergeMethod
                ? t(`${copy}.autoMergeEnabledDetail`, {
                    method: t(`${copy}.mergeMethods.${diagnostic.autoMergeMethod}`),
                  })
                : t(`${copy}.autoMergeEnabled`)}
            </span>
          </span>
        ) : null}
      </div>

      {diagnostic.conflicting ? (
        <div className="dokod-inbox-pr-diag-callout" data-kind="conflict">
          <p className="dokod-inbox-pr-diag-callout-text">{conflictDesc}</p>
          <Button type="button" size="xs" variant="outline" onClick={onOpenFiles}>
            <FileCodeIcon aria-hidden size={12} />
            {t(`${copy}.viewFiles`)}
          </Button>
        </div>
      ) : null}

      {diagnostic.hasFailedChecks && diagnostic.failedChecks.length > 0 ? (
        <div className="dokod-inbox-pr-diag-failed-list" aria-label={t(`${copy}.failedChecksList`)}>
          {diagnostic.failedChecks.slice(0, 6).map((check, index) => (
            <button
              key={`${check.name}-${index}`}
              type="button"
              className="dokod-inbox-pr-failed-chip"
              onClick={() => onInspectCheck(check.name)}
            >
              <CloseIcon aria-hidden size={11} />
              <span className="dokod-inbox-pr-failed-chip-name">{check.name}</span>
            </button>
          ))}
          {diagnostic.failedChecks.length > 6 ? (
            <button
              type="button"
              className="dokod-inbox-pr-failed-chip dokod-inbox-pr-failed-chip--more"
              onClick={onOpenChecks}
            >
              +<RollingNumber value={diagnostic.failedChecks.length - 6} identityKey={identityKey} />
            </button>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

function PullRequestDescription({ body }: { readonly body: string }) {
  const { t } = useDokodI18n();

  return (
    <section className="dokod-inbox-pr-description-section">
      <h4 className="dokod-inbox-pr-section-heading">{t(`${copy}.description`)}</h4>
      {body.trim() ? (
        <div className="dokod-inbox-pr-description">
          <div className="chat-markdown dokod-inbox-pr-markdown">
            <PullRequestMarkdown body={body} />
          </div>
        </div>
      ) : <p className="dokod-inbox-pr-detail-note">{t(`${copy}.noDescription`)}</p>}
    </section>
  );
}

const activityActions = {
  approved: "approved",
  changes_requested: "changesRequested",
  commented: "reviewCommented",
  dismissed: "reviewDismissed",
} as const;

function PullRequestActivity({
  entries,
  commits,
}: {
  readonly entries: readonly InboxPullRequestActivity[];
  readonly commits: readonly InboxPullRequestCommit[];
}) {
  const { t, locale } = useDokodI18n();
  const timeline = useMemo(
    () => buildPullRequestActivityTimeline(entries, commits),
    [entries, commits],
  );

  if (timeline.length === 0) return <p className="dokod-inbox-pr-detail-note">{t(`${copy}.noActivity`)}</p>;
  return (
    <ol className="dokod-inbox-pr-timeline">
      {timeline.map((item, index) => {
        if (item.kind === "commit") {
          const { commit } = item;
          const author = commit.authorLogin || commit.authorName || t(`${copy}.unknownAuthor`);
          const shortSha = commit.sha.slice(0, 7);
          const url = safeHttpsUrl(commit.url);
          const date = formatLocaleDateTime(new Date(commit.committedAt), { dateStyle: "medium", timeStyle: "short" }, locale);
          const time = <time dateTime={commit.committedAt}>{date}</time>;
          const headline = commit.messageHeadline || shortSha;

          return (
            <li key={`commit:${commit.sha}-${index}`} className="dokod-inbox-pr-timeline-item dokod-inbox-pr-timeline-item--commit" data-action="committed">
              <header className="dokod-inbox-pr-timeline-head">
                <InboxPersonAvatar name={author} avatarUrl={commit.authorLogin ? githubAvatarUrl(commit.authorLogin) : undefined} size={20} />
                <span className="dokod-inbox-pr-activity-actor">{author}</span>
                <span className="dokod-inbox-pr-activity-action" data-action="committed">{t(`${copy}.activityAction.committed`)}</span>
                {url ? (
                  <a className="dokod-inbox-pr-timeline-time" href={url} target="_blank" rel="noreferrer">
                    {time}
                    <OpenLinkLinedIcon aria-hidden size={11} />
                  </a>
                ) : <span className="dokod-inbox-pr-timeline-time">{time}</span>}
              </header>
              {url ? (
                <a className="dokod-inbox-pr-commit-row" href={url} target="_blank" rel="noreferrer">
                  <GitCommitHorizontalIcon aria-hidden size={13} className="dokod-inbox-pr-commit-icon" />
                  <span className="dokod-inbox-pr-commit-title">{headline}</span>
                  {shortSha ? <code className="dokod-inbox-pr-commit-sha">{shortSha}</code> : null}
                </a>
              ) : (
                <div className="dokod-inbox-pr-commit-row dokod-inbox-pr-commit-row--static">
                  <GitCommitHorizontalIcon aria-hidden size={13} className="dokod-inbox-pr-commit-icon" />
                  <span className="dokod-inbox-pr-commit-title">{headline}</span>
                  {shortSha ? <code className="dokod-inbox-pr-commit-sha">{shortSha}</code> : null}
                </div>
              )}
            </li>
          );
        }

        const { entry } = item;
        const author = entry.authorLogin || t(`${copy}.unknownAuthor`);
        const action = entry.kind === "comment" ? "commented" : activityActions[entry.reviewState];
        const url = safeHttpsUrl(entry.url);
        const date = formatLocaleDateTime(new Date(entry.occurredAt), { dateStyle: "medium", timeStyle: "short" }, locale);
        const time = <time dateTime={entry.occurredAt}>{date}</time>;

        return (
          <li key={entry.id} className="dokod-inbox-pr-timeline-item" data-action={action}>
            <header className="dokod-inbox-pr-timeline-head">
              <InboxPersonAvatar name={author} avatarUrl={entry.authorLogin ? githubAvatarUrl(entry.authorLogin) : undefined} size={20} />
              <span className="dokod-inbox-pr-activity-actor">{author}</span>
              <span className="dokod-inbox-pr-activity-action" data-action={action}>{t(`${copy}.activityAction.${action}`)}</span>
              {url ? (
                <a className="dokod-inbox-pr-timeline-time" href={url} target="_blank" rel="noreferrer">
                  {time}
                  <OpenLinkLinedIcon aria-hidden size={11} />
                </a>
              ) : <span className="dokod-inbox-pr-timeline-time">{time}</span>}
            </header>
            {entry.body?.trim() ? (
              <div className="chat-markdown dokod-inbox-pr-markdown dokod-inbox-pr-timeline-body">
                <PullRequestMarkdown body={entry.body} />
              </div>
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}

function TroubleshootCheckButton({ preview, onClick }: {
  readonly preview: ShowActionPreview | null;
  readonly onClick: () => void;
}) {
  const { t } = useDokodI18n();
  const previewHandlers = useActionPreview(preview);
  return (
    <Button type="button" size="xs" variant="outline" onClick={onClick} {...previewHandlers}>
      <SendToChatLinedIcon aria-hidden size={12} />
      {t(`${copy}.troubleshootThisCheck`)}
    </Button>
  );
}

function PullRequestChecks({
  checks,
  identityKey,
  focusedCheckName,
  onTroubleshootCheck,
  troubleshootCheckPreview,
}: {
  readonly checks: readonly InboxPullRequestCheck[];
  readonly identityKey?: unknown;
  readonly focusedCheckName: string | null;
  readonly onTroubleshootCheck?: (check: InboxPullRequestCheck) => void;
  readonly troubleshootCheckPreview?: (check: InboxPullRequestCheck) => ShowActionPreview;
}) {
  const { t } = useDokodI18n();
  const sortedChecks = useMemo(() => sortPullRequestChecks(checks), [checks]);
  const counts = useMemo(() => countPullRequestChecks(checks), [checks]);
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  const itemRefs = useRef<Map<string, HTMLLIElement>>(new Map());

  useEffect(() => {
    if (!focusedCheckName) return;
    const matchIndex = sortedChecks.findIndex(check => check.name === focusedCheckName);
    if (matchIndex < 0) return;
    const matchKey = `${sortedChecks[matchIndex].name}-${matchIndex}`;
    setExpandedKey(matchKey);
    const frame = requestAnimationFrame(() => {
      itemRefs.current.get(matchKey)?.scrollIntoView({ block: "nearest", behavior: prefersReducedMotion() ? "instant" : "smooth" });
    });
    return () => cancelAnimationFrame(frame);
  }, [focusedCheckName, sortedChecks]);

  if (checks.length === 0) return <p className="dokod-inbox-pr-detail-note">{t(`${copy}.noChecks`)}</p>;

  const pct = (count: number) => `${(count / counts.total) * 100}%`;

  return (
    <div className="dokod-inbox-pr-checks-section">
      <div className="dokod-inbox-pr-checks-overview">
        <div className="dokod-inbox-pr-checks-counts">
          {counts.failed > 0 ? (
            <span className="dokod-inbox-pr-checks-stat" data-status="failed">
              <span className="dokod-inbox-pr-checks-stat-dot" aria-hidden="true" />
              <RollingText text={t(`${copy}.checkStat.failed`, { count: counts.failed })} identityKey={identityKey} />
            </span>
          ) : null}
          {counts.pending > 0 ? (
            <span className="dokod-inbox-pr-checks-stat" data-status="pending">
              <span className="dokod-inbox-pr-checks-stat-dot" aria-hidden="true" />
              <RollingText text={t(`${copy}.checkStat.pending`, { count: counts.pending })} identityKey={identityKey} />
            </span>
          ) : null}
          {counts.passed > 0 ? (
            <span className="dokod-inbox-pr-checks-stat" data-status="passed">
              <span className="dokod-inbox-pr-checks-stat-dot" aria-hidden="true" />
              <RollingText text={t(`${copy}.checkStat.passed`, { count: counts.passed })} identityKey={identityKey} />
            </span>
          ) : null}
          {counts.skipped > 0 ? (
            <span className="dokod-inbox-pr-checks-stat" data-status="skipped">
              <span className="dokod-inbox-pr-checks-stat-dot" aria-hidden="true" />
              <RollingText text={t(`${copy}.checkStat.skipped`, { count: counts.skipped })} identityKey={identityKey} />
            </span>
          ) : null}
        </div>
        <div className="dokod-inbox-pr-checks-bar" aria-hidden="true">
          {counts.failed > 0 ? <span className="dokod-inbox-pr-checks-bar-seg" data-status="failed" style={{ width: pct(counts.failed) }} /> : null}
          {counts.pending > 0 ? <span className="dokod-inbox-pr-checks-bar-seg" data-status="pending" style={{ width: pct(counts.pending) }} /> : null}
          {counts.passed > 0 ? <span className="dokod-inbox-pr-checks-bar-seg" data-status="passed" style={{ width: pct(counts.passed) }} /> : null}
          {counts.skipped > 0 ? <span className="dokod-inbox-pr-checks-bar-seg" data-status="skipped" style={{ width: pct(counts.skipped) }} /> : null}
        </div>
      </div>

      <ul className="dokod-inbox-pr-checks">
        {sortedChecks.map((check, index) => {
          const { name, status, url } = check;
          const rowKey = `${name}-${index}`;
          const href = safeHttpsUrl(url);
          const expandable = status === "failed" && Boolean(onTroubleshootCheck || href);
          const expanded = expandable && expandedKey === rowKey;

          if (expandable) {
            return (
              <li
                key={rowKey}
                ref={node => {
                  if (node) itemRefs.current.set(rowKey, node);
                  else itemRefs.current.delete(rowKey);
                }}
                className="dokod-inbox-pr-check"
                data-check-status={status}
                data-expanded={expanded || undefined}
              >
                <button
                  type="button"
                  className="dokod-inbox-pr-check-row dokod-inbox-pr-check-row--expandable"
                  aria-expanded={expanded}
                  onClick={() => setExpandedKey(current => current === rowKey ? null : rowKey)}
                >
                  <span className="dokod-inbox-pr-check-icon">
                    {pullRequestCheckIcon(status, 13) ?? <span className="dokod-inbox-pr-signal-dot" aria-hidden="true" />}
                  </span>
                  <span className="dokod-inbox-pr-check-name">{name}</span>
                  <span className="dokod-inbox-pr-check-state">{t(`${copy}.checkState.${status}`)}</span>
                  <ChevronDownIcon aria-hidden size={12} className="dokod-inbox-pr-check-chevron" />
                </button>
                {expanded ? (
                  <div className="dokod-inbox-pr-check-detail">
                    <div className="dokod-inbox-pr-check-detail-actions">
                      {onTroubleshootCheck ? (
                        <TroubleshootCheckButton
                          preview={troubleshootCheckPreview?.(check) ?? null}
                          onClick={() => onTroubleshootCheck(check)}
                        />
                      ) : null}
                      {href ? (
                        <Button size="xs" variant="ghost" asChild>
                          <a href={href} target="_blank" rel="noreferrer">
                            <OpenLinkLinedIcon aria-hidden size={12} />
                            {t(`${copy}.viewLogsOnGitHub`)}
                          </a>
                        </Button>
                      ) : null}
                    </div>
                  </div>
                ) : null}
              </li>
            );
          }

          const Row = href ? "a" : "div";
          return (
            <li key={rowKey} className="dokod-inbox-pr-check" data-check-status={status}>
              <Row className="dokod-inbox-pr-check-row" {...(href ? { href, target: "_blank", rel: "noreferrer" } : undefined)}>
                <span className="dokod-inbox-pr-check-icon">
                  {pullRequestCheckIcon(status, 13) ?? <span className="dokod-inbox-pr-signal-dot" aria-hidden="true" />}
                </span>
                <span className="dokod-inbox-pr-check-name">{name}</span>
                <span className="dokod-inbox-pr-check-state">{t(`${copy}.checkState.${status}`)}</span>
                {href ? <OpenLinkLinedIcon aria-hidden size={12} className="dokod-inbox-pr-check-ext" /> : null}
              </Row>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function InboxPullRequestDetail({
  id,
  pr,
  rawPr,
  summary,
  detail,
  diagnostic,
  status,
  tab,
  requestKey,
  errorReason,
  url,
  filesUrl,
  focusedCheckName,
  onOpenFiles,
  onOpenChecks,
  onInspectCheck,
  onTroubleshootCheck,
  troubleshootCheckPreview,
  quoteTarget,
  onSaveExcerptToInbox,
  locate,
  locateRevision,
  locateTab,
}: PullRequestTabView & {
  readonly rawPr?: InboxPullRequest;
  readonly summary: string;
  readonly diagnostic: PullRequestDiagnosticSummary;
  readonly status: "loading" | "ready" | "error";
  readonly requestKey: string;
  readonly errorReason?: string;
  readonly url?: string;
  readonly filesUrl?: string;
  readonly focusedCheckName: string | null;
  readonly onOpenFiles: () => void;
  readonly onOpenChecks: () => void;
  readonly onInspectCheck: (checkName: string) => void;
  readonly onTroubleshootCheck?: (check: InboxPullRequestCheck) => void;
  readonly troubleshootCheckPreview?: (check: InboxPullRequestCheck) => ShowActionPreview;
  readonly quoteTarget?: PullRequestQuoteTarget;
  readonly onSaveExcerptToInbox?: (
    captured: CapturedPullRequestQuote,
    pullRequest: { readonly repository: string; readonly number: number; readonly headSha: string; readonly tab: "summary" | "files" },
  ) => boolean | void;
  readonly locate?: QuoteOriginLocate;
  readonly locateRevision?: number;
  readonly locateTab?: "summary" | "files";
}) {
  const { t, locale } = useDokodI18n();
  const showLoadingNote = useDelayedLoading(status === "loading" && !detail, 120);
  const { repository, number } = pr;
  const headSha = detail?.headSha ?? "";
  const panelRef = useRef<HTMLDivElement | null>(null);
  const filesViewRef = useRef<PullRequestFilesView | null>(null);
  const quoteTargetRef = useRef(quoteTarget);
  quoteTargetRef.current = quoteTarget;
  const onSaveExcerptRef = useRef(onSaveExcerptToInbox);
  onSaveExcerptRef.current = onSaveExcerptToInbox;
  const selectable =
    Boolean((quoteTarget || onSaveExcerptToInbox) && repository && number) &&
    (tab === "files" || tab === "summary");
  const quoteAction = useMemo(
    () => selectable && repository && number && (tab === "files" || tab === "summary")
      ? createPullRequestQuoteSelectionAction({
          pullRequest: { repository, number, headSha, tab },
          target: quoteTargetRef.current
            ? {
                canInsert: () => quoteTargetRef.current?.canInsert() ?? false,
                insert: (payload, options) => quoteTargetRef.current?.insert(payload, options) ?? false,
              }
            : undefined,
          onSaveToInbox: onSaveExcerptRef.current
            ? (captured) =>
                onSaveExcerptRef.current?.(captured, { repository, number, headSha, tab })
            : undefined,
        })
      : null,
    // locale: the action holds its translated label.
    [headSha, locale, number, repository, selectable, tab],
  );

  const targetLocateTab = useMemo<"summary" | "files" | null>(() => {
    if (!locate?.text || !locateRevision) return null;
    if (locateTab === "summary" || locateTab === "files") return locateTab;
    const rawLocation = locate.location?.trim();
    if (rawLocation === "Summary") return "summary";
    if (parsePullRequestLocateLocation(rawLocation)) return "files";
    return "summary";
  }, [locate?.location, locate?.text, locateRevision, locateTab]);

  const enteredTargetLocateRevRef = useRef<number | null>(null);
  const consumedLocateRevRef = useRef<number | null>(null);
  const [closedLocateRev, setClosedLocateRev] = useState<number | null>(null);

  useEffect(() => {
    if (!locateRevision || !targetLocateTab) return;
    if (tab === targetLocateTab) {
      enteredTargetLocateRevRef.current = locateRevision;
      return;
    }
    if (
      enteredTargetLocateRevRef.current === locateRevision ||
      consumedLocateRevRef.current === locateRevision
    ) {
      consumedLocateRevRef.current = locateRevision;
      setClosedLocateRev(locateRevision);
    }
  }, [locateRevision, tab, targetLocateTab]);

  useEffect(() => {
    if (tab !== "summary" || targetLocateTab !== "summary" || !locate?.text || !locateRevision) return;
    if (consumedLocateRevRef.current === locateRevision || closedLocateRev === locateRevision) return;
    if (!detail && status === "loading") return;
    const panel = panelRef.current;
    if (!panel) return;
    let releaseHighlight: (() => void) | null = null;
    const summaryLocation =
      locate.location && locate.location.trim() !== "Summary" ? locate.location : undefined;
    const frame = window.requestAnimationFrame(() => {
      releaseHighlight = locateAndHighlightTextInContainer(panel, locate.text, {
        ...(summaryLocation ? { location: summaryLocation } : {}),
      });
      if (releaseHighlight) {
        consumedLocateRevRef.current = locateRevision;
      }
    });
    return () => {
      window.cancelAnimationFrame(frame);
      releaseHighlight?.();
    };
  }, [closedLocateRev, detail, locate, locateRevision, status, tab, targetLocateTab]);

  const filesLocateActive =
    targetLocateTab === "files" && Boolean(locateRevision) && closedLocateRev !== locateRevision;

  if (tab === "files") {
    const notices =
      status === "error" || showLoadingNote ? (
        <>
          {status === "error" ? <InboxPullRequestLoadError reason={errorReason} url={url} /> : null}
          {showLoadingNote ? <p className="dokod-inbox-pr-detail-note" role="status">{t(`${copy}.loading`)}</p> : null}
        </>
      ) : null;

    return (
      <div
        ref={panelRef}
        className="dokod-inbox-pr-panel dokod-inbox-pr-panel--files"
        role="tabpanel"
        tabIndex={0}
        id={`${id}-panel-${tab}`}
        aria-labelledby={`${id}-tab-${tab}`}
      >
        {detail?.headSha ? (
          <InboxPullRequestFiles
            key={detail.headSha}
            viewRef={filesViewRef}
            requestKey={requestKey}
            headSha={detail.headSha}
            totalFiles={pr.diff?.changedFiles}
            diffSummary={pr.diff}
            url={filesUrl}
            notices={notices}
            wrapScrollContent={(content) => (
              <AgentTranscriptSelectionActionProvider
                action={quoteAction}
                rowSelector="[data-pr-quote-row]"
                boundsSelector="[data-quote-selection-bounds]"
              >
                {content}
              </AgentTranscriptSelectionActionProvider>
            )}
            locate={filesLocateActive ? locate : undefined}
            locateRevision={filesLocateActive ? locateRevision : undefined}
            onLocateConsumed={(rev) => {
              if (rev === locateRevision) {
                consumedLocateRevRef.current = rev;
              }
            }}
          />
        ) : (
          <div className="dokod-inbox-pr-files-scroll">
            <div className="dokod-inbox-pr-files-content">
              {notices}
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <AgentTranscriptSelectionActionProvider
      action={quoteAction}
      rowSelector="[data-pr-quote-row]"
      boundsSelector="[data-quote-selection-bounds]"
    >
    <div ref={panelRef} className="dokod-inbox-pr-panel" role="tabpanel" tabIndex={0} id={`${id}-panel-${tab}`} aria-labelledby={`${id}-tab-${tab}`} data-pr-quote-root="true" data-pr-quote-row="true">
      {status === "error" ? <InboxPullRequestLoadError reason={errorReason} url={url} /> : null}
      {showLoadingNote ? <p className="dokod-inbox-pr-detail-note" role="status">{t(`${copy}.loading`)}</p> : null}
      {tab === "summary" ? (
        <>
          <PullRequestDiagnosticBlock
            pr={pr}
            rawPr={rawPr}
            detail={detail}
            diagnostic={diagnostic}
            identityKey={requestKey}
            onOpenFiles={onOpenFiles}
            onOpenChecks={onOpenChecks}
            onInspectCheck={onInspectCheck}
          />
          {detail ? <PullRequestDescription body={detail.body} /> : (
            summary ? <p className="dokod-inbox-detail-summary">{summary}</p> : null
          )}
        </>
      ) : null}
      {tab === "activity" ? (
        detail ? <PullRequestActivity entries={detail.activity} commits={detail.commits} /> : pr.reviewFeedback ? (
          <ol className="dokod-inbox-pr-timeline">
            <li className="dokod-inbox-pr-timeline-item" data-action="changesRequested">
              <header className="dokod-inbox-pr-timeline-head">
                {pr.reviewFeedback.author ? (
                  <>
                    <InboxPersonAvatar
                      name={pr.reviewFeedback.author}
                      avatarUrl={githubAvatarUrl(pr.reviewFeedback.author)}
                      size={20}
                    />
                    <span className="dokod-inbox-pr-activity-actor">{pr.reviewFeedback.author}</span>
                  </>
                ) : null}
                <span className="dokod-inbox-pr-activity-action" data-action="changesRequested">
                  {t("assistant.inbox.cards.pullRequest.reviewFeedback")}
                </span>
              </header>
              {pr.reviewFeedback.comment ? (
                <p className="dokod-inbox-detail-summary dokod-inbox-pr-timeline-body">{pr.reviewFeedback.comment}</p>
              ) : null}
            </li>
          </ol>
        ) : null
      ) : null}
      {tab === "checks" && (detail || pr.failedChecks.length > 0) ? (
        <PullRequestChecks
          checks={detail?.checks ?? pr.failedChecks.map(name => ({ name, status: "failed" }))}
          identityKey={requestKey}
          focusedCheckName={focusedCheckName}
          onTroubleshootCheck={onTroubleshootCheck}
          troubleshootCheckPreview={troubleshootCheckPreview}
        />
      ) : null}
    </div>
    </AgentTranscriptSelectionActionProvider>
  );
}

export function InboxPullRequestLoadError({ reason, url, onRetry }: {
  readonly reason?: string;
  readonly url?: string;
  readonly onRetry?: () => void;
}) {
  const { t } = useDokodI18n();
  const workbench = useService(IAgentWorkbench);
  const message = reason === "GITHUB_REAUTH_REQUIRED" ? "errorReconnect"
    : reason === "GITHUB_REPOSITORY_INACCESSIBLE" ? "errorInaccessible"
    : reason === "GITHUB_RATE_LIMITED" ? "errorRateLimited"
    : "error";
  return (
    <WorkbenchError
      className="mb-3 px-2"
      live="status"
      message={t(`${copy}.${message}`)}
      onRetry={message === "errorReconnect" ? undefined : onRetry}
    >
      {message === "errorReconnect" || message === "errorInaccessible" ? (
        <ErrorStateAction onClick={() => workbench.navigate("connectors")}>
          {t(message === "errorReconnect" ? "assistant.inbox.reconnectAction" : "assistant.inbox.manageConnectors")}
        </ErrorStateAction>
      ) : null}
      {url ? (
        <ErrorStateAction asChild>
          <a href={url} target="_blank" rel="noreferrer">
            <OpenLinkLinedIcon aria-hidden size={14} />
            {t(`${copy}.viewOnGitHub`)}
          </a>
        </ErrorStateAction>
      ) : null}
    </WorkbenchError>
  );
}
