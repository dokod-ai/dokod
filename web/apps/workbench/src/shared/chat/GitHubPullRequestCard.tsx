import { useEffect, useRef, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import { useSnapshot } from "valtio";
import {
  ArrowUpRightIcon,
  GitMergeIcon,
  GitPullRequestClosedIcon,
  GitPullRequestDraftIcon,
  GitPullRequestIcon,
} from "@dokod/ui-system/icons/system-icons";
import { useDokodI18n } from "../../i18n";
import { HoverCopyBar } from "./HoverCopyBar";
import { SlashWrapText } from "./SlashWrapText";
import {
  pullRequestStatusKey,
  type MarkdownPullRequestBridge,
  type PullRequestLinkTab,
  type PullRequestStatusGlyph,
  type PullRequestStatusStore,
} from "./MarkdownPullRequestContext";

const visibleCallbacks = new WeakMap<Element, () => void>();
let sharedObserver: IntersectionObserver | null | undefined;

function getViewportObserver(): IntersectionObserver | null {
  if (sharedObserver !== undefined) return sharedObserver;
  if (typeof window === "undefined" || typeof IntersectionObserver === "undefined") {
    sharedObserver = null;
    return null;
  }
  sharedObserver = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const callback = visibleCallbacks.get(entry.target);
        visibleCallbacks.delete(entry.target);
        sharedObserver?.unobserve(entry.target);
        callback?.();
      }
    },
    { rootMargin: "120px 0px" },
  );
  return sharedObserver;
}

export function pullRequestGlyphIcon(
  glyph?: PullRequestStatusGlyph,
  size = 14,
  className?: string,
): ReactNode {
  switch (glyph) {
    case "merged":
      return <GitMergeIcon aria-hidden size={size} className={className} />;
    case "closed":
      return <GitPullRequestClosedIcon aria-hidden size={size} className={className} />;
    case "draft":
      return <GitPullRequestDraftIcon aria-hidden size={size} className={className} />;
    default:
      return <GitPullRequestIcon aria-hidden size={size} className={className} />;
  }
}

export interface GitHubPullRequestCardProps {
  readonly href: string;
  readonly repository: string;
  readonly numberText: string;
  readonly prNumber: number;
  readonly tab: PullRequestLinkTab;
  readonly deepLink: boolean;
  readonly staticPreview?: boolean;
  readonly customLabel?: string;
  readonly bridge?: MarkdownPullRequestBridge;
}

function GitHubPullRequestCardView({
  href,
  repository,
  numberText,
  prNumber,
  tab,
  deepLink,
  staticPreview = false,
  customLabel,
  bridge,
  glyph,
  title,
}: GitHubPullRequestCardProps & {
  readonly glyph?: PullRequestStatusGlyph;
  readonly title?: string;
}) {
  const { t } = useDokodI18n();
  const cardRef = useRef<HTMLSpanElement>(null);
  const observeRef = useRef(bridge?.observePullRequest);
  observeRef.current = bridge?.observePullRequest;
  const hasObserverCallback = Boolean(bridge?.observePullRequest);

  useEffect(() => {
    if (staticPreview || !hasObserverCallback || !Number.isInteger(prNumber) || prNumber < 1 || prNumber > 2147483647) {
      return;
    }
    const el = cardRef.current;
    if (!el) return;
    const observer = getViewportObserver();
    if (!observer) {
      observeRef.current?.(repository, prNumber);
      return;
    }
    visibleCallbacks.set(el, () => {
      observeRef.current?.(repository, prNumber);
    });
    observer.observe(el);
    return () => {
      visibleCallbacks.delete(el);
      observer.unobserve(el);
    };
  }, [staticPreview, hasObserverCallback, repository, prNumber]);

  const openPullRequestInDrawer = (event: ReactMouseEvent<HTMLElement>) => {
    if (
      staticPreview ||
      deepLink ||
      prNumber < 1 ||
      prNumber > 2147483647 ||
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return false;
    }
    return Boolean(
      bridge?.openPullRequest(repository, prNumber, tab, {
        externalUrl: href,
        fromLink: bridge.inConversation,
      }),
    );
  };

  const statusLabel = glyph && t(`assistant.inbox.cards.pullRequest.badges.${glyph}`);
  const numberedLabel = customLabel?.match(/^(.*?)(#\d+)$/);
  const card = (
    <span
      ref={cardRef}
      className="chat-gh-pr-card"
      data-gh-pr-card="true"
      data-pr-state={glyph}
    >
      <a
        href={href}
        target="_blank"
        rel="noreferrer"
        className="chat-gh-pr-card__body"
        onClick={(event) => {
          if (openPullRequestInDrawer(event)) {
            event.preventDefault();
          }
        }}
      >
        <span className="chat-gh-pr-card__status">
          {pullRequestGlyphIcon(glyph, 13)}
          {statusLabel}
        </span>
        {customLabel ? (
          <span className="chat-gh-pr-card__label">
            {numberedLabel ? (
              <>
                {numberedLabel[1]}
                <span className="chat-gh-pr-card__num">{numberedLabel[2]}</span>
              </>
            ) : (
              customLabel
            )}
          </span>
        ) : (
          <>
            <span className="chat-gh-pr-card__repo">{repository}</span>
            <span className="chat-gh-pr-card__num">#{numberText}</span>
          </>
        )}
      </a>
      <a
        href={href}
        target="_blank"
        rel="noreferrer"
        className="chat-gh-pr-card__external"
        // The bar opens from the card's main link, so Tab passes it once.
        onFocus={(event) => event.stopPropagation()}
        aria-label={t("assistant.inbox.pullRequestDetail.viewOnGitHub")}
      >
        <ArrowUpRightIcon aria-hidden size={13} className="chat-gh-pr-card__ext" />
      </a>
    </span>
  );
  if (staticPreview) return card;
  return (
    <HoverCopyBar
      value={href}
      onOpen={(event) => {
        if (!openPullRequestInDrawer(event)) {
          window.open(href, "_blank", "noopener,noreferrer");
        }
      }}
      content={
        <>
          {title ? (
            <span className="text-[var(--text-primary)]">{title}</span>
          ) : (
            <SlashWrapText text={href} className="text-[var(--text-primary)]" />
          )}
          <span className="flex min-w-0 gap-2">
            <span className="min-w-0 tabular-nums">{repository} #{numberText}</span>
            {statusLabel && <span className="shrink-0">{statusLabel}</span>}
          </span>
        </>
      }
    >
      {card}
    </HoverCopyBar>
  );
}

function ConnectedGitHubPullRequestCard(
  props: GitHubPullRequestCardProps & { readonly statusStore: PullRequestStatusStore },
) {
  const snap = useSnapshot(props.statusStore);
  const key = pullRequestStatusKey(props.repository, props.prNumber);
  return <GitHubPullRequestCardView {...props} glyph={snap.glyphs[key]} title={snap.titles[key]} />;
}

export function GitHubPullRequestCard(props: GitHubPullRequestCardProps) {
  const statusStore = props.bridge?.statusStore;
  if (!statusStore) {
    return <GitHubPullRequestCardView {...props} />;
  }
  return <ConnectedGitHubPullRequestCard {...props} statusStore={statusStore} />;
}
