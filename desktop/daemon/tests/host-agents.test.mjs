import assert from "node:assert/strict";
import test, { before, after } from "node:test";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { existsSync } from "node:fs";
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { build } from "esbuild";

let dir, detectAgents;
before(async () => {
  dir = await realpath(await mkdtemp(join(tmpdir(), "dokod-host-agents-")));
  const outfile = join(dir, "harness.mjs");
  await build({ entryPoints: ["src/computer/host-agents.ts"], outfile, bundle: true, platform: "node", format: "esm" });
  ({ detectAgents } = await import(pathToFileURL(outfile)));
});
after(() => rm(dir, { recursive: true, force: true }));

const signed = {
  codex: "2DC432GLL2",
  claude: "Q6L2SF6YDW",
  grok: "5Y6N3AJ54S",
  agy: "EQHXZ8M8AV",
};

// A Mac under a temporary directory. Every program records being run, which
// detection must never do. Its signature is a comment only this fixture reads.
async function mac(t) {
  const base = await mkdtemp(join(dir, "mac-"));
  const home = join(base, "home");
  const root = join(home, "Library", "Application Support", "ai.dokod.mac");
  const ran = join(base, "ran");
  await mkdir(root, { recursive: true });
  const write = async (path, content, mode) => {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, content);
    if (mode) await chmod(path, mode);
    return path;
  };
  t.after(() => assert.equal(existsSync(ran), false, "detection ran a candidate"));
  return {
    base, home, root, write,
    program: (path, signature = "", mode = 0o755) => write(path, `#!/bin/sh\n#signature ${signature}\ntouch '${ran}'\n`, mode),
    link: async (target, path) => {
      await mkdir(dirname(path), { recursive: true });
      await symlink(target, path);
    },
    detect: (options = {}) => detectAgents({
      home, root, path: "/usr/bin:/bin", common: [], applications: [join(base, "Applications"), join(home, "Applications")],
      signingTeam: async path => /^#signature (\S+)$/m.exec(await readFile(path, "utf8"))?.[1],
      ...options,
    }, t.signal),
  };
}

test("official standalone CLIs are found through their links when the GUI PATH omits them", async t => {
  const m = await mac(t);
  assert.deepEqual(await m.detect(), []);
  await m.program(join(m.home, ".local/share/claude/versions/bundles/2/claude.app/Contents/MacOS/claude"), signed.claude);
  await m.link("bundles/2/claude.app/Contents/MacOS/claude", join(m.home, ".local/share/claude/versions/2"));
  await m.link(join(m.home, ".local/share/claude/versions/2"), join(m.home, ".local/bin/claude"));
  assert.deepEqual(await m.detect(), ["claude-code"]);
  await m.program(join(m.home, ".codex/packages/standalone/releases/1/bin/codex"), signed.codex);
  await m.link("releases/1", join(m.home, ".codex/packages/standalone/current"));
  await m.link(join(m.home, ".codex/packages/standalone/current/bin/codex"), join(m.home, ".local/bin/codex"));
  await m.program(join(m.home, ".grok/downloads/grok-macos-aarch64"), signed.grok);
  await m.link("../downloads/grok-macos-aarch64", join(m.home, ".grok/bin/grok"));
  await m.program(join(m.home, ".local/bin/agy"), signed.agy);
  assert.deepEqual(await m.detect(), ["codex", "claude-code", "grok", "antigravity"]);
});

test("a CLI is found in the login PATH and in Homebrew's directories", async t => {
  const m = await mac(t);
  await m.program(join(m.base, "tool dir/codex"), signed.codex);
  await m.program(join(m.base, "brew/Caskroom/grok-build/2/agent-host-2-macos-aarch64"), signed.grok);
  await m.link("../Caskroom/grok-build/2/agent-host-2-macos-aarch64", join(m.base, "brew/bin/grok"));
  assert.deepEqual(await m.detect({ path: `relative::${m.base}/tool dir:/usr/bin`, common: [join(m.base, "brew/bin")] }), ["codex", "grok"]);
});

test("a name alone, leftovers and dokod's own programs are not installations", async t => {
  const m = await mac(t);
  const bin = name => join(m.home, ".local/bin", name);
  // Another product's grok, a removed target, a plain file, and data directories.
  await m.program(bin("grok"), "");
  await m.link(join(m.home, "gone/claude"), bin("claude"));
  await m.program(bin("codex"), signed.codex, 0o644);
  await m.program(bin("agy"), "OTHERTEAM1");
  for (const data of [".codex", ".claude", ".grok/bin", ".gemini/antigravity"]) await mkdir(join(m.home, data), { recursive: true });
  // dokod puts its own commands on an Agent's PATH.
  const tools = join(m.root, "owners/x/computer/tools");
  await m.program(join(tools, "codex"), signed.codex);
  await m.link(join(tools, "codex"), join(m.base, "tools/codex"));
  assert.deepEqual(await m.detect({ path: `${tools}:${m.base}/tools` }), []);
});

test("npm and Homebrew launchers are identified by the package they belong to", async t => {
  const m = await mac(t);
  const bin = join(m.base, "node/bin");
  const install = async (name, file, command) => {
    const folder = join(m.base, "node/lib/node_modules", name);
    await m.write(join(folder, "package.json"), JSON.stringify({ name }));
    await m.program(join(folder, file));
    await m.link(join("../lib/node_modules", name, file), join(bin, command));
  };
  // Published under the same command name by others.
  await install("@vibe-kit/grok-cli", "dist/index.js", "grok");
  await install("codex", "index.js", "codex");
  assert.deepEqual(await m.detect({ path: bin }), []);
  await rm(join(bin, "grok"));
  await rm(join(bin, "codex"));
  await install("@openai/codex", "bin/codex.js", "codex");
  await install("@anthropic-ai/claude-code", "bin/claude.exe", "claude");
  await install("@xai-official/grok", "bin/grok", "grok");
  await m.program(join(m.base, "brew/Caskroom/antigravity-cli/1.6.4,46/.homebrew-command-wrappers/agy"));
  await m.link("../Caskroom/antigravity-cli/1.6.4,46/.homebrew-command-wrappers/agy", join(m.base, "brew/bin/agy"));
  assert.deepEqual(await m.detect({ path: bin, common: [join(m.base, "brew/bin")] }), ["codex", "claude-code", "grok", "antigravity"]);
});

test("an npm launcher counts only while its package is there", async t => {
  const modules = "node/lib/node_modules/@openai/codex";
  for (const [state, manifest] of [
    ["no package.json", undefined],
    ["an unreadable package.json", "{"],
    ["another package's package.json", JSON.stringify({ name: "codex" })],
  ]) {
    const m = await mac(t);
    const bin = join(m.base, "node/bin");
    await m.program(join(m.base, modules, "bin/codex.js"));
    await m.link("../lib/node_modules/@openai/codex/bin/codex.js", join(bin, "codex"));
    if (manifest) await m.write(join(m.base, modules, "package.json"), manifest);
    assert.deepEqual(await m.detect({ path: bin }), [], state);
    // The vendor's own signed program needs no package around it.
    await m.program(join(m.base, modules, "bin/codex.js"), signed.codex);
    assert.deepEqual(await m.detect({ path: bin }), ["codex"], `${state}, signed`);
  }
});

test("a package reached through a linked store is found where it really is", async t => {
  const m = await mac(t);
  const store = "global/.store/@openai+codex@1/node_modules/@openai/codex";
  await m.write(join(m.base, store, "package.json"), JSON.stringify({ name: "@openai/codex" }));
  await m.program(join(m.base, store, "bin/codex.js"));
  await m.link(join(m.base, store), join(m.base, "global/node_modules/@openai/codex"));
  await m.link("../global/node_modules/@openai/codex/bin/codex.js", join(m.base, "bin/codex"));
  assert.deepEqual(await m.detect({ path: join(m.base, "bin") }), ["codex"]);
});

const plist = (id, executable = "Main") => `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict><key>CFBundleIdentifier</key><string>${id}</string><key>CFBundleName</key><string>Cursor</string>
${executable && `<key>CFBundleExecutable</key><string>${executable}</string>`}</dict></plist>`;

// An installed app: its Info.plist and the program that plist names.
async function app(m, path, id) {
  await m.write(join(m.base, path, "Contents/Info.plist"), plist(id));
  await m.program(join(m.base, path, "Contents/MacOS/Main"));
}

test("a desktop app alone counts as its Agent, in either Applications folder", { skip: process.platform !== "darwin" }, async t => {
  for (const [name, id, agent] of [
    ["Claude.app", "com.anthropic.claudefordesktop", "claude-code"],
    ["ChatGPT.app", "com.openai.codex", "codex"],
    ["Codex.app", "com.openai.codex", "codex"],
    ["Antigravity.app", "com.google.antigravity", "antigravity"],
    ["Antigravity IDE.app", "com.google.antigravity-ide", "antigravity"],
  ]) for (const folder of ["Applications", "home/Applications"]) {
    const m = await mac(t);
    await app(m, join(folder, name), id);
    assert.deepEqual(await m.detect(), [agent], `${folder}/${name}`);
  }
});

test("legacy ChatGPT, helper apps and unreadable apps do not count", { skip: process.platform !== "darwin" }, async t => {
  const m = await mac(t);
  await app(m, "Applications/ChatGPT.app", "com.openai.chat");
  await app(m, "Applications/Claude Code URL Handler.app", "com.anthropic.claude-code-url-handler");
  await mkdir(join(m.base, "Applications/Claude.app/Contents"), { recursive: true });
  await m.write(join(m.base, "Applications/Antigravity.app/Contents/Info.plist"), "not a plist");
  assert.deepEqual(await m.detect(), []);
});

test("an app folder left without its program does not count", { skip: process.platform !== "darwin" }, async t => {
  const id = "com.anthropic.claudefordesktop";
  const claude = "Applications/Claude.app";
  for (const [state, leave] of [
    ["only Info.plist", m => m.write(join(m.base, claude, "Contents/Info.plist"), plist(id))],
    ["no program named", async m => {
      await app(m, claude, id);
      await m.write(join(m.base, claude, "Contents/Info.plist"), plist(id, ""));
    }],
    ["another program only", async m => {
      await app(m, claude, id);
      await m.write(join(m.base, claude, "Contents/Info.plist"), plist(id, "Claude"));
    }],
    ["program not executable", async m => {
      await app(m, claude, id);
      await chmod(join(m.base, claude, "Contents/MacOS/Main"), 0o644);
    }],
    ["a folder in its place", async m => {
      await m.write(join(m.base, claude, "Contents/Info.plist"), plist(id));
      await mkdir(join(m.base, claude, "Contents/MacOS/Main"), { recursive: true });
    }],
  ]) {
    const m = await mac(t);
    await leave(m);
    assert.deepEqual(await m.detect(), [], state);
  }
});

test("Grok Build is told from the Cursor it replaced by the launcher only it ships", { skip: process.platform !== "darwin" }, async t => {
  // Cursor updates in place, so either name can hold either product. Both keep
  // Cursor's bundle ID and names.
  for (const name of ["Cursor.app", "Grok Build.app"]) {
    const m = await mac(t);
    await app(m, join("Applications", name), "com.todesktop.230313mzl4w4u92");
    const bin = join(m.base, "Applications", name, "Contents/Resources/app/bin");
    await m.program(join(bin, "cursor"));
    assert.deepEqual(await m.detect(), [], name);
    await mkdir(join(bin, "grok-build"));
    assert.deepEqual(await m.detect(), [], `${name}, a folder`);
    await rm(join(bin, "grok-build"), { recursive: true });
    await m.program(join(bin, "grok-build"), "", 0o644);
    assert.deepEqual(await m.detect(), [], `${name}, not executable`);
    await chmod(join(bin, "grok-build"), 0o755);
    assert.deepEqual(await m.detect(), ["grok"], name);
  }
});
