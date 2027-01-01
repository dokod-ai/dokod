import { createHash } from "node:crypto";
import { watch, type FSWatcher } from "node:fs";
import { mkdir, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import type { Session } from "@dokod/auth";
import { isMissing, writePrivate } from "../private-files.ts";

export type SessionAuth = {
  readSession: () => Promise<Session | undefined>;
  watchSession?: (onChange: () => void, onError: (error: unknown) => void) => Promise<() => void>;
};

export type SessionInvalidReason = "session-expired" | "signed-out";

export type SessionRecoveryResult =
  | { action: "retry"; session: Session }
  | { action: "fail" };

export const SESSION_EXPIRED_MESSAGE = "The sign-in expired. Sign in again.";
export const SESSION_EXPIRED_FILE = "session-expired.json";

export function sessionFingerprint(sessionId: string): string {
  return createHash("sha256").update(sessionId).digest("hex");
}

export async function writeSessionExpiredMarker(directory: string, sessionId: string): Promise<void> {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await writePrivate(join(directory, SESSION_EXPIRED_FILE), JSON.stringify({
    sessionIdHash: sessionFingerprint(sessionId),
    message: SESSION_EXPIRED_MESSAGE,
    expiredAt: Date.now(),
  }));
}

export async function readSessionExpiredMarker(directory: string, sessionId: string): Promise<string | undefined> {
  let raw: string;
  try {
    raw = await readFile(join(directory, SESSION_EXPIRED_FILE), "utf8");
  } catch (error) {
    if (isMissing(error)) return undefined;
    return undefined;
  }
  try {
    const parsed = JSON.parse(raw) as { sessionIdHash?: unknown; message?: unknown };
    if (parsed?.sessionIdHash === sessionFingerprint(sessionId) && typeof parsed.message === "string" && parsed.message) {
      return parsed.message;
    }
  } catch { /* Corrupt marker is ignored. */ }
  return undefined;
}

export function clearSessionExpiredMarker(directory: string): Promise<void> {
  return rm(join(directory, SESSION_EXPIRED_FILE), { force: true });
}

export function watchSessionExpiredMarker(
  directory: string,
  sessionId: string,
  onExpired: (message: string) => void,
): () => void {
  let closed = false;
  let notified = false;
  let watcher: FSWatcher | undefined;
  let checking = false;
  let pendingCheck = false;

  const check = async () => {
    if (closed || notified) return;
    if (checking) {
      pendingCheck = true;
      return;
    }
    checking = true;
    try {
      const message = await readSessionExpiredMarker(directory, sessionId);
      if (!closed && !notified && message) {
        notified = true;
        watcher?.close();
        watcher = undefined;
        onExpired(message);
      }
    } finally {
      checking = false;
      if (pendingCheck && !closed && !notified) {
        pendingCheck = false;
        void check();
      }
    }
  };

  try {
    watcher = watch(directory, () => { void check(); });
    watcher.on("error", () => {
      watcher?.close();
      watcher = undefined;
    });
    watcher.unref();
  } catch { /* Directory may not exist until Computer is enabled; callers can refresh after start. */ }

  void check();

  return () => {
    closed = true;
    watcher?.close();
    watcher = undefined;
  };
}

export function sameAccount(login: Pick<Session, "accountId" | "dokodOrigin">, current?: Pick<Session, "accountId" | "dokodOrigin">) {
  return login.accountId === current?.accountId && login.dokodOrigin === current?.dokodOrigin;
}

// macOS drops a file event now and then, mostly when it follows the opening of
// any watcher in this process. Without a second look, a missed sign-out would
// keep this Mac connected for the previous account.
const recheckMs = 5000;

/**
 * Tracks the active account's live dokod session via `@dokod/auth` (`watchSession`
 * + `readSession`). Same-account `sessionId` refreshes update in place; logout or
 * account switches fire `"signed-out"` immediately; concurrent `UNAUTHENTICATED`
 * errors for the same `usedSessionId` deduplicate into one disk re-read.
 */
export class SessionKeeper {
  private readonly initial: Session;
  private readonly auth: SessionAuth;
  private live: Session;
  private revision = 0;
  private invalidated?: SessionInvalidReason;
  private unwatch?: () => void;
  private timer?: NodeJS.Timeout;
  private closed = false;
  private syncChain: Promise<void> = Promise.resolve();
  private readonly inFlight = new Map<string, Promise<SessionRecoveryResult>>();
  private readonly listeners = new Set<(reason: SessionInvalidReason) => void>();

  constructor(
    initial: Session,
    auth: SessionAuth,
    onInvalidated?: (reason: SessionInvalidReason) => void,
  ) {
    this.initial = initial;
    this.auth = auth;
    this.live = initial;
    if (onInvalidated) this.listeners.add(onInvalidated);
  }

  get current(): Session {
    return this.live;
  }

  get invalidReason(): SessionInvalidReason | undefined {
    return this.invalidated;
  }

  onInvalidated(listener: (reason: SessionInvalidReason) => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  update(next: Session) {
    if (this.invalidated || !sameAccount(this.initial, next)) return;
    if (next.sessionId !== this.live.sessionId) {
      this.revision++;
      this.live = next;
    }
  }

  async start(): Promise<void> {
    if (this.closed) return;
    if (this.auth.watchSession && !this.unwatch) {
      const stopWatching = await this.auth.watchSession(
        () => { void this.sync(); },
        () => { this.invalidate("signed-out"); },
      );
      if (this.closed) {
        stopWatching();
        return;
      }
      this.unwatch = stopWatching;
      this.timer = setInterval(() => { void this.recheck(); }, recheckMs).unref();
    }
    // Close the read/subscribe window before serving requests or opening the channel.
    await this.sync();
  }

  // A failed read proves no change, so it must not disconnect a working Mac.
  private async recheck() {
    const next = await this.auth.readSession().catch(() => this.live);
    if (next?.sessionId !== this.live.sessionId || !sameAccount(this.initial, next)) await this.sync();
  }

  sync(): Promise<void> {
    const task = this.syncChain.then(async () => {
      if (this.closed || this.invalidated === "signed-out") return;
      const startedRevision = this.revision;
      let next: Session | undefined;
      try {
        next = await this.auth.readSession();
      } catch {
        this.invalidate("signed-out");
        return;
      }
      if (this.closed || this.invalidReason === "signed-out") return;
      if (!next || !sameAccount(this.initial, next)) {
        this.invalidate("signed-out");
        return;
      }
      // Do not let a stale read overwrite a newer session committed via update() or recovery.
      if (this.invalidReason || this.revision !== startedRevision) return;
      if (next.sessionId !== this.live.sessionId) {
        this.revision++;
        this.live = next;
      }
    });
    this.syncChain = task.catch(() => {});
    return task;
  }

  /**
   * Single-flight recovery keyed by `usedSessionId`.
   * Re-reads `auth.json` once across all concurrent callers that failed with
   * the same `usedSessionId`. Returns `"retry"` with the refreshed session if
   * disk moved to a newer same-account `sessionId`; otherwise fast-fails and
   * fires invalidation once.
   */
  recoverUnauthenticated(usedSessionId: string): Promise<SessionRecoveryResult> {
    if (this.invalidated || this.closed) {
      return Promise.resolve({ action: "fail" });
    }
    if (this.live.sessionId !== usedSessionId) {
      return Promise.resolve({ action: "retry", session: this.live });
    }
    const existing = this.inFlight.get(usedSessionId);
    if (existing) return existing;

    const promise = (async (): Promise<SessionRecoveryResult> => {
      const startedRevision = this.revision;
      let latest: Session | undefined;
      try {
        latest = await this.auth.readSession();
      } catch {
        this.invalidate("signed-out");
        return { action: "fail" };
      }
      if (this.closed || this.invalidated) return { action: "fail" };
      if (!latest) {
        this.invalidate("session-expired");
        return { action: "fail" };
      }
      if (!sameAccount(this.initial, latest)) {
        this.invalidate("signed-out");
        return { action: "fail" };
      }
      if (this.live.sessionId !== usedSessionId) {
        return { action: "retry", session: this.live };
      }
      if (latest.sessionId !== usedSessionId) {
        if (this.revision === startedRevision) {
          this.revision++;
          this.live = latest;
        }
        return { action: "retry", session: this.live };
      }
      this.invalidate("session-expired");
      return { action: "fail" };
    })().finally(() => {
      this.inFlight.delete(usedSessionId);
    });

    this.inFlight.set(usedSessionId, promise);
    return promise;
  }

  /**
   * Marks the session expired after a single retry with a refreshed session
   * still received `UNAUTHENTICATED`. Never triggers a second retry.
   */
  markSessionExpired(usedSessionId: string) {
    if (this.closed || this.invalidated) return;
    if (this.live.sessionId === usedSessionId) {
      this.invalidate("session-expired");
    }
  }

  private invalidate(reason: SessionInvalidReason) {
    if (this.invalidated === reason || this.invalidated === "signed-out") return;
    // Allow escalation from "session-expired" -> "signed-out" so a concurrent
    // logout or account switch still reaches the listeners.
    this.invalidated = reason;
    for (const listener of [...this.listeners]) {
      try { listener(reason); } catch { /* Listener isolation. */ }
    }
  }

  close() {
    this.closed = true;
    clearInterval(this.timer);
    this.unwatch?.();
    this.unwatch = undefined;
    this.listeners.clear();
  }
}
