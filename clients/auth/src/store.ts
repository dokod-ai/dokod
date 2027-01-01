import { randomUUID } from "node:crypto";
import { constants, watch } from "node:fs";
import { lstat, mkdir, open, readdir, rename, rmdir, unlink, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { validSessionId } from "@dokod/sdk/account-login";

export interface Deployment {
  dokodOrigin: string;
  accountOrigin: string;
  appId: string;
}

export interface Session extends Deployment {
  accountId: string;
  sessionId: string;
}

export class AuthError extends Error {
  constructor(
    readonly code: "CONFIG" | "STORAGE" | "BUSY" | "INVALID_ACCOUNT" | "CLEANUP_PENDING"
      | "UNAUTHENTICATED" | "NETWORK" | "UNAVAILABLE" | "CANCELED",
    message: string,
  ) {
    super(message);
    this.name = "AuthError";
  }
}

function origin(value: string) {
  const url = URL.parse(value);
  if (!url || url.username || url.password || url.pathname !== "/" || url.search || url.hash ||
      (url.protocol !== "https:" &&
        !(url.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)))) {
    throw new AuthError("CONFIG", "Expected an HTTPS service origin or HTTP loopback");
  }
  return url.origin;
}

export function deploymentFor({ dokodOrigin, accountOrigin, appId }: Deployment): Deployment {
  if (typeof appId !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(appId))
    throw new AuthError("CONFIG", "Invalid Account application");
  return { dokodOrigin: origin(dokodOrigin), accountOrigin: origin(accountOrigin), appId };
}

const active = "auth.json";
const pending = "auth.pending.json";

function ownedByUser(info: { uid: number; mode: number }, forbidden: number) {
  return process.platform === "win32" || (info.uid === process.getuid?.() && (info.mode & forbidden) === 0);
}

// Publish a populated directory atomically. A contender can only unlink the
// exact marker it observed, never a replacement owner's marker.
async function release(path: string, marker: string) {
  await unlink(join(path, marker)).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
  });
  // Another contender may already have replaced the empty directory.
  await rmdir(path).catch(() => {});
}

async function acquire(candidate: string, path: string) {
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      await rename(candidate, path);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== "ENOTEMPTY" && code !== "EEXIST" && !(process.platform === "win32" && code === "EPERM"))
        throw error;
    }
    let entries;
    try {
      entries = await readdir(path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
      throw error;
    }
    if (!entries.length) {
      await rmdir(path).catch(() => {});
      continue;
    }
    const marker = entries[0];
    const match = /^([1-9]\d*)-[a-f0-9-]{36}$/.exec(marker);
    if (entries.length !== 1 || !match) throw new AuthError("STORAGE", "Invalid auth lock");
    try {
      process.kill(Number(match[1]), 0);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ESRCH") {
        await release(path, marker);
        continue;
      }
    }
    break;
  }
  throw new AuthError("BUSY", "Another login or logout is in progress");
}

export function createStore(deployment: Deployment, dir = join(homedir(), ".dokod")) {
  if (!isAbsolute(dir)) throw new AuthError("CONFIG", "Expected an absolute auth directory");

  async function directory(create: boolean) {
    if (create) await mkdir(dir, { recursive: true, mode: 0o700 });
    const info = await lstat(dir);
    if (!info.isDirectory() || !ownedByUser(info, 0o022))
      throw new AuthError("STORAGE", "Use an auth directory owned by you without group or public write access");
  }

  async function read(name: typeof active | typeof pending) {
    let file;
    try {
      await directory(false);
      file = await open(join(dir, name), constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | constants.O_NONBLOCK);
      const stat = await file.stat();
      if (!stat.isFile() || !ownedByUser(stat, 0o077) || stat.size > 16_384)
        throw new AuthError("STORAGE", "Expected a private auth file owned by the current user (0600)");
      const value: Partial<Session> | null = JSON.parse(await file.readFile("utf8"));
      if (!value || !validSessionId(value.sessionId))
        throw new AuthError("STORAGE", "Invalid saved session");
      if (value.dokodOrigin !== deployment.dokodOrigin || value.accountOrigin !== deployment.accountOrigin ||
          value.appId !== deployment.appId)
        throw new AuthError("CONFIG", "Saved session belongs to another deployment. Use a separate auth directory");
      return { ...deployment, sessionId: value.sessionId, accountId: value.accountId };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      if (error instanceof AuthError) throw error;
      throw new AuthError("STORAGE", "Could not read the private auth file");
    } finally {
      await file?.close();
    }
  }

  async function readSession(): Promise<Session | undefined> {
    const value = await read(active);
    if (!value) return undefined;
    if (typeof value.accountId !== "string" || !value.accountId)
      throw new AuthError("STORAGE", "Missing saved account identity");
    return { ...value, accountId: value.accountId };
  }

  // Keep an issued session recoverable until dokod confirms its account.
  // Promoting the pending file also removes the revocation obligation atomically.
  async function stage(sessionId: string, accountId?: string) {
    const temp = join(dir, ".auth-" + randomUUID());
    const file = await open(temp, "wx", 0o600);
    try {
      try {
        await file.writeFile(JSON.stringify({ ...deployment, sessionId, accountId }) + "\n");
        await file.sync();
      } finally {
        await file.close();
      }
      await rename(temp, join(dir, pending));
    } finally {
      await unlink(temp).catch(() => {});
    }
  }

  async function exclusive<T>(work: () => Promise<T>) {
    await directory(true);
    const path = join(dir, "auth.lock");
    const marker = process.pid + "-" + randomUUID();
    const candidate = join(dir, ".auth-lock-" + marker);
    await mkdir(candidate, { mode: 0o700 });
    let held = false;
    try {
      await writeFile(join(candidate, marker), "", { mode: 0o600, flag: "wx" });
      await acquire(candidate, path);
      held = true;
      return await work();
    } finally {
      await release(held ? path : candidate, marker).catch(() => {});
    }
  }

  // Atomic replacement changes the file's inode. Watch its parent, including
  // before the first login. Re-read on notification, as events can coalesce.
  async function watchSession(onChange: () => void, onError: (error: AuthError) => void) {
    await directory(true);
    const watcher = watch(dir, { persistent: false }, (_, name) => {
      if (name === null || name === active) onChange();
    });
    watcher.on("error", () => onError(new AuthError("STORAGE", "Could not watch the auth directory")));
    return () => watcher.close();
  }

  return {
    readSession, watchSession, exclusive, stage,
    readPending: () => read(pending),
    discardPending: () => unlink(join(dir, pending)),
    commit: () => rename(join(dir, pending), join(dir, active)),
    remove: () => unlink(join(dir, active)),
  };
}
