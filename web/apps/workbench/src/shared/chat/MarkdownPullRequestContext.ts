import { createContext } from "react";
import type { TaskPullRequest } from "@dokod/sdk";
import {
  parsePreviewOriginUrl,
  type PreviewOriginTarget,
  type QuoteOriginLocate,
} from "./previewOriginUrl";

export type { PreviewOriginTarget, QuoteOriginLocate } from "./previewOriginUrl";

export type PullRequestLinkTab = "summary" | "files" | "checks";

export type PullRequestStatusGlyph = "open" | "draft" | "merged" | "closed";

export interface PullRequestStatusStore {
  readonly glyphs: Readonly<Record<string, PullRequestStatusGlyph | undefined>>;
  readonly titles: Readonly<Record<string, string | undefined>>;
}

export interface OpenPullRequestOptions {
  readonly collection?: readonly TaskPullRequest[];
  readonly externalUrl?: string;
  /** Opened from a link in a conversation; "Ask doko" then keeps it open beside the conversation. */
  readonly fromLink?: boolean;
  /** Optional text passage and location hint to scroll to and highlight once loaded. */
  readonly locate?: QuoteOriginLocate;
}

export interface PullRequestGitHubConnectionGate {
  readonly store: {
    readonly githubConnection: {
      readonly phase: string;
      readonly connection?: { readonly status?: string } | null;
    };
  };
  loadGitHubConnection(options?: { force?: boolean }): Promise<void>;
}

export function buildGitHubPullRequestUrl(
  repository: string,
  number: number,
  tab: PullRequestLinkTab,
): string {
  const suffix = tab === "files" ? "/files" : tab === "checks" ? "/checks" : "";
  return `https://github.com/${repository}/pull/${number}${suffix}`;
}

/** The pull request and tab a GitHub address names, or null for any other address. */
export function parseGitHubPullRequestUrl(url: string): {
  readonly repository: string;
  readonly number: number;
  readonly tab: PullRequestLinkTab;
  readonly fragment: string;
} | null {
  const match = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)(\/files|\/checks)?\/?(?:\?[^#]*)?(?:#(.*))?$/i.exec(url.trim());
  if (!match) return null;
  const path = match[3]?.toLowerCase();
  return {
    repository: match[1]!,
    number: Number(match[2]),
    tab: path === "/files" ? "files" : path === "/checks" ? "checks" : "summary",
    fragment: match[4] ?? "",
  };
}

/** Opens the place a quote comes from: a pull request in its panel, a dokod preview in the sidebar, anything else in a new tab. */
export function openQuoteOrigin(
  url: string,
  bridge: MarkdownPullRequestBridge | undefined,
  options?: {
    readonly title?: string;
    readonly locate?: QuoteOriginLocate;
  },
): void {
  const pullRequest = parseGitHubPullRequestUrl(url);
  if (
    pullRequest &&
    bridge?.openPullRequest(pullRequest.repository, pullRequest.number, pullRequest.tab, {
      externalUrl: url,
      ...(options?.locate ? { locate: options.locate } : {}),
    })
  ) {
    return;
  }
  const previewTarget = parsePreviewOriginUrl(url);
  if (
    previewTarget &&
    bridge?.openPreviewOrigin?.(previewTarget, {
      ...(options?.title ? { title: options.title } : {}),
      ...(options?.locate ? { locate: options.locate } : {}),
    })
  ) {
    return;
  }
  window.open(url, "_blank", "noopener,noreferrer");
}

/**
 * Decides whether a pull request link click opens inside the Workbench drawer
 * or externally on GitHub.
 *
 * When GitHub connection status is still `idle` or `loading` (e.g. deferred
 * past first paint), it immediately starts/claims `loadGitHubConnection()` and
 * intercepts the default navigation so connected users still land in the
 * in-app drawer rather than jumping out to GitHub prematurely.
 */
export function openPullRequestWithGitHubCheck(input: {
  readonly repository: string;
  readonly number: number;
  readonly tab: PullRequestLinkTab;
  readonly options?: OpenPullRequestOptions;
  readonly computers: PullRequestGitHubConnectionGate;
  readonly isStale: () => boolean;
  readonly openInDrawer: () => void;
  readonly openExternal: (url: string) => void;
}): boolean {
  const { repository, number, tab, options, computers, isStale, openInDrawer, openExternal } = input;
  const gh = computers.store.githubConnection;
  if (gh.connection?.status === "connected") {
    openInDrawer();
    return true;
  }
  if (gh.phase === "idle" || gh.phase === "loading") {
    void computers.loadGitHubConnection().then(
      () => {
        if (isStale()) return;
        if (computers.store.githubConnection.connection?.status === "connected") {
          openInDrawer();
        } else {
          openExternal(options?.externalUrl || buildGitHubPullRequestUrl(repository, number, tab));
        }
      },
      () => {
        if (isStale()) return;
        openExternal(options?.externalUrl || buildGitHubPullRequestUrl(repository, number, tab));
      },
    );
    return true;
  }
  return false;
}

export interface MarkdownPullRequestBridge {
  openPullRequest(
    repository: string,
    number: number,
    tab: PullRequestLinkTab,
    options?: OpenPullRequestOptions,
  ): boolean;
  /** Set by a conversation for the messages it shows, so links in them open with `fromLink`. */
  readonly inConversation?: boolean;
  /** Opens a dokod HTML preview or document file referenced by a quote chip. */
  openPreviewOrigin?(
    target: PreviewOriginTarget,
    options?: {
      readonly title?: string;
      readonly locate?: QuoteOriginLocate;
    },
  ): boolean;
  /** Valtio proxy store mapping normalized "owner/repo#number" to resolved glyph state and title. */
  readonly statusStore?: PullRequestStatusStore;
  /** Requests lazy status resolution once a PR chip becomes visible in the viewport. */
  observePullRequest?(repository: string, number: number): void;
}

export function pullRequestStatusKey(repository: string, number: number): string {
  return `${repository.trim().toLowerCase()}#${number}`;
}

export function pullRequestStatusGlyph(status: {
  readonly state: string;
  readonly merged?: boolean;
  readonly draft?: boolean;
}): PullRequestStatusGlyph {
  if (status.merged) return "merged";
  if (status.state === "closed") return "closed";
  if (status.draft) return "draft";
  return "open";
}

export const MarkdownPullRequestContext = createContext<MarkdownPullRequestBridge | undefined>(undefined);
