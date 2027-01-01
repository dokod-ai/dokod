import { useContext, useState, type MouseEvent } from "react";
import type { TaskPullRequest } from "@dokod/sdk";
import { ChevronDownIcon, ChevronRightIcon } from "@dokod/ui-system/icons";
import { RollingNumber } from "@dokod/ui-system/components/rolling-number";
import { OverflowTooltip } from "@dokod/ui-system/components/tooltip";
import { playUiSound } from "@dokod/ui-system/sound";
import { useDokodI18n } from "../../../i18n";
import { MarkdownPullRequestContext } from "../../../shared/chat/MarkdownPullRequestContext";
import { primaryTaskPullRequest, taskPullRequestGlyph } from "../domain/taskPullRequests";
import { pullRequestGlyphIcon } from "./inboxOrigin";

/**
 * Opens a linked pull request in the Inbox pull request drawer when GitHub is
 * connected; otherwise the link opens GitHub in a new tab.
 */
function useOpenTaskPullRequest(
  pullRequests: readonly TaskPullRequest[] | undefined,
  onOpen?: (openedInDrawer: boolean) => void,
) {
  const pullRequestBridge = useContext(MarkdownPullRequestContext);
  return (event: MouseEvent<HTMLAnchorElement>, pr: TaskPullRequest) => {
    event.stopPropagation();
    const isModifiedClick =
      event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;
    const openedInDrawer =
      !isModifiedClick &&
      Boolean(
        pullRequestBridge?.openPullRequest(
          pr.repository,
          pr.number,
          "summary",
          {
            ...(pullRequests?.length ? { collection: pullRequests } : {}),
            ...(pr.url ? { externalUrl: pr.url } : {}),
          },
        ),
      );
    if (openedInDrawer) {
      event.preventDefault();
    }
    onOpen?.(openedInDrawer);
  };
}

/** The task row badge: the primary linked pull request and how many more there are. */
export function TaskPullRequestBadge({
  pullRequests,
  identityKey,
  onOpen,
}: {
  readonly pullRequests: readonly TaskPullRequest[] | undefined;
  readonly identityKey?: unknown;
  readonly onOpen?: (openedInDrawer: boolean) => void;
}) {
  const { t } = useDokodI18n();
  const open = useOpenTaskPullRequest(pullRequests, onOpen);
  const primary = primaryTaskPullRequest(pullRequests);
  if (!primary) return null;
  const glyph = taskPullRequestGlyph(primary);
  const more = (pullRequests?.length ?? 1) - 1;
  const label = t("assistant.tasksRail.pullRequests.openAria", {
    target: `${primary.repository}#${primary.number}`,
    state: t(`assistant.inbox.cards.pullRequest.badges.${glyph}`),
  });
  return (
    <a
      href={primary.url}
      target="_blank"
      rel="noreferrer"
      className="dokod-home-task-pr"
      data-pr-state={glyph}
      aria-label={more > 0 ? `${label}, ${t("assistant.tasksRail.pullRequests.more", { count: more })}` : label}
      title={primary.title || `${primary.repository}#${primary.number}`}
      onPointerDown={(event) => event.stopPropagation()}
      onKeyDown={(event) => event.stopPropagation()}
      onClick={(event) => open(event, primary)}
    >
      {pullRequestGlyphIcon(glyph, 11.5)}
      <span className="dokod-home-task-pr__number">#{primary.number}</span>
      {more > 0 ? <span className="dokod-home-task-pr__more">+<RollingNumber value={more} identityKey={identityKey} /></span> : null}
    </a>
  );
}

function formatPeekPullRequestTarget(
  pr: TaskPullRequest,
  multiRepo: boolean,
  ambiguousShortNames: ReadonlySet<string>,
): string {
  if (!multiRepo) return `#${pr.number}`;
  const repo = pr.repository.trim();
  const shortName = repo.split("/").pop() || repo;
  if (ambiguousShortNames.has(shortName.toLowerCase())) {
    return `${repo}#${pr.number}`;
  }
  return `${shortName}#${pr.number}`;
}

export const MAX_PEEK_VISIBLE_PULL_REQUESTS = 3;

/** Linked pull requests for the task peek card, showing at most 3 by default with a +n toggle. */
export function TaskPullRequestList({
  pullRequests,
  identityKey,
  onOpen,
}: {
  readonly pullRequests: readonly TaskPullRequest[];
  readonly identityKey?: unknown;
  readonly onOpen?: (openedInDrawer: boolean) => void;
}) {
  const { t } = useDokodI18n();
  const open = useOpenTaskPullRequest(pullRequests, onOpen);
  const [expandedKey, setExpandedKey] = useState<unknown>(null);
  if (pullRequests.length === 0) return null;

  const scopeKey = identityKey ?? "__default__";
  const overflowCount = Math.max(0, pullRequests.length - MAX_PEEK_VISIBLE_PULL_REQUESTS);
  const expanded = overflowCount > 0 && expandedKey === scopeKey;
  const visiblePullRequests =
    expanded || overflowCount === 0
      ? pullRequests
      : pullRequests.slice(0, MAX_PEEK_VISIBLE_PULL_REQUESTS);

  const uniqueRepos = new Set<string>();
  const shortNameRepos = new Map<string, Set<string>>();
  for (const pr of pullRequests) {
    const normalizedRepo = pr.repository.trim().toLowerCase();
    uniqueRepos.add(normalizedRepo);
    const shortName = (normalizedRepo.split("/").pop() || normalizedRepo).toLowerCase();
    let repos = shortNameRepos.get(shortName);
    if (!repos) {
      repos = new Set();
      shortNameRepos.set(shortName, repos);
    }
    repos.add(normalizedRepo);
  }
  const multiRepo = uniqueRepos.size > 1;
  const ambiguousShortNames = new Set<string>();
  if (multiRepo) {
    for (const [shortName, repos] of shortNameRepos) {
      if (repos.size > 1) ambiguousShortNames.add(shortName);
    }
  }

  return (
    <ul
      className={`dokod-home-task-peek__prs${expanded ? " is-expanded" : ""}`}
      aria-label={t("assistant.tasksRail.pullRequests.listAria")}
    >
      {visiblePullRequests.map((pr) => {
        const glyph = taskPullRequestGlyph(pr);
        const stateLabel = t(`assistant.inbox.cards.pullRequest.badges.${glyph}`);
        const additions = pr.additions ?? 0;
        const deletions = pr.deletions ?? 0;
        const hasDiffStats = additions > 0 || deletions > 0;
        const targetLabel = formatPeekPullRequestTarget(pr, multiRepo, ambiguousShortNames);
        return (
          <li key={`${pr.repository}#${pr.number}`} className="dokod-home-task-peek__pr-item">
            <OverflowTooltip
              targetSelector=".dokod-home-task-peek__pr-title"
              contentClassName="flex-col items-start gap-0 rounded-[var(--radius-card)]"
              label={
                <>
                  {pr.title ? <span>{pr.title}</span> : null}
                  <span className="flex gap-2">
                    <span>{pr.repository}#{pr.number}</span>
                    <span className="shrink-0">{stateLabel}</span>
                  </span>
                </>
              }
            >
              <a
                href={pr.url}
                target="_blank"
                rel="noreferrer"
                className="dokod-home-task-peek__pr"
                data-pr-state={glyph}
                onClick={(event) => open(event, pr)}
              >
                <span className="dokod-home-task-peek__pr-icon" aria-hidden="true">
                  {pullRequestGlyphIcon(glyph, 13.5)}
                </span>
                <span className="dokod-home-task-peek__pr-title">{pr.title || `${pr.repository}#${pr.number}`}</span>
                <span className="dokod-home-task-peek__pr-target">{targetLabel}</span>
                <span className="sr-only">{stateLabel}</span>
                {hasDiffStats ? (
                  <span className="dokod-home-task-diff shrink-0">
                    <span className="dokod-home-task-diff__add">+<RollingNumber value={additions} identityKey={identityKey} /></span>
                    <span className="dokod-home-task-diff__del">-<RollingNumber value={deletions} identityKey={identityKey} /></span>
                  </span>
                ) : null}
                <ChevronRightIcon
                  aria-hidden
                  size={12}
                  className="dokod-home-task-peek__pr-chevron"
                />
              </a>
            </OverflowTooltip>
          </li>
        );
      })}
      {overflowCount > 0 ? (
        <li className="dokod-home-task-peek__pr-item dokod-home-task-peek__pr-more-item">
          <button
            type="button"
            className={`dokod-home-task-peek__pr-more${expanded ? " is-expanded" : ""}`}
            aria-expanded={expanded}
            aria-label={
              expanded
                ? t("common.actions.collapse")
                : t("assistant.tasksRail.pullRequests.more", { count: overflowCount })
            }
            onPointerDown={(event) => event.stopPropagation()}
            onKeyDown={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.stopPropagation();
              playUiSound("tick");
              setExpandedKey(expanded ? null : scopeKey);
            }}
          >
            {expanded ? (
              <span>{t("common.actions.collapse")}</span>
            ) : (
              <span className="dokod-home-task-peek__pr-more-count">
                +<RollingNumber value={overflowCount} identityKey={identityKey} />
              </span>
            )}
            <ChevronDownIcon
              aria-hidden
              size={11.5}
              className="dokod-home-task-peek__pr-more-chevron"
            />
          </button>
        </li>
      ) : null}
    </ul>
  );
}
