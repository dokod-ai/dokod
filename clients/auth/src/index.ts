import { DokodClientError, DokodServerError, getSessionAccount } from "@dokod/sdk/account-session";
import {
  AccountLoginError, AccountTransportError, createAccountLoginClient, createAccountSessionFetch, validSessionId,
} from "@dokod/sdk/account-login";
import { AuthError, createStore, deploymentFor, type Deployment, type Session } from "./store.js";

export { AuthError, type Deployment, type Session };

export interface AuthOptions extends Deployment {
  /** Defaults to ~/.dokod. Use an isolated directory for a different deployment. */
  stateDir?: string;
  fetch?: typeof fetch;
}

// Keep SDK classes, transport details and local paths inside the package.
async function result<T>(operation: Promise<T>, signal?: AbortSignal): Promise<T> {
  try {
    return await operation;
  } catch (error) {
    if (error instanceof AuthError) throw error;
    if (signal?.aborted) throw new AuthError("CANCELED", "Authentication canceled");
    if (error instanceof DokodServerError && error.reason === "UNAUTHENTICATED")
      throw new AuthError("UNAUTHENTICATED", "Sign in again");
    if (error instanceof AccountTransportError || (error instanceof DokodClientError &&
        (error.kind === "NETWORK_UNCONFIRMED" || error.kind === "REQUEST_TIMEOUT")))
      throw new AuthError("NETWORK", "Could not reach the authentication service");
    if (error instanceof AccountLoginError || error instanceof DokodServerError || error instanceof DokodClientError)
      throw new AuthError("UNAVAILABLE", "Authentication service could not complete the request");
    throw new AuthError("STORAGE", "Could not access local authentication state");
  }
}

export function createAuth(options: AuthOptions) {
  const deployment = deploymentFor(options);
  const store = createStore(deployment, options.stateDir);
  const fetcher = options.fetch ?? globalThis.fetch;
  const client = createAccountLoginClient({ ...deployment, fetch: fetcher });

  async function accountFor(sessionId: string, signal: AbortSignal, expectedId?: string) {
    const baseUrl = deployment.dokodOrigin;
    const account = await getSessionAccount({
      baseUrl, fetch: createAccountSessionFetch(baseUrl, sessionId, fetcher), requestTimeoutMs: 20_000,
    }, signal);
    if (!account || typeof account.id !== "string" || !account.id || typeof account.displayName !== "string" ||
        (expectedId !== undefined && account.id !== expectedId))
      throw new AuthError("INVALID_ACCOUNT", "Unexpected dokod account identity");
    return { id: account.id, displayName: account.displayName, avatarUrl: account.avatarUrl };
  }

  /** Validate the committed session with dokod. A transport failure is not a logout. */
  async function status(signal: AbortSignal) {
    const session = await store.readSession();
    if (session) return accountFor(session.sessionId, signal, session.accountId);
  }

  async function recover(signal: AbortSignal) {
    const pending = await store.readPending();
    if (!pending) return;
    await client.revoke(pending.sessionId, signal);
    await store.discardPending();
  }

  async function accept(sessionId: string, signal: AbortSignal) {
    let staged = false;
    try {
      await store.stage(sessionId);
      staged = true;
      const account = await accountFor(sessionId, signal);
      await store.stage(sessionId, account.id);
      signal.throwIfAborted();
      await store.commit();
      return account;
    } catch (error) {
      // A session that is not kept must not stay valid at Account.
      try {
        await client.revoke(sessionId, AbortSignal.timeout(20_000));
      } catch {
        if (!staged) {
          try {
            await store.stage(sessionId);
          } catch {
            throw new AuthError("STORAGE", "Could neither revoke nor retain the new session for cleanup");
          }
        }
        throw new AuthError("CLEANUP_PENDING", "Could not revoke the new session. Sign in or out again");
      }
      if (staged) await store.discardPending();
      throw error;
    }
  }

  /**
   * Keep the session the host's own page just signed in with. A login that is
   * still valid always wins, so a page can never move this device to another account.
   */
  function adopt(sessionId: string, signal: AbortSignal) {
    return store.exclusive(async () => {
      if (!validSessionId(sessionId)) throw new AuthError("INVALID_ACCOUNT", "Invalid dokod session");
      signal.throwIfAborted();
      await recover(signal);
      try {
        const current = await status(signal);
        if (current) return current;
      } catch (error) {
        if (!(error instanceof DokodServerError && error.reason === "UNAUTHENTICATED")) throw error;
        await store.remove();
      }
      return accept(sessionId, signal);
    });
  }

  function logout(signal: AbortSignal) {
    return store.exclusive(async () => {
      signal.throwIfAborted();
      await recover(signal);
      const session = await store.readSession();
      if (!session) return;
      signal.throwIfAborted();
      await client.revoke(session.sessionId, signal);
      await store.remove();
    });
  }

  return {
    adopt: (sessionId: string, signal: AbortSignal) => result(adopt(sessionId, signal), signal),
    logout: (signal: AbortSignal) => result(logout(signal), signal),
    status: (signal: AbortSignal) => result(status(signal), signal),
    readSession: () => result(store.readSession()),
    watchSession: (onChange: () => void, onError: (error: AuthError) => void) =>
      result(store.watchSession(onChange, onError)),
  };
}
