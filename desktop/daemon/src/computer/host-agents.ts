import { execFile } from "node:child_process";
import { constants } from "node:fs";
import { access, readFile, realpath, stat } from "node:fs/promises";
import { isAbsolute, join, sep } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);

export type HostAgent = "codex" | "claude-code" | "grok" | "antigravity";
type Product = { agent: HostAgent; command: string; team: string; npm?: string; cask?: string };

// A command name alone proves nothing: Homebrew and npm carry unrelated groks.
// The vendor's signing team does, whichever installer placed the program. An
// unsigned launcher script counts by the package its link resolves into.
const products: Product[] = [
  { agent: "codex", command: "codex", team: "2DC432GLL2", npm: "@openai/codex" },
  { agent: "claude-code", command: "claude", team: "Q6L2SF6YDW", npm: "@anthropic-ai/claude-code" },
  { agent: "grok", command: "grok", team: "5Y6N3AJ54S", npm: "@xai-official/grok" },
  // Homebrew wraps agy in a script to turn off its updater.
  { agent: "antigravity", command: "agy", team: "EQHXZ8M8AV", cask: "antigravity-cli" },
];

// ChatGPT took over Codex.app's bundle ID; the chat-only app has another one.
// Grok Build kept Cursor's bundle ID and names, and Cursor.app updates into it
// in place. Only Grok Build ships the grok-build launcher.
const apps = [
  { agent: "codex", names: ["ChatGPT", "Codex"], id: "com.openai.codex" },
  { agent: "claude-code", names: ["Claude"], id: "com.anthropic.claudefordesktop" },
  { agent: "grok", names: ["Grok Build", "Cursor"], id: "com.todesktop.230313mzl4w4u92", ships: "Contents/Resources/app/bin/grok-build" },
  { agent: "antigravity", names: ["Antigravity"], id: "com.google.antigravity" },
  { agent: "antigravity", names: ["Antigravity IDE"], id: "com.google.antigravity-ide" },
];

export type HostSearch = {
  home: string;
  /** dokod's own data directory. Its programs are not the user's installations. */
  root: string;
  /** The login shell's PATH. A GUI process's PATH omits the user's directories. */
  path: string;
  /** Overridden by tests, like the signature reader. */
  common?: string[];
  applications?: string[];
  signingTeam?: (path: string, signal: AbortSignal) => Promise<string | undefined>;
};

// Reads the embedded signature. It never starts the program.
async function codesignTeam(path: string, signal: AbortSignal) {
  const { stderr } = await run("/usr/bin/codesign", ["-dv", path], { signal });
  return /^TeamIdentifier=(\w+)$/m.exec(stderr)?.[1];
}

// The file a path leads to, if it can be run. A leftover link has no target,
// and a leftover file may not be executable.
async function executable(path: string) {
  const program = await realpath(path);
  if (!(await stat(program)).isFile()) throw new Error("Not a program");
  await access(program, constants.X_OK);
  return program;
}

// Whether the program belongs to this npm package. A launcher script left
// behind without its package cannot start anything.
async function inPackage(program: string, name: string) {
  const folder = `/node_modules/${name}/`;
  const at = program.lastIndexOf(folder);
  if (at < 0) return false;
  try {
    return JSON.parse(await readFile(program.slice(0, at) + folder + "package.json", "utf8")).name === name;
  } catch { return false; }
}

async function plistValue(plist: string, key: string, signal: AbortSignal) {
  const { stdout } = await run("/usr/bin/plutil", ["-extract", key, "raw", plist], { signal });
  return stdout.trim();
}

/** The Agents installed on this Mac, from file metadata only. No candidate is run. */
export async function detectAgents(search: HostSearch, signal: AbortSignal): Promise<HostAgent[]> {
  const { home, common = ["/opt/homebrew/bin", "/usr/local/bin"], signingTeam = codesignTeam,
    applications = ["/Applications", join(home, "Applications")] } = search;
  const root = await realpath(search.root).catch(() => search.root);
  const directories = new Set([
    ...search.path.split(":").filter(isAbsolute),
    join(home, ".local/bin"), join(home, ".grok/bin"), ...common,
  ]);

  async function hasCommand({ command, team, npm, cask }: Product) {
    for (const directory of directories) {
      try {
        const program = await executable(join(directory, command));
        if (program.startsWith(root + sep)) continue;
        if (cask && program.includes(`/Caskroom/${cask}/`) || npm && await inPackage(program, npm) ||
            await signingTeam(program, signal) === team) return true;
      } catch { signal.throwIfAborted(); }
    }
    return false;
  }

  async function hasApp(agent: HostAgent) {
    for (const app of apps.filter(app => app.agent === agent)) {
      for (const bundle of applications.flatMap(folder => app.names.map(name => join(folder, name + ".app")))) {
        try {
          const plist = join(bundle, "Contents/Info.plist");
          await access(plist);
          if (app.ships) await executable(join(bundle, app.ships));
          if (await plistValue(plist, "CFBundleIdentifier", signal) !== app.id) continue;
          // An interrupted removal can leave the folder and its Info.plist behind.
          await executable(join(bundle, "Contents/MacOS", await plistValue(plist, "CFBundleExecutable", signal)));
          return true;
        } catch { signal.throwIfAborted(); }
      }
    }
    return false;
  }

  const found = await Promise.all(products.map(async product => await hasApp(product.agent) || await hasCommand(product)));
  return products.filter((_, index) => found[index]).map(product => product.agent);
}
