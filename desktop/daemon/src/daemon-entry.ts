import { useSystemNetwork } from "./mac-fetch.js";
import { homedir } from "node:os";
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { logDirectory, socketPath, supportDirectory } from "./paths.js";
import { authOptions } from "./account.js";
import { serveControl } from "./control-server.js";
import { ComputerComponents } from "./computer/components.js";
import { Computer } from "./computer/computer.js";
import { detectAgents } from "./computer/host-agents.js";
import { DaemonLog, logPath } from "./log.js";
import { failure } from "./diagnostic-fields.js";
import { privateDir } from "./private-files.js";

declare const DESKTOP_VERSION: string;

// DokodDaemon: dokod.app/Contents/Helpers/dokod-daemon, a Node single
// executable registered as the app's LaunchAgent. launchd starts it at login
// and restarts it after crashes. A normal stop or sign-out exits successfully.
async function main() {
  // dokod.app/Contents, from Contents/Helpers/dokod-daemon.
  const contents = dirname(dirname(process.execPath));
  useSystemNetwork(join(contents, "Helpers", "dokod-proxy"));
  const root = supportDirectory();
  await mkdir(root, { recursive: true, mode: 0o700 });
  await privateDir(root);
  const manifest = join(contents, "Resources", "components.json");
  // Desktop can install shared files before sign-in, without starting a
  // login item, reading a session, requesting permissions or serving RPCs.
  if (process.argv.includes("--install-computer")) {
    const stop = new AbortController();
    process.once("SIGTERM", () => stop.abort());
    const packages = await ComputerComponents.forApp(root, manifest);
    await packages.ensure(AbortSignal.any([stop.signal, AbortSignal.timeout(750_000)]),
      percent => console.log(percent));
    // A daemon left running across a manual app replacement can still
    // be using its old release. Let that service own cleanup while live.
    if (!existsSync(socketPath(root))) {
      // A cleanup failure must not prevent using the verified installation.
      await packages.removeOlder().catch(() => console.error("Could not remove older Computer releases"));
    }
    return;
  }
  await mkdir(logDirectory(), { recursive: true, mode: 0o700 });
  const log = DaemonLog.open(logDirectory(), DESKTOP_VERSION);
  process.on("uncaughtException", error => {
    log.flushNetwork();
    log.error("daemon crash", error);
    process.exit(1);
  });
  let finish!: () => void;
  const terminated = new Promise<void>(resolve => { finish = resolve; });
  const computer = Computer.forApp(
    { root, home: { root: "/Users", directory: homedir() }, auth: authOptions(), onIdle: finish,
      hostAgents: (path, signal) => detectAgents({ home: homedir(), root, path }, signal),
      log, logFile: logPath(logDirectory()), version: DESKTOP_VERSION },
    manifest);
  // Run once from the verified incoming app. No socket, login or launchd
  // changes here. The running app keeps selecting its own pinned versions.
  if (process.argv.includes("--prepare-update")) {
    await computer.prepareUpdate(AbortSignal.timeout(750_000));
    return;
  }
  process.once("SIGTERM", () => finish());
  process.once("SIGINT", () => finish());
  log.write("daemon", `started ${DESKTOP_VERSION} (pid ${process.pid})`);
  await computer.resume().catch(error => log.error("resume", error));
  const server = await serveControl(socketPath(root), computer, {
    version: DESKTOP_VERSION, log, onIdle: finish,
  });
  void computer.removeOlder().catch(error => log.error("computer", error));
  await terminated;
  log.write("daemon", "stopping");
  await server.close();
  // The desired state stays: launchd resumes it after a restart.
  await computer.close();
  log.write("daemon", "exited");
}

if (process.argv.slice(1).includes("--version")) console.log(`dokod-daemon ${DESKTOP_VERSION}`);
else main().catch(error => {
  process.stderr.write(`DokodDaemon failed: ${failure(error)}\n`);
  process.exit(1);
});
