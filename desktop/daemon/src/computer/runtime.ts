import type { NetworkDiagnostics } from "../network-diagnostics.js";
import { chmod, mkdir, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import type { Session } from "@dokod/auth";
import type { DaemonLog } from "../log.js";
import { ControlError } from "../control-contract.js";
import { nodeTransport, NodeError } from "../node-transport.js";
import { serveNodeChannel, upgradeRequired, type ComponentCall, type ComponentReply } from "../node-channel.js";
import type { ComputerComponent } from "./components.js";
import { applySnapshot, RegistrationChanged, type ComputerNode } from "./entry.js";
import type { Channel, ConnectionPath } from "./control.js";
import { keepAwake } from "./keep-awake.js";
import { loginEnvironment, runGateway } from "./gateway.js";
import { publishGateway, runOwner } from "./tunnel.js";
import { privateDir, writePrivate } from "../private-files.js";
import { WorkspaceService } from "./workspace.js";
import { agentImage } from "./components.js";
import { RPCService } from "./rpc.js";
import { RunRecovery } from "./run-recovery.js";
import { AgentSetup } from "./agent-setup.js";
import type { HostAgent } from "./host-agents.js";
import { SESSION_EXPIRED_MESSAGE, SessionKeeper, type SessionAuth } from "./session-keeper.js";

export type AgentHost = { socket: string; prewarm(): Promise<ComponentReply> };

type Options = ComputerComponent & {
  directory: string;
  root: string;
  agentHost(host?: AgentHost): void;
  /** Only on the account's first registration of this Mac. */
  hostAgents?(path: string, signal: AbortSignal): Promise<HostAgent[]>;
  session: Session;
  sessionKeeper?: SessionKeeper;
  auth?: SessionAuth;
  release: string;
  log: DaemonLog;
  diagnostics?: NetworkDiagnostics;
  node: ComputerNode;
  record(channel: Channel, message?: string): void;
  serviceChanged(name: "agent" | "workspace" | "gateway" | "published" | "owner", ready: boolean): void;
  pathChanged?(path: ConnectionPath): void;
};

export async function runComputer(options: Options, signal: AbortSignal) {
  const { log, session, release, record, directory, node, serviceChanged } = options;
  const config = node.configuration;
  const stop = new AbortController();
  const active = AbortSignal.any([signal, stop.signal]);
  const ownsKeeper = !options.sessionKeeper;
  const keeper = options.sessionKeeper ?? new SessionKeeper(
    session,
    options.auth ?? { readSession: async () => session },
  );
  // Account directories can exceed the macOS Unix socket path limit.
  const sockets = await mkdtemp("/tmp/dokod-computer-");
  await chmod(sockets, 0o700);
  await privateDir(sockets);
  // The native gateway captures existing PATH directories at startup.
  const cliBin = join(sockets, "bin");
  await mkdir(cliBin, { mode: 0o700 });
  const tunnel = join(sockets, "owner");
  const channel = nodeTransport(() => keeper.current, release, options.diagnostics).channel(node);
  // Sent once. An ending run sends nothing, so that it never waits for the network.
  if (options.diagnostics) options.diagnostics.telemetry.report = fact => {
    void channel.report({ ...fact, app_version: release }, AbortSignal.any([active, AbortSignal.timeout(10_000)]))
      .catch(() => {});
  };
  const workspace = new WorkspaceService(join(sockets, "workspace"), log, active, () => {
    void channel.report({ gateway_listening: true }, AbortSignal.any([active, AbortSignal.timeout(10_000)]))
      .catch(error => { if (!active.aborted) log.error("gateway listener report", error); });
  }, ready => options.diagnostics?.service("environment", ready));
  const vm = "dokod.agentvm.v1.AgentVM";
  const agent = new RPCService("dokod.agent.v1.AgentService", join(sockets, "agent"), vm + "/Status");
  // A cold VM start takes up to 60 s after reading its boot configuration.
  const prewarm = () => agent.call({ method: vm + "/Prewarm", request: {}, deadline_unix_ms: Date.now() + 90_000 });
  const recovery = new RunRecovery(channel.hasUnsettledRuns, {
    prewarm,
    status: () => agent.call({ method: vm + "/Status", request: {}, deadline_unix_ms: Date.now() + 5000 }),
  }, log);
  let setup: AgentSetup | undefined;
  async function execute(call: ComponentCall): Promise<ComponentReply> {
    const target = call.method.split("/", 1)[0];
    if (target === workspace.service) return workspace.call(call);
    if (target === agent.service || target === vm) {
      setup?.called(call);
      return agent.call(call);
    }
    return { error: "ERROR_CODE_UNSUPPORTED" };
  }

  let gatewayPort = 0;
  let hostInput: NodeJS.WritableStream | undefined;
  function expose(port: number) {
    gatewayPort = port;
    hostInput?.write(JSON.stringify({ gatewayPort }) + "\n");
  }
  const signingFile = join(sockets, "signing.json");
  const children: Promise<void>[] = [];
  const awake = keepAwake(log);
  let expiredRecorded = false;
  const markExpiredOnce = () => {
    if (expiredRecorded) return;
    expiredRecorded = true;
    record("sign-in-required", SESSION_EXPIRED_MESSAGE);
  };
  const unsubscribeKeeper = keeper.onInvalidated(reason => {
    if (reason === "signed-out") {
      stop.abort(new ControlError("UNAUTHENTICATED", "The shared login changed"));
      return;
    }
    markExpiredOnce();
    stop.abort(new ControlError("UNAUTHENTICATED", SESSION_EXPIRED_MESSAGE));
  });
  try {
    if (ownsKeeper) await keeper.start();
    active.throwIfAborted();
    await writePrivate(signingFile, JSON.stringify(config.signingDocument));
    const owner = runOwner(options.tunnel, directory, tunnel, config, log, active, ok => {
      serviceChanged("owner", ok);
      workspace.changed("owner", ok);
    }, (addresses, signal) => channel.report({ direct: { addresses } }, signal), {
      onChange: options.pathChanged,
      onReport: (event, signal) => channel.report({ tunnel_path: event }, signal),
    });
    const login = loginEnvironment(active);
    const { hostAgents } = options;
    if (hostAgents) setup = new AgentSetup(login.then(({ PATH }) => hostAgents(PATH, active)),
      config.computerId, () => keeper.current, log, active);
    children.push(
      owner.done,
      runGateway(options, login, cliBin, directory, config, signingFile, channel.clock, log, active, awake, async (address, running) => {
        const port = Number(address.split(":").at(-1));
        serviceChanged("gateway", true);
        workspace.gatewayChanged(port);
        try {
          await workspace.waitForFirstApply(running);
          expose(port);
          await publishGateway(tunnel, config, address, log, running, ok => serviceChanged("published", ok));
        } finally {
          expose(0);
          workspace.gatewayChanged(0);
          serviceChanged("gateway", false);
        }
      }),
      workspace.start({ name: "workspace", binary: options.workspace,
        args: ["serve", "--socket", workspace.socket, "--computer-id", config.computerId,
          "--access", options.access, "--tunnel-socket", tunnel, "--origin", keeper.current.dokodOrigin, "--node-credential-stdin"],
        input(stream) { stream.end(JSON.stringify(node.credential) + "\n"); },
      }, log, active, ok => {
        serviceChanged("workspace", ok);
        workspace.changed("workspace", ok);
      }),
      agent.start({ name: "agent", binary: options.agent,
        args: ["serve", "--socket", agent.socket,
          "--data", join(directory, "agent", "data.img"),
          "--image", agentImage(options.root),
          "--tunnel", options.tunnel],
        input(stream, running) {
          hostInput = stream;
          running.addEventListener("abort", () => { hostInput = undefined; }, { once: true });
          stream.write(JSON.stringify({ bootURL: keeper.current.dokodOrigin + node.path + "/agent-boot",
            credential: node.credential, gatewayPort }) + "\n");
        },
        shutdownMs: 20_000,
      }, log, active, ok => {
        options.agentHost(ok ? { socket: agent.socket, prewarm } : undefined);
        serviceChanged("agent", ok);
        recovery.hostChanged(ok);
        setup?.hostChanged(ok);
      }),
    );
    const open = async (openSignal: AbortSignal) => {
      for (let attempt = 0; attempt < 2; attempt++) {
        const usedSessionId = keeper.current.sessionId;
        try {
          return await channel.open(openSignal);
        } catch (error) {
          if (openSignal.aborted) throw error;
          if (error instanceof NodeError && error.reason === "UNAUTHENTICATED") {
            if (attempt === 0) {
              const recovery = await keeper.recoverUnauthenticated(usedSessionId);
              if (recovery.action === "retry") continue;
            } else {
              keeper.markSessionExpired(usedSessionId);
            }
          }
          throw error;
        }
      }
      throw new NodeError("UNAUTHENTICATED");
    };
    await serveNodeChannel({
      ...channel, open, execute, turnActivity: awake.turnActivity, diagnostics: options.diagnostics,
      record(state, message) {
        const connected = state === "connected";
        owner.channelChanged(connected);
        workspace.channelChanged(connected);
        recovery.channelChanged(connected);
        setup?.channelChanged(connected);
        record(state, message);
      },
      log: message => { if (!options.diagnostics) log.write("channel", message); },
      async snapshot(value) {
        const { preview, restartOwner } = await applySnapshot(directory, node, signingFile, value);
        if (restartOwner) {
          workspace.changed("owner", false);
          owner.restart();
        } else owner.refresh();
        workspace.snapshot(preview);
      },
    }, active);
  } catch (error) {
    if (signal.aborted) return;
    if (error instanceof NodeError && error.reason === "COMPUTER_DELETED") {
      record("unbound", error.message);
      return "deleted" as const;
    }
    if (upgradeRequired(error)) {
      log.write("computer", "upgrade-required");
      record("disconnected", "This version of the dokod Mac app is no longer supported. You must update it to continue");
      return "upgrade-required" as const;
    }
    if (error instanceof RegistrationChanged || (error instanceof NodeError && error.reason === "PERMISSION_DENIED")) {
      record("unbound", error.message);
      return;
    }
    if (keeper.invalidReason === "signed-out") {
      throw stop.signal.reason instanceof ControlError
        ? stop.signal.reason
        : new ControlError("UNAUTHENTICATED", "The shared login changed");
    }
    if ((error instanceof NodeError && error.reason === "UNAUTHENTICATED") ||
        (stop.signal.aborted && stop.signal.reason instanceof ControlError && stop.signal.reason.code === "UNAUTHENTICATED")) {
      markExpiredOnce();
      throw new ControlError("UNAUTHENTICATED", SESSION_EXPIRED_MESSAGE);
    }
    throw error;
  } finally {
    unsubscribeKeeper();
    if (ownsKeeper) keeper.close();
    stop.abort();
    await Promise.all(children).finally(awake.close);
    await rm(sockets, { recursive: true, force: true });
  }
}
