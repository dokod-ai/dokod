// Configures git hooks for this clone. Points core.hooksPath at the tracked
// .husky directory; the SSH keepalive wrapper keeps long pre-push verify runs
// from dropping the connection.
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

const repositoryRoot = resolveRepositoryRoot();

if (!repositoryRoot) {
  process.stdout.write(
    "Skipping git hook install: not inside a git worktree.\n"
  );
  process.exit(0);
}

const hooksDirectory = join(repositoryRoot, ".husky");
if (!existsSync(hooksDirectory)) {
  process.stdout.write(
    `Skipping git hook install: hooks path not found at ${hooksDirectory}\n`
  );
  process.exit(0);
}

execFileSync("git", ["config", "--local", "core.hooksPath", ".husky"], {
  cwd: repositoryRoot,
  stdio: ["ignore", "ignore", "inherit"]
});

process.stdout.write("Configured git hooks at .husky\n");
configureSshKeepalives();

function configureSshKeepalives() {
  // Git connects before pre-push runs, so keepalives must be configured during
  // setup. Custom transports retain ownership of their identity/proxy options.
  if (
    Object.hasOwn(process.env, "GIT_SSH_COMMAND") ||
    Object.hasOwn(process.env, "GIT_SSH") ||
    readGitConfig("core.sshCommand") !== undefined
  ) {
    process.stdout.write(
      "Preserved existing SSH command; configure keepalives there if needed.\n"
    );
    return;
  }
  const variant = process.env.GIT_SSH_VARIANT ?? readGitConfig("ssh.variant");
  if (variant && variant !== "auto" && variant !== "ssh") {
    process.stdout.write(
      `Preserved SSH variant ${variant}; OpenSSH keepalives were not configured.\n`
    );
    return;
  }

  // core.sshCommand normally masks GIT_SSH. Dispatch per operation so an IDE's
  // later identity/proxy wrapper still works. Non-OpenSSH overrides must declare
  // GIT_SSH_VARIANT because Git probes this shell command, not the wrapped path.
  const command =
    'ssh_keepalive() { if test -n "${GIT_SSH+x}"; then exec "$GIT_SSH" "$@"; fi; ' +
    'exec ssh -o ServerAliveInterval=30 -o ServerAliveCountMax=6 "$@"; }; ssh_keepalive';
  execFileSync("git", ["config", "--local", "core.sshCommand", command], {
    cwd: repositoryRoot,
    stdio: ["ignore", "ignore", "inherit"]
  });
  process.stdout.write(
    "Configured SSH keepalives for this clone and its linked worktrees.\n"
  );
}

function readGitConfig(key) {
  try {
    return execFileSync("git", ["config", "--get", key], {
      cwd: repositoryRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"]
    }).trim();
  } catch (error) {
    if (error.status === 1) return undefined;
    throw error;
  }
}

function resolveRepositoryRoot() {
  try {
    return execFileSync("git", ["rev-parse", "--show-toplevel"], {
      cwd: process.cwd(),
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"]
    }).trim();
  } catch {
    return "";
  }
}
