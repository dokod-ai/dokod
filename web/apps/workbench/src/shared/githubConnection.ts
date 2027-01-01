import {
  DokodServerError,
  type GitHubAuthorization,
  type GitHubAuthorizationOptions,
  type GitHubConnection,
} from "@dokod/sdk";
import { t } from "../i18n";
import { errorMessage } from "./errors";
import { desktopReturnTarget, isDesktopShell } from "./desktopShell";

type AuthorizeGitHub = (signal: AbortSignal, options?: GitHubAuthorizationOptions) => Promise<GitHubAuthorization>;
type GitHubConnectionSnapshot = Pick<GitHubConnection, "status" | "revision" | "userId">;
type ReadGitHubConnection = (signal: AbortSignal) => Promise<GitHubConnectionSnapshot>;

function isAuthorizationSettled(
  before: GitHubConnectionSnapshot,
  current: GitHubConnectionSnapshot,
): boolean {
  if (current.status !== "connected") return false;
  if (before.status !== "connected") return true;
  return current.revision !== before.revision || current.userId !== before.userId;
}

export function githubConnectionError(error: unknown): string {
  const code = error instanceof DokodServerError ? error.reason : "";
  switch (code) {
    case "ALREADY_EXISTS":
      return t("common.githubErrors.alreadyExists");
    case "GITHUB_REAUTH_REQUIRED":
      return t("common.githubErrors.reauthRequired");
    case "GITHUB_ORG_OAUTH_RESTRICTED":
      return t("common.githubErrors.orgOauthRestricted");
    case "GITHUB_REPOSITORY_ADMIN_REQUIRED":
      return t("common.githubErrors.repoAdminRequired");
    case "GITHUB_WEBHOOK_LIMIT_REACHED":
      return t("common.githubErrors.webhookLimitReached");
    case "UNIMPLEMENTED":
      return t("common.githubErrors.unimplemented");
    default:
      return errorMessage(error);
  }
}

export function gitHubCallbackInput(raw: string) {
  const url = new URL(raw);
  const input = {
    code: url.searchParams.get("code") ?? "",
    state: url.searchParams.get("state") ?? "",
    denied: url.searchParams.has("error"),
  };
  if (url.search) window.history.replaceState(window.history.state, "", url.pathname);
  return input;
}

export function gitHubCallbackChannel(state: string): BroadcastChannel {
  return new BroadcastChannel(`dokod.github.callback.${state}`);
}

export async function connectGitHub(
  authorize: AuthorizeGitHub,
  signal: AbortSignal,
  beforeSelect?: () => Promise<boolean>,
  readConnection?: ReadGitHubConnection,
): Promise<boolean> {
  if (isDesktopShell()) {
    return connectGitHubExternally(authorize, signal, beforeSelect, readConnection);
  }
  const popup = window.open("", "_blank");
  if (!popup) throw new Error(t("common.githubErrors.popupBlocked"));
  popup.opener = null;
  let channel: BroadcastChannel | undefined;
  try {
    if (beforeSelect && !(await beforeSelect())) return false;
    const authorization = await authorize(AbortSignal.any([signal, AbortSignal.timeout(15_000)]));
    const url = new URL(authorization.authorizeUrl);
    const state = url.searchParams.get("state");
    if (!state) throw new Error(t("common.githubErrors.invalidAuthUrl"));
    const messages = channel = gitHubCallbackChannel(state);
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(10 * 60_000)]);
    deadline.throwIfAborted();
    return await new Promise<boolean>((resolve, reject) => {
      const cleanup = () => {
        clearInterval(closed);
        deadline.removeEventListener("abort", abort);
      };
      const abort = () => { cleanup(); reject(deadline.reason); };
      const closed = setInterval(() => {
        if (popup.closed) { cleanup(); resolve(false); }
      }, 500);
      messages.onmessage = ({ data }) => {
        if (data?.status === "connected") {
          cleanup();
          resolve(true);
        } else if (data?.status === "failed" && typeof data.message === "string") {
          cleanup();
          reject(new Error(data.message));
        }
      };
      deadline.addEventListener("abort", abort, { once: true });
      popup.location.href = url.href;
    });
  } finally {
    channel?.close();
    if (!popup.closed) popup.close();
  }
}

/**
 * The desktop shell opens the authorization page in the system browser and
 * gives the page no popup, so completion is observed by asking the account
 * whether the connection is now live whenever the window regains focus.
 */
async function connectGitHubExternally(
  authorize: AuthorizeGitHub,
  signal: AbortSignal,
  beforeSelect?: () => Promise<boolean>,
  readConnection?: ReadGitHubConnection,
): Promise<boolean> {
  if (beforeSelect && !(await beforeSelect())) return false;
  if (!readConnection) throw new Error(t("common.githubErrors.popupBlocked"));
  const startSignal = AbortSignal.any([signal, AbortSignal.timeout(15_000)]);
  const [before, authorization] = await Promise.all([
    readConnection(startSignal),
    authorize(startSignal, { returnTarget: desktopReturnTarget() }),
  ]);
  const url = new URL(authorization.authorizeUrl);
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new Error(t("common.githubErrors.invalidAuthUrl"));
  }
  window.open(url.href, "_blank", "noopener,noreferrer");
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(10 * 60_000)]);
  deadline.throwIfAborted();
  return await new Promise<boolean>((resolve, reject) => {
    let settled = false;
    let checking = false;
    let timer: ReturnType<typeof setInterval> | undefined;
    const cleanup = () => {
      if (timer !== undefined) clearInterval(timer);
      window.removeEventListener("focus", onFocus);
      deadline.removeEventListener("abort", onAbort);
    };
    const settle = (value: boolean, error?: unknown) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (error === undefined) resolve(value);
      else reject(error);
    };
    const check = async () => {
      if (settled || checking || deadline.aborted) return;
      checking = true;
      try {
        if (isAuthorizationSettled(before, await readConnection(deadline))) settle(true);
      } catch {
        // Not connected yet; keep waiting for the next focus or poll.
      } finally {
        checking = false;
      }
    };
    const onFocus = () => { void check(); };
    const onAbort = () => settle(false, deadline.reason);
    timer = setInterval(() => { void check(); }, 2000);
    window.addEventListener("focus", onFocus);
    deadline.addEventListener("abort", onAbort, { once: true });
    void check();
  });
}
