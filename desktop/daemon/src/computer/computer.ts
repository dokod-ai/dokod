import { PathMeasure } from "../path-measure.js";
import { NetworkDiagnostics } from "../network-diagnostics.js";
import { mkdir } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { createAuth, type AuthOptions, type Session } from "@dokod/auth";
import { admitted, desktopUserAgent } from "../admission.js";
import { computerFetch } from "../mac-fetch.js";
import { runComputer, type AgentHost } from "./runtime.js";
import { rpcCode } from "../diagnostic-fields.js";
import { computerNode, forgetComputerNode, clearDeletedComputer } from "./registration.js";
import type { HostAgent } from "./host-agents.js";
import { registerComputer, type MacHome } from "./entry.js";
import { ComputerComponents } from "./components.js";
import type { ComputerStatus, StartRequest } from "./control.js";
import { ControlError } from "../control-contract.js";
import type { DaemonLog } from "../log.js";
import { computerDirectory, connectionPreference, enabled, migrateComputerDirectory, setEnabled, type Account } from "../account.js";
import { privateDir } from "../private-files.js";
import {
  clearSessionExpiredMarker,
  readSessionExpiredMarker,
  sameAccount,
  SESSION_EXPIRED_MESSAGE,
  SessionKeeper,
  writeSessionExpiredMarker,
} from "./session-keeper.js";

export type ComputerOptions = {
  /** DokodDaemon's owner-private data directory. */
  root: string;
  home: MacHome;
  /** Defaults to the same ~/.dokod as the CLI and Electron. */
  auth: AuthOptions;
  components: () => Promise<ComputerComponents>;
  log: DaemonLog;
  logFile: string;
  version: string;
  onIdle: () => void;
  /** Agents installed on this Mac outside dokod. PATH is the login shell's. */
  hostAgents: (path: string, signal: AbortSignal) => Promise<HostAgent[]>;
};

type LocalState = Pick<ComputerStatus, "channel" | "services" | "message" | "gateway" | "connectionPath"> & { owner: boolean; published: boolean };
const stopped: LocalState = { channel: "stopped", gateway: false, published: false, owner: false, services: { workspace: false, agent: false } };
// start waits this long for the channel's first outcome.
const startBudgetMs = 85_000;

type Start = { signal: AbortSignal; automatic?: boolean };
type Run = {
  session: Session; keeper: SessionKeeper; stop: AbortController; ready: Promise<void>; done: Promise<void>;
  prewarmPending?: boolean;
};

export class Computer {
  private readonly auth;
  private active?: Run;
  private starting = false;
  private agentHost?: AgentHost;
  private state: LocalState = stopped;

  constructor(private readonly options: ComputerOptions) {
    this.auth = createAuth(options.auth);
  }

  get running() { return !!this.active; }

  static forApp(options: Omit<ComputerOptions, "components">, manifest: string) {
    // Keep this process bound to the manifest it first loaded.
    let installed: Promise<ComputerComponents> | undefined;
    return new Computer({
      ...options,
      components: () => installed ??= ComputerComponents.forApp(options.root, manifest),
    });
  }

  async prepareUpdate(signal: AbortSignal) {
    const packages = await this.options.components();
    await packages.prepareUpdate(signal);
  }

  async removeOlder() {
    const packages = await this.options.components();
    await packages.removeOlder();
  }

  private directory(account: Account) {
    return computerDirectory(this.options.root, account);
  }

  async status(): Promise<ComputerStatus> {
    let session: Session | undefined;
    let state: LocalState;
    try {
      session = await this.auth.readSession();
      state = this.active && !sameAccount(this.active.session, session) ? stopped : this.state;
    } catch {
      state = { ...stopped, channel: "sign-in-required" };
    }
    const root = session && this.directory(session);
    if (!this.active && session && root && state.channel === "stopped") {
      const expired = await readSessionExpiredMarker(root, session.sessionId);
      if (expired) state = { ...stopped, channel: "sign-in-required", message: expired };
    }
    const node = root ? await computerNode(root) : undefined;
    const components = await this.options.components();
    const component = await components.current();
    return {
      component: { installed: !!component, ...(component ? { version: component.version } : {}), expected: components.expected },
      registration: node ? { saved: true, computerId: node.configuration.computerId } : { saved: false },
      ...(state.services.agent ? { agentSocket: this.agentHost?.socket } : {}),
      desired: root && await enabled(root) ? "online" : "standby",
      channel: state.channel,
      services: state.services,
      gateway: state.gateway,
      remoteExecutionAvailable: state.channel === "connected" && state.owner && state.published,
      ...(state.connectionPath ? { connectionPath: state.connectionPath } : {}),
      ...(state.message ? { message: state.message } : {}),
      log: this.options.logFile,
    };
  }

  // Control writes are serialized. Restore starts in the background so a
  // stop request can interrupt even a long installation.
  async resume(signal = new AbortController().signal) {
    await this.open(signal);
  }

  async start(request: StartRequest, signal: AbortSignal) {
    if (!request?.accountId) throw new ControlError("INVALID_ARGUMENT", "An account is required");
    const packages = await this.options.components();
    const installed = await packages.current();
    const timeout = AbortSignal.timeout(startBudgetMs + (installed ? 0 : 450_000));
    try {
      await this.open(AbortSignal.any([signal, timeout]), request);
    } catch (error) {
      if (timeout.aborted && !signal.aborted)
        throw new ControlError("UNAVAILABLE", `Local Computer startup timed out. Details: ${this.options.logFile}`);
      throw error;
    }
    return this.status();
  }

  private async open(signal: AbortSignal, requested?: StartRequest) {
    this.starting = true;
    try {
      const session = await this.auth.readSession();
      if (requested && (!session || session.dokodOrigin !== requested.dokodOrigin || session.accountId !== requested.accountId))
        throw new ControlError("UNAUTHENTICATED", "Sign in to dokod again");
      if (this.active && (!sameAccount(this.active.session, session) || this.active.stop.signal.aborted || Boolean(this.active.keeper.invalidReason)))
        await this.close();
      else if (this.active && session)
        this.active.keeper.update(session);
      if (!session) return;
      // At macOS login the LaunchAgent may run without Desktop.
      await migrateComputerDirectory(this.options.root, session);
      if (!requested && !await enabled(this.directory(session))) return;
      if (requested?.automatic && await connectionPreference(this.directory(session)) === false)
        throw new ControlError("FAILED_PRECONDITION", "Computer was disconnected");
      signal.throwIfAborted();
      await clearSessionExpiredMarker(this.directory(session)).catch(() => {});
      const existing = this.active;
      const run = existing ?? this.launch(session, requested && { signal, automatic: requested.automatic });
      if (!requested) return;

      // Cancelling a manual request must not tear down a previous restore.
      const cancelled = Promise.withResolvers<never>();
      const abort = () => cancelled.reject(signal.reason);
      signal.addEventListener("abort", abort, { once: true });
      try {
        await Promise.race([run.ready, cancelled.promise]);
        run.stop.signal.throwIfAborted();
        if (!existing) await setEnabled(this.directory(session), true);
        if (requested.prewarm) {
          run.prewarmPending = true;
          this.prewarmIfReady();
        }
      } catch (error) {
        if (!existing) await this.close();
        throw error;
      } finally {
        signal.removeEventListener("abort", abort);
      }
    } finally {
      this.starting = false;
    }
  }

  // Desktop can join a live daemon or arrive before either readiness signal.
  // Consume the request before dispatch so reconnects and host restarts never repeat it.
  private prewarmIfReady() {
    const run = this.active;
    if (!run?.prewarmPending || run.stop.signal.aborted || this.state.channel !== "connected" || !this.agentHost) return;
    run.prewarmPending = false;
    const failed = (reason: unknown) => this.options.log.component({
      event: "agent.prewarm", component: "agent", outcome: "start_failed", reason: rpcCode(reason),
    });
    void this.agentHost.prewarm().then(({ error, connectCode }) => {
      if (error || connectCode) failed(error ?? connectCode);
      else this.options.log.component({ event: "agent.prewarm", component: "agent", outcome: "started" });
    }, () => failed("unavailable"));
  }

  async stop() {
    const session = await this.auth.readSession();
    if (session) {
      await setEnabled(this.directory(session), false);
      await clearSessionExpiredMarker(this.directory(session)).catch(() => {});
    }
    await this.exit();
    return this.status();
  }

  // Shutdown and account changes leave the preference intact.
  async close() {
    this.active?.stop.abort();
    await this.active?.done;
  }

  async exit() {
    if (!this.active) return this.options.onIdle();
    await this.close();
  }

  private launch(session: Session, start?: Start) {
    const stop = new AbortController();
    const keeper = new SessionKeeper(session, this.auth, reason => {
      if (reason === "signed-out") {
        stop.abort(new ControlError("UNAUTHENTICATED", "The shared login changed"));
      } else if (reason === "session-expired") {
        stop.abort(new ControlError("UNAUTHENTICATED", SESSION_EXPIRED_MESSAGE));
      }
    });
    const ready = Promise.withResolvers<void>();
    const done = this.run(session, keeper, stop, ready.resolve, start)
      .catch(error => {
        ready.reject(error);
        if (!stop.signal.aborted) this.options.log.error("computer", error);
      })
      .finally(() => {
        // Without a transport error the channel can only finish on exit or revocation.
        ready.reject(stop.signal.reason ??
          new ControlError("FAILED_PRECONDITION", "Enable Computer again to register this Mac"));
        this.active = undefined;
        // A switch drains the old run before launching the new account.
        if (!this.starting) this.options.onIdle();
      });
    if (!start) void ready.promise.catch(() => {});
    this.active = { session, keeper, stop, ready: ready.promise, done };
    return this.active;
  }

  private async run(session: Session, keeper: SessionKeeper, stop: AbortController, ready: () => void, start?: Start) {
    const { signal } = stop;
    const diagnostics = new NetworkDiagnostics(this.options.log, session.dokodOrigin, signal);
    this.state = { ...stopped, channel: "starting" };
    try {
      // Close the read/subscribe window before installing or registering.
      await keeper.start();
      signal.throwIfAborted();
      await this.connect(keeper, signal, ready, diagnostics, start);
    } finally {
      diagnostics.close();
      const expiredSessionId = keeper.invalidReason === "session-expired" ? keeper.current.sessionId : undefined;
      keeper.close();
      if (expiredSessionId) {
        await writeSessionExpiredMarker(this.directory(session), expiredSessionId).catch(() => {});
      }
      if (signal.aborted) {
        this.state = signal.reason instanceof ControlError && signal.reason.code === "UNAUTHENTICATED"
          ? { ...stopped, channel: "sign-in-required",
              ...(signal.reason.message === SESSION_EXPIRED_MESSAGE ? { message: SESSION_EXPIRED_MESSAGE } : {}) }
          : stopped;
      } else if (this.state.channel === "sign-in-required") {
        this.state = { ...stopped, channel: "sign-in-required", ...(this.state.message ? { message: this.state.message } : {}) };
      } else if (this.state.channel === "starting") this.state = stopped;
      else if (this.state.channel === "connected") this.state = { ...stopped, channel: "disconnected" };
    }
  }

  private async connect(keeper: SessionKeeper, signal: AbortSignal, ready: () => void, diagnostics: NetworkDiagnostics, start?: Start) {
    const packages = await this.options.components();
    const component = await packages.ensure(signal);
    const directory = this.directory(keeper.current);
    await mkdir(directory, { recursive: true, mode: 0o700 });
    await privateDir(directory);
    const { log, version: release } = this.options;
    signal.throwIfAborted();
    let node = await computerNode(directory);
    // A transient disconnect acknowledges Enable but says nothing about
    // the saved registration. Only the initial manual startup may replace it.
    let replace = node && start && !start.automatic ? AbortSignal.any([signal, start.signal]) : undefined;
    const register = async (active: AbortSignal) => {
      const path = new PathMeasure();
      try {
        const node = await registerComputer(directory, keeper.current, this.options.home, active, path);
        diagnostics.registration(path, false);
        return node;
      } catch (error) {
        if (!active.aborted) diagnostics.registration(path, true);
        throw error;
      }
    };
    let first = false;
    if (!node && start) {
      // An interrupted first registration may be retried by Desktop. A LaunchAgent
      // alone must never enroll a Mac or replace a lost registration.
      const preference = await connectionPreference(directory);
      first = preference === undefined || preference === "pending";
      if (start.automatic) {
        if (!first) throw new ControlError("FAILED_PRECONDITION", "Reconnect this Mac to register it again");
        await setEnabled(directory, "pending");
      }
      node = await register(signal);
    }
    signal.throwIfAborted();
    if (!node) {
      this.state = { ...stopped, channel: "unbound" };
      await setEnabled(directory, false);
      await forgetComputerNode(directory);
      return;
    }
    for (;;) {
      const outcome = await runComputer({
        ...component, directory, session: keeper.current, sessionKeeper: keeper, release, log, node, diagnostics, root: this.options.root,
        agentHost: host => {
          this.agentHost = host;
          if (host) this.prewarmIfReady();
        },
        // Stop, revocation and deletion leave a preference behind, so none of
        // them makes a later registration the first.
        hostAgents: first ? this.options.hostAgents : undefined,
        record: (channel, message) => {
          if (channel !== "connected" && channel !== "disconnected") log.write("computer", channel);
          this.state = { ...this.state, channel, message };
          if (channel === "connected") {
            replace = undefined;
            this.prewarmIfReady();
          }
          if (!signal.aborted && (channel === "connected" || channel === "disconnected")) ready();
        },
        serviceChanged: (name, available) => {
          diagnostics.service(name, available);
          this.state = name === "workspace" || name === "agent"
            ? { ...this.state, services: { ...this.state.services, [name]: available } }
            : { ...this.state, [name]: available };
        },
        pathChanged: connectionPath => {
          this.state = { ...this.state, connectionPath };
        },
      }, signal);
      if (outcome === "upgrade-required") {
        // Every component has stopped. Stay, so that a lowered minimum brings this Mac back.
        const ask = (url: URL, init: RequestInit) =>
          computerFetch(url, { ...init, headers: { "user-agent": desktopUserAgent(release) } });
        do await delay(60_000, undefined, { signal }); while (!await admitted(keeper.current.dokodOrigin, ask, signal));
        continue;
      }
      if (outcome !== "deleted") break;
      if (signal.aborted || !sameAccount(keeper.current, await this.auth.readSession())) return;
      if (!replace || replace.aborted) return clearDeletedComputer(directory);
      // The first disconnect may already have committed the user's switch.
      await clearDeletedComputer(directory, { keepEnabled: true });
      try {
        replace.throwIfAborted();
        node = await register(replace);
      } catch (error) {
        await setEnabled(directory, false);
        throw error;
      }
      replace = undefined;
    }
    if (this.state.channel === "unbound") {
      await setEnabled(directory, false);
      await forgetComputerNode(directory);
    }
  }
}
