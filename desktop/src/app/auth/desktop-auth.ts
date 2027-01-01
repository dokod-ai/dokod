import { constants } from "node:fs";
import { open, rm } from "node:fs/promises";
import { join } from "node:path";
import { AuthError, createAuth, type AuthOptions, type Session } from "@dokod/auth";
import { admitted } from "../../../daemon/src/admission.ts";
import { OFFICIAL_APP_ORIGIN } from "../../../daemon/src/config.ts";
import { isMissing, writePrivate } from "../../../daemon/src/private-files.ts";
import { ControlError } from "../../../daemon/src/control-contract.ts";
import type { Messages } from "../i18n/messages.ts";
import { sessionCookie, type SessionCookieValue } from "./session-cookie.ts";

export interface WorkbenchCookies {
  set(value: SessionCookieValue): Promise<void>;
  remove(url: string, name: string): Promise<void>;
  /** A restarted network service reads cookies back from disk only. */
  flushStore(): Promise<void>;
}

/** Make the workbench cookie match the shared session, on disk as well. */
export async function writeSessionCookie(cookies: WorkbenchCookies, origin: string, sessionId?: string) {
  if (sessionId) await cookies.set(sessionCookie(origin, sessionId));
  else await cookies.remove(origin, "session_id");
  await cookies.flushStore();
}

const previousOrigin = "https://dokod.ai";

// The minimum version can change while the app stays open for days. A refused app asks more often, to
// work again soon after the minimum is lowered.
const recheckMs = 10 * 60_000;
const refusedRecheckMs = 60_000;

function productionStateDirectory(options: AuthOptions) {
  return options.dokodOrigin === OFFICIAL_APP_ORIGIN && options.accountOrigin === OFFICIAL_APP_ORIGIN &&
    options.appId === "dokod" && options.stateDir;
}

// The auth library reads pending sessions only on login/logout. They may not
// have an account ID yet, and must never be promoted to the active session.
async function migratePendingSession(options: AuthOptions) {
  const dir = productionStateDirectory(options);
  if (!dir) return;
  const path = join(dir, "auth.pending.json");
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK).catch(error => {
    if (!isMissing(error)) throw error;
  });
  if (!file) return;
  try {
    // Replacing an untrusted file with a private copy would bypass the
    // storage checks @dokod/auth applies before sending a revocation.
    const stat = await file.stat();
    if (!stat.isFile() || stat.uid !== process.getuid?.() || (stat.mode & 0o077) || stat.size > 16384) return;
    let pending;
    try { pending = JSON.parse(await file.readFile("utf8")); }
    catch { throw new AuthError("STORAGE", "Could not read the pending session"); }
    if (pending?.dokodOrigin !== previousOrigin || pending.accountOrigin !== previousOrigin ||
        pending.appId !== options.appId) return;
    await writePrivate(path, JSON.stringify({ ...pending, dokodOrigin: options.dokodOrigin, accountOrigin: options.accountOrigin }));
  } finally {
    await file.close();
  }
}

async function clearStaleProductionSession(options: AuthOptions) {
  const dir = productionStateDirectory(options);
  if (!dir) return false;
  const previous = createAuth({ ...options, dokodOrigin: previousOrigin, accountOrigin: previousOrigin });
  if (!await previous.readSession()) return false;
  await rm(join(dir, "auth.json"), { force: true });
  return true;
}

/**
 * `onSession` follows the login this Mac may use: none while Server refuses this version. The first
 * call waits for Server's first answer, or for the lack of one.
 */
export async function connectDesktopAuth(
  options: AuthOptions,
  cookies: WorkbenchCookies,
  reload: () => void,
  onError: (error: unknown) => void,
  onSession?: (session: Session | undefined) => void,
) {
  const auth = createAuth(options);
  let applied: Session | undefined;
  let initializing = true;
  let signingOut = false;
  let tail = Promise.resolve();
  const closed = new AbortController();
  /** Unknown until the first answer. */
  let refused: boolean | undefined;
  let told: { session: Session | undefined } | undefined;
  let recheck: ReturnType<typeof setTimeout> | undefined;

  // Without a login there is nothing to take away, and signing in asks again.
  function scheduleRecheck() {
    clearTimeout(recheck);
    if (closed.signal.aborted || (!refused && !applied)) return;
    recheck = setTimeout(() => void askAdmission(), refused ? refusedRecheckMs : recheckMs);
  }

  function tell() {
    if (refused === undefined) return;
    scheduleRecheck();
    const session = refused ? undefined : applied;
    if (told && told.session?.sessionId === session?.sessionId) return;
    told = { session };
    onSession?.(session);
  }

  async function askAdmission() {
    const answer = await admitted(options.dokodOrigin, options.fetch ?? fetch, closed.signal);
    if (closed.signal.aborted) return;
    refused = answer === undefined ? refused ?? false : !answer;
    tell();
  }

  // Serialize file notifications with local commits. A slow cookie write must
  // never overwrite the result of a newer logout or account switch.
  function sync(force = false) {
    const next = tail.then(async () => {
      const current = await auth.readSession().catch(async error => {
        if (initializing && error instanceof AuthError && error.code === "CONFIG" && await clearStaleProductionSession(options)) {
          return undefined;
        }
        await writeSessionCookie(cookies, options.dokodOrigin);
        const signedIn = applied;
        applied = undefined;
        tell();
        if (signedIn) reload();
        throw error;
      });
      const changed = applied?.sessionId !== current?.sessionId;
      const signedIn = !applied && current;
      if (!force && !changed) return;
      await writeSessionCookie(cookies, options.dokodOrigin, current?.sessionId);
      applied = current;
      tell();
      // Nobody asked while this Mac was signed out.
      if (signedIn && !initializing) void askAdmission();
      if (changed && !initializing && !(signingOut && !current)) reload();
    });
    tail = next.catch(() => {});
    return next;
  }

  const unwatch = await auth.watchSession(() => {
    // Startup reports its own failure; a late event for the same file must not repeat it.
    void sync().catch(error => { if (!initializing) onError(error); });
  }, onError);
  try {
    await sync(true);
  } catch (error) {
    unwatch();
    throw error;
  }
  initializing = false;
  // The window does not wait for this: the page asks Server itself.
  const firstAnswer = askAdmission();

  return {
    close() {
      closed.abort();
      clearTimeout(recheck);
      unwatch();
    },
    /** Keep the session the page just signed in with, so this Mac can use it too. */
    adopt(sessionId: string, signal: AbortSignal) {
      const next = tail.then(async () => {
        if (sessionId === applied?.sessionId) return;
        try {
          await migratePendingSession(options);
          await auth.adopt(sessionId, signal);
        } catch (error) {
          // The page must not stay signed in to an account this Mac does not have.
          await writeSessionCookie(cookies, options.dokodOrigin, applied?.sessionId);
          reload();
          await askAdmission();
          // The page now shows the update, which says why the sign-in did not hold.
          if (refused) return;
          throw error;
        }
        applied = await auth.readSession();
        await writeSessionCookie(cookies, options.dokodOrigin, applied?.sessionId);
        tell();
        // A login that was still valid stayed; the page has to show it again.
        if (applied?.sessionId !== sessionId) reload();
      });
      tail = next.catch(() => {});
      return next;
    },
    async logout(signal: AbortSignal) {
      signingOut = true;
      try {
        await migratePendingSession(options);
        await auth.logout(signal);
        // Let the workbench finish its normal sign-out cleanup and navigation.
        await sync(true);
      } finally {
        signingOut = false;
      }
    },
    async currentSession() {
      // Enrollment and channel open authenticate with Server. Here we only
      // need to know that the workbench still represents the shared login,
      // including one the page has only just signed in to.
      await tail;
      await firstAnswer;
      // The page may already be back after the minimum was lowered.
      if (refused) await askAdmission();
      if (refused) throw new ControlError("UNAUTHENTICATED", "This version of the dokod Mac app is no longer supported. You must update it to continue");
      const current = await auth.readSession();
      if (current && current.accountId === applied?.accountId && current.sessionId === applied.sessionId) return current;
      throw new ControlError("UNAUTHENTICATED", "Sign in to dokod again");
    },
  };
}

export function authMessage(error: unknown, text: Messages["auth"]) {
  if (error instanceof AuthError) {
    switch (error.code) {
      case "BUSY": return text.busy;
      case "CONFIG": return text.config;
      case "STORAGE": return text.storage;
      case "UNAUTHENTICATED": return text.unauthenticated;
      case "NETWORK": case "UNAVAILABLE": case "CLEANUP_PENDING": return text.network;
    }
  }
}
