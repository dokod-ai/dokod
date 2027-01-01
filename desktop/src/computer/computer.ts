import { hostname } from "node:os";
import { DaemonUnavailableError } from "../../daemon/src/control-client.ts";
import type { DiskAccess } from "../../daemon/src/computer/disk-access.ts";
import { ControlError, type Session } from "../../daemon/src/control-contract.ts";
import type { DesktopDaemon } from "./daemon.ts";

export function localComputer(options: {
  currentSession: () => Promise<Session>;
  daemon: DesktopDaemon;
  diskAccess: (signal: AbortSignal, interactive: boolean) => Promise<DiskAccess>;
}) {
  const { currentSession, daemon } = options;
  const { call } = daemon;
  let pending: { controller: AbortController; result: ReturnType<typeof enable> } | undefined;
  let guide: { controller: AbortController; result: Promise<DiskAccess> } | undefined;

  function requestAccess() {
    if (daemon.updating) throw new ControlError("UNAVAILABLE", "Desktop is updating");
    if (guide) return guide.result;
    const controller = new AbortController();
    const result = options.diskAccess(controller.signal, true).then(access => {
      controller.signal.throwIfAborted();
      return access;
    }).finally(() => {
      if (guide?.controller === controller) guide = undefined;
    });
    guide = { controller, result };
    return result;
  }

  function cancelGuide() {
    guide?.controller.abort();
    guide = undefined;
  }

  async function status() {
    try {
      return await call("GET /components/computer", undefined, AbortSignal.timeout(5000));
    } catch (error) {
      if (!(error instanceof DaemonUnavailableError)) throw error;
      if (!await daemon.isEnabled()) return null;
      const expired = await daemon.sessionExpiredMessage();
      if (expired) {
        return {
          desired: "online", remoteExecutionAvailable: false,
          channel: "sign-in-required", message: expired,
        } as const;
      }
      // During an upgrade the old socket closes before the new daemon listens.
      return {
        desired: "online", remoteExecutionAvailable: false,
        channel: daemon.connecting ? "starting" : "stopped",
      } as const;
    }
  }

  // One localComputer per Desktop process. Later session changes also auto-connect.
  let launchPrewarmSent = false;
  let login: Session | undefined;
  let phase: "initializing" | "started" | "failed" | "standby" = "standby";

  async function enable(signal: AbortSignal, automatic: boolean, expectedAccount?: string) {
    const session = await currentSession();
    if (expectedAccount !== undefined && session.accountId !== expectedAccount)
      throw new ControlError("UNAUTHENTICATED", "The shared login changed");
    signal.throwIfAborted();
    await daemon.prepareForStart(automatic);
    signal.throwIfAborted();
    const { dokodOrigin, accountId, sessionId } = await currentSession();
    if (sessionId !== session.sessionId || accountId !== session.accountId)
      throw new ControlError("UNAUTHENTICATED", "The shared login changed");
    return daemon.start(signal, () => {
      const prewarm = automatic && !launchPrewarmSent;
      if (prewarm) launchPrewarmSent = true;
      return call("POST /components/computer/start",
        { dokodOrigin, accountId, ...(automatic && { automatic }), ...(prewarm && { prewarm }) },
        AbortSignal.any([signal, AbortSignal.timeout(800_000)]));
    });
  }

  function start(automatic: boolean, expectedAccount?: string) {
    if (pending) return pending.result;
    phase = "initializing";
    const controller = new AbortController();
    const result = enable(controller.signal, automatic, expectedAccount).then(state => {
      controller.signal.throwIfAborted();
      phase = "started";
      return state;
    }).catch(error => {
      if (!controller.signal.aborted) phase = "failed";
      throw error;
    }).finally(() => {
      if (pending?.controller === controller) pending = undefined;
    });
    pending = { controller, result };
    return result;
  }

  async function sessionChanged(current?: Session, request?: typeof fetch) {
    cancel();
    login = current;
    phase = current ? "initializing" : "standby";
    try {
      await daemon.sessionChanged(current, request, () => start(true, current?.accountId));
      if (login === current && !pending && phase === "initializing") phase = "standby";
    } catch (error) {
      if (login !== current || error instanceof Error && error.name === "AbortError") return;
      phase = "failed";
      throw error;
    }
  }

  async function initialization(accountId: string) {
    // The page may ask while its own sign-in is still being saved here.
    await currentSession();
    const current = login;
    if (!current || current.accountId !== accountId)
      throw new ControlError("UNAUTHENTICATED", "The shared login changed");
    const { computerId, preference } = await daemon.binding(current);
    const session = await currentSession();
    if (current !== login || session.sessionId !== current.sessionId || session.accountId !== accountId)
      throw new ControlError("UNAUTHENTICATED", "The shared login changed");
    return {
      name: hostname(), computerId, progress: daemon.installProgress,
      phase: preference === false && !pending ? "standby" : phase,
    };
  }

  function cancel() {
    phase = "standby";
    daemon.cancelCheck();
    pending?.controller.abort();
    pending = undefined;
    cancelGuide();
  }

  async function stop() {
    cancel();
    try {
      return await call("POST /components/computer/stop", undefined, AbortSignal.timeout(60_000));
    } catch (error) {
      if (!(error instanceof DaemonUnavailableError)) throw error;
      await daemon.disable();
      return null;
    }
  }

  return {
    status,
    sessionChanged,
    initialization,
    start: (accountId?: string) => start(false, accountId),
    stop,
    cancel,
    cancelGuide,
    diskAccess: () => options.diskAccess(AbortSignal.timeout(25_000), false),
    openDiskSettings: requestAccess,
  };
}
