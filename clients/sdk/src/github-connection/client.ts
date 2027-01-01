import type { DokodTransport } from "../transport/client.js";
import {
  type AuthorizationReturnTarget,
  parseAuthorizationReturnTarget,
  returnTargetBody,
} from "../authorization-return.js";

export interface GitHubRepository {
  repositoryId: string;
  name: string;
  fullName: string;
  htmlUrl: string;
  defaultBranch: string;
  private: boolean;
  admin: boolean;
}

export interface GitHubRepositoryFile {
  path: string;
  sha: string;
  /** File bytes encoded in base64. */
  content: string;
}

export interface GitHubConnection {
  userId: string;
  status: "disconnected" | "connected" | "reauth_required";
  login: string;
  enabled: boolean;
  manageUrl: string;
  scopes: string[];
  revision: string;
}

export interface GitHubAuthorization {
  authorizeUrl: string;
}

export interface GitHubAuthorizationOptions {
  /** Where the browser returns after authorizing; the web workbench omits it. */
  returnTarget?: AuthorizationReturnTarget;
}

/** The connection a finished authorization produced and the return target it started with. */
export interface CompletedGitHubAuthorization extends GitHubConnection {
  returnTarget: AuthorizationReturnTarget;
}

export interface GitHubPullRequestRef {
  repository: string;
  number: number;
}

export interface GitHubPullRequestStatus {
  repository: string;
  number: number;
  state: "open" | "closed";
  merged: boolean;
  draft: boolean;
  title?: string;
}

export const MAX_GITHUB_PULL_REQUEST_STATUS_BATCH = 50;

function normalizeConnection(result: Partial<GitHubConnection> | null | undefined): GitHubConnection {
  return {
    userId: result?.userId ?? "",
    status: result?.status ?? "disconnected",
    login: result?.login ?? "",
    enabled: Boolean(result?.enabled),
    manageUrl: result?.manageUrl ?? "",
    scopes: result?.scopes ?? [],
    revision: result?.revision ?? "0",
  };
}

export function createGitHubConnectionClient({ api }: DokodTransport<"gitHubConnection">) {
  return {
    async connection(signal: AbortSignal): Promise<GitHubConnection> {
      const result = await api.getGitHubConnection<GitHubConnection>(signal);
      return normalizeConnection(result);
    },
    async verify(signal: AbortSignal, options?: { force?: boolean }): Promise<GitHubConnection> {
      const result = await api.verifyGitHubConnection<GitHubConnection>(signal, {
        body: { force: Boolean(options?.force) },
      });
      return normalizeConnection(result);
    },
    authorize: (signal: AbortSignal, options: GitHubAuthorizationOptions = {}) =>
      api.startGitHubAuthorization<GitHubAuthorization>(signal, { body: returnTargetBody(options.returnTarget) }),
    async completeAuthorization(state: string, code: string, signal: AbortSignal): Promise<CompletedGitHubAuthorization> {
      const result = await api.completeGitHubAuthorization<CompletedGitHubAuthorization>(signal, {
        body: { state, code },
        timeoutMs: 30_000,
      });
      return { ...normalizeConnection(result), returnTarget: parseAuthorizationReturnTarget(result?.returnTarget) };
    },
    async disconnect(signal: AbortSignal): Promise<void> {
      await api.disconnectGitHub(signal);
    },
    async repositories(page: string, signal: AbortSignal) {
      const result = await api.listAccountGitHubRepositories<{ repositories?: GitHubRepository[]; nextPage?: string }>(
        signal,
        { query: { page: page || undefined } },
      );
      return { repositories: result.repositories ?? [], nextPage: result.nextPage ?? "" };
    },
    async readRepositoryFile(repositoryId: string, file: string, ref: string, signal: AbortSignal) {
      const result = await api.readAccountGitHubRepositoryFile<GitHubRepositoryFile>(signal, {
        path: { repositoryId },
        query: { path: file, ref: ref || undefined },
      });
      return { ...result, content: result.content ?? "" };
    },
    async pullRequestStatuses(
      pullRequests: readonly GitHubPullRequestRef[],
      signal: AbortSignal,
    ): Promise<GitHubPullRequestStatus[]> {
      const result = await api.batchGetGitHubPullRequestStatuses<{
        statuses?: GitHubPullRequestStatus[];
      }>(signal, {
        body: { pullRequests },
      });
      return result.statuses ?? [];
    },
  };
}

export type GitHubConnectionClient = ReturnType<typeof createGitHubConnectionClient>;
