import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { createInterface } from "node:readline";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { callDaemon, DaemonUnavailableError } from "../../daemon/src/control-client.ts";
import { installedVersions } from "../../daemon/src/computer/installed.ts";
import { readComponentRelease } from "../../daemon/src/computer/release.ts";
import { supportDirectory } from "../../daemon/src/paths.ts";
import { computerDirectory, connectionPreference, enabled, migrateComputerDirectory, setEnabled, type Account } from "../../daemon/src/account.ts";
import { clearDeletedComputer, computerNode } from "../../daemon/src/computer/registration.ts";
import { readSessionExpiredMarker, sessionFingerprint, watchSessionExpiredMarker } from "../../daemon/src/computer/session-keeper.ts";
import { ControlError, type Session } from "../../daemon/src/control-contract.ts";
import { launchUserAgent } from "./launch-agent.ts";

export type DesktopDaemon = ReturnType<typeof desktopDaemon>;

// Manual startup and automatic restore share the same launchd connection.
export function desktopDaemon(
  version?: string,
  call = callDaemon,
  launch = launchUserAgent,
  root = supportDirectory(),
  onSessionExpired?: (message: string, session: Session) => void,
) {
  let account: Account | undefined;
  let currentSession: Session | undefined;
  let unwatchExpired: (() => void) | undefined;
  let promptedSessionHash: string | undefined;
  let checking: AbortController | undefined;
  let directoryChange: Promise<void> | undefined;
  let installing: Promise<void> | undefined;
  let retryInstall: (() => Promise<void>) | undefined;
  let installProgress: number | null = null;
  let connecting: Promise<boolean> | undefined;
  let updating = false;
  const starts = new Set<Promise<unknown>>();

  async function installComputer(resources: string, signal: AbortSignal, progress: (value: number) => void) {
    const release = await readComponentRelease(join(resources, "components.json"));
    // The version directory is published only after the image is ready.
    // A switched app also retires older files for Macs that stay disabled.
    const versions = await installedVersions(root);
    if (versions.length === 1 && versions[0] === release.version) return;
    const helper = join(resources, "../Helpers/dokod-daemon");
    const task = promisify(execFile)(helper, ["--install-computer"], {
      signal, env: { HOME: process.env.HOME, PATH: process.env.PATH },
    });
    createInterface({ input: task.child.stdout! }).on("line", line => progress(Number(line)));
    await task;
  }

  function prepareComputer(resources: string, signal: AbortSignal, notify?: (value: number | null) => void) {
    if (installing) return installing;
    retryInstall = undefined;
    installing = installComputer(resources, signal, value => {
      installProgress = value;
      notify?.(value);
    }).catch(error => {
      retryInstall = () => prepareComputer(resources, signal, notify);
      throw error;
    }).finally(() => {
      installing = undefined;
      if (installProgress !== null) {
        installProgress = null;
        notify?.(null);
      }
    });
    return installing;
  }

  async function status() {
    try { return await call("GET /status", undefined, AbortSignal.timeout(5000)); }
    catch (error) { if (!(error instanceof DaemonUnavailableError)) throw error; }
  }

  async function exit() {
    try { await call("POST /exit", undefined, AbortSignal.timeout(60_000)); }
    catch (error) { if (!(error instanceof DaemonUnavailableError)) throw error; }
  }

  // A timed-out /exit can still be cleaning up. Never send work to a
  // daemon reporting that it is exiting.
  async function connect() {
    const ready = AbortSignal.timeout(60_000);
    let lastLaunch: number | undefined;
    let retiring = false;
    for (;;) {
      const current = await status();
      ready.throwIfAborted();
      if (current && !current.exiting) {
        if (!version || current.version === version) return lastLaunch === undefined;
        if (!retiring) {
          retiring = true;
          await exit();
          continue;
        }
      } else if (!current && (lastLaunch === undefined || performance.now() - lastLaunch >= 1000)) {
        // The socket closes before launchd releases the old job. A successful
        // kickstart in that gap does nothing, so retry until /status answers.
        await launch(ready);
        lastLaunch = performance.now();
        continue;
      }
      await delay(200, undefined, { signal: ready });
    }
  }

  function stopExpiredWatch() {
    unwatchExpired?.();
    unwatchExpired = undefined;
  }

  function refreshExpiredWatch() {
    stopExpiredWatch();
    const login = currentSession;
    if (!login || !onSessionExpired) return;
    const hash = sessionFingerprint(login.sessionId);
    if (promptedSessionHash === hash) return;
    const dir = computerDirectory(root, login);
    unwatchExpired = watchSessionExpiredMarker(dir, login.sessionId, message => {
      if (currentSession?.sessionId !== login.sessionId || promptedSessionHash === hash) return;
      promptedSessionHash = hash;
      onSessionExpired(message, login);
    });
  }

  async function start<T>(signal: AbortSignal, run: (reused: boolean) => Promise<T>) {
    // Manual enable supersedes a pending read. Finish migration or deletion before registration.
    signal.throwIfAborted();
    checking?.abort();
    if (directoryChange) await directoryChange;
    signal.throwIfAborted();
    if (updating) throw new ControlError("UNAVAILABLE", "Desktop is updating");
    const pending = (connecting ??= connect().finally(() => { connecting = undefined; })).then(reused => {
      signal.throwIfAborted();
      return run(reused);
    });
    starts.add(pending);
    try {
      const result = await pending;
      refreshExpiredWatch();
      return result;
    } finally { starts.delete(pending); }
  }

  async function checkDisabled(login: Session, request: typeof fetch, signal: AbortSignal) {
    const directory = computerDirectory(root, login);
    const node = await computerNode(directory);
    if (!node || signal.aborted) return;
    const id = node.configuration.computerId;
    const url = new URL("/v1/computer/" + encodeURIComponent(id), login.dokodOrigin);
    const deleted = await request(url, {
      headers: { cookie: "session_id=" + login.sessionId }, credentials: "omit",
      redirect: "error", cache: "no-store", signal,
    }).then(async response => response.ok && (await response.json()).code === "COMPUTER_DELETED")
      .catch(() => false);
    if (!deleted || signal.aborted) return;
    // The live daemon owns shutdown and cleanup, including work accepted
    // before the previous Desktop quit. Never unlink a disk it could be using.
    const live = await status();
    if (live?.busy || live?.exiting || await enabled(directory)) return;
    const saved = await computerNode(directory);
    if (signal.aborted || updating || saved?.configuration.computerId !== id || saved.credential !== node.credential) return;
    directoryChange = clearDeletedComputer(directory).finally(() => { directoryChange = undefined; });
    await directoryChange;
  }

  async function resume(login?: Session, request: typeof fetch = fetch, initialize?: () => Promise<unknown>) {
    const current = account;
    if (updating || !current) return;
    const check = login && new AbortController();
    if (check) {
      checking = check;
      if (directoryChange) await directoryChange;
      if (check.signal.aborted || updating) return;
      // A manual app replacement can leave the old daemon using the VM disk.
      directoryChange = migrateComputerDirectory(root, current, exit).finally(() => { directoryChange = undefined; });
      await directoryChange;
    }
    if (current !== account || check?.signal.aborted) return;
    if (initialize) {
      const directory = computerDirectory(root, current);
      const preference = await connectionPreference(directory);
      // Older clients removed the flag on stop and left an empty directory after deletion.
      const stopped = preference === false || (preference === undefined && existsSync(directory));
      if (current !== account || check?.signal.aborted) return;
      if (!stopped) {
        await initialize();
        return;
      }
    }
    // Check the account and switch after installation, before starting
    // the connection timeout. A stop or sign-out may have happened meanwhile.
    if (installing) await installing.catch(() => {});
    const on = await enabled(computerDirectory(root, current));
    if (current !== account || updating || check?.signal.aborted) return;
    if (!on) {
      if (login && check && starts.size === 0 && !directoryChange)
        await checkDisabled(login, request, AbortSignal.any([check.signal, AbortSignal.timeout(10_000)]));
      return;
    }
    if (login && await readSessionExpiredMarker(computerDirectory(root, login), login.sessionId)) {
      return;
    }
    await start(AbortSignal.timeout(60_000), async reused => {
      // A newly launched daemon restores before listening. A live daemon
      // may still be draining the previous login or have an idle socket.
      if (reused && current === account)
        await call("POST /resume", undefined, AbortSignal.timeout(60_000));
    });
  }

  return {
    call, start, exit, resume: () => resume(),
    get connecting() { return connecting !== undefined; },
    prepareComputer,
    get installProgress() { return installProgress; },
    get installing() { return installing; },
    async prepareForStart(automatic: boolean) {
      if (updating) throw new ControlError("UNAVAILABLE", "Desktop is updating");
      const failure = new ControlError("INSTALL_FAILED", "Could not prepare the local workspace");
      if (automatic) {
        await installing?.catch(() => {});
        // A newly launched daemon restores enabled Macs before listening.
        // Let start join that recovery even if Desktop's installation failed.
        if (retryInstall && !await this.isEnabled()) throw failure;
        return;
      }
      try { await (installing ?? retryInstall?.()); }
      catch { throw failure; }
    },
    get updating() { return updating; },
    sessionChanged(current?: Session, request?: typeof fetch, initialize?: () => Promise<unknown>) {
      checking?.abort();
      currentSession = current;
      account = current && { accountId: current.accountId, dokodOrigin: current.dokodOrigin };
      if (!current || promptedSessionHash !== sessionFingerprint(current.sessionId)) {
        promptedSessionHash = undefined;
      }
      refreshExpiredWatch();
      return resume(current, request, initialize).then(value => {
        if (currentSession === current) refreshExpiredWatch();
        return value;
      });
    },
    async sessionExpiredMessage() {
      const login = currentSession;
      if (!login) return undefined;
      return readSessionExpiredMarker(computerDirectory(root, login), login.sessionId);
    },
    close() {
      stopExpiredWatch();
    },
    cancelCheck() { checking?.abort(); },
    async binding(login: Session) {
      if (directoryChange) await directoryChange;
      const directory = computerDirectory(root, login);
      const node = await computerNode(directory);
      return { computerId: node?.configuration.computerId, preference: await connectionPreference(directory) };
    },
    async isEnabled() {
      const current = account;
      return !!current && await enabled(computerDirectory(root, current)) && current === account;
    },
    async disable() {
      // A stopped daemon cannot answer the stop request.
      const current = account;
      if (directoryChange) await directoryChange;
      if (current) await setEnabled(computerDirectory(root, current), false);
    },
    async pauseStarts() {
      updating = true;
      checking?.abort();
      await directoryChange;
      // A user can retry installation while the restart dialog is open.
      await installing?.catch(() => {});
      await Promise.allSettled(starts);
      // A previous Desktop may have quit while the daemon was installing.
      while ((await status())?.busy) await delay(250);
    },
    allowStarts() { updating = false; },
  };
}
