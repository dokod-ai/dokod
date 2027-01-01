import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { userInfo } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { promisify } from "node:util";
import type { ServerClock } from "../server-clock.js";
import type { DaemonLog } from "../log.js";
import { isMissing, writePrivate } from "../private-files.js";
import { runChild, supervise } from "../service-process.js";
import type { ComputerComponent } from "./components.js";
import type { Configuration } from "./entry.js";
import type { keepAwake } from "./keep-awake.js";

// Resolve once on the target Mac. Only the command search path and agent
// socket travel to the native gateway. Never persist the shell environment.
export async function loginEnvironment(signal: AbortSignal, shell = userInfo().shell, env = process.env) {
  const { HOME, USER, TMPDIR, PATH, SSH_AUTH_SOCK } = env;
  if (shell) {
    try {
      const probe = promisify(execFile)(shell, ["-ilc",
        '/usr/bin/printf "\\0%s\\0%s\\0" "$PATH" "$SSH_AUTH_SOCK"'],
        { cwd: HOME, env: { HOME, USER, TMPDIR, PATH, SSH_AUTH_SOCK, SHELL: shell }, timeout: 5000, signal });
      probe.child.stdin?.end();
      const { stdout } = await probe;
      const [, path, socket] = stdout.split("\0");
      if (path && socket !== undefined) return { PATH: path, SSH_AUTH_SOCK: socket };
    } catch { signal.throwIfAborted(); }
  }
  return { PATH: "/opt/homebrew/bin:/usr/local/bin:" + (PATH || "/usr/bin:/bin:/usr/sbin:/sbin"), SSH_AUTH_SOCK: SSH_AUTH_SOCK ?? "" };
}

// Off unless this Mac opts in by naming a mode in the owner-private file.
// The gateway will not start on a mode it does not know, so anything else is off.
async function memoryPressure(root: string, log: DaemonLog) {
  const mode = await readFile(join(root, "memory-pressure"), "utf8")
    .then(value => value.trim(), error => isMissing(error) ? "off" : undefined);
  if (mode === "observe" || mode === "enforce") return { mode, criticalDelaySeconds: 10, minDetachedSeconds: 300 };
  if (mode !== "off") log.write("gateway", "Ignored memory-pressure: expected off, observe or enforce");
}

export async function runGateway(programs: ComputerComponent & { root: string }, environment: ReturnType<typeof loginEnvironment>, cliBin: string, directory: string,
  config: Configuration, signingDocumentFile: string, clock: ServerClock, log: DaemonLog, signal: AbortSignal,
  awake: ReturnType<typeof keepAwake>, serve: (address: string, running: AbortSignal) => Promise<void>) {
  const login = await environment.catch(error => {
    if (!signal.aborted) throw error;
  });
  if (!login) return;
  return supervise("gateway", log, signal, async ready => {
    const { stdout } = await promisify(execFile)("/usr/bin/getconf", ["DARWIN_USER_DIR"], { signal });
    const shadow = await realpath(stdout.trim());
    const work = await mkdtemp(join(directory, "gateway-"));
    try {
      const id = config.computerId;
      const attachment = join(work, "attachment.json");
      await writePrivate(attachment, JSON.stringify({
        workspaceId: id, authorityId: id, listen: "127.0.0.1:0", signingDocumentFile, clockFromStdin: true, foregroundFd: 3,
        stateDirectory: join(directory, "runtime-" + createHash("sha256").update(id).digest("hex")),
        shadowHomeRoot: join(shadow, "dokod", "shadow-home"),
        // The Agent is told these paths when a command outlives its connection;
        // keep them short and readable. Shared by this Mac's accounts.
        detachedDirectory: join(programs.root, "detached"),
        environment: {
          PATH: cliBin + ":" + programs.tools + ":" + login.PATH,
          DOKOD_NATIVE_CONNECTOR_BIN: cliBin,
        },
        memoryPressure: await memoryPressure(programs.root, log),
      }));
      const { HOME, USER, TMPDIR } = process.env;
      await runChild({ name: "gateway", binary: programs.access, shutdownMs: 40_000,
        status(pipe) {
          const lines = createInterface({ input: pipe });
          // A lost observation does not tell us that a command has stopped.
          lines.on("error", error => log.error("gateway status", error));
          lines.on("line", line => {
            try {
              const state = JSON.parse(line)?.foregroundActive;
              if (typeof state === "boolean") awake.foreground(state);
            } catch (error) { log.error("gateway status", error); }
          });
        },
        args: ["exec", programs.gateway, "--config", attachment],
        env: { HOME, USER, TMPDIR, SSH_AUTH_SOCK: login.SSH_AUTH_SOCK, PATH: "/usr/bin:/bin:/usr/sbin:/sbin", TSH_STREAM_COMPRESSION: "1" },
      }, log, signal, async (child, active) => {
        clock.attach(child.stdin, active);
        const lines = createInterface({ input: child.stdout });
        const [line] = await once(lines, "line", { signal: AbortSignal.any([active, AbortSignal.timeout(60_000)]) });
        const { address } = JSON.parse(line);
        ready();
        await serve(address, active);
      });
    } finally {
      awake.gatewayExited();
      await rm(work, { recursive: true, force: true });
    }
  });
}
