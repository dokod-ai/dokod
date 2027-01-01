// The daemon ships with Electron. dokod.app also carries the signed computer archive.
import { build } from "esbuild";
import { createHash } from "node:crypto";
import { chmod, copyFile, mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { run, sign } from "./sign.mjs";
import { buildComputer } from "./component.mjs";
import { agentVMLayers } from "../../scripts/agent-vm-layers.mjs";
import { buildDefines } from "../../scripts/build-config.mjs";
import { buildProxy } from "../../scripts/build-proxy.mjs";
import { computerUrl } from "../../scripts/plan-release.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const repo = join(root, "dist/cloud");
const mac = join(root, "native");
const out = join(root, "dist/computer");
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const json = async path => JSON.parse(await readFile(path, "utf8"));
const { version: desktopVersion } = await json(join(root, "package.json"));
const plan = process.argv.includes("--release")
  ? await json(join(root, "dist/release-plan.json"))
  : { version: desktopVersion, computerVersion: desktopVersion };
if (plan.version !== desktopVersion) throw new Error("Desktop and release plan versions differ");
const version = plan.computerVersion;
const url = computerUrl(version);
const componentArchive = basename(url);

await mkdir(out, { recursive: true });
const work = await mkdtemp(join(out, ".build-"));
try {
  const daemonBundle = join(work, "daemon.cjs");
  await build({
    entryPoints: [join(root, "daemon/src/daemon-entry.ts")],
    outfile: daemonBundle, bundle: true, platform: "node", format: "cjs", target: "node24",
    define: { DESKTOP_VERSION: JSON.stringify(desktopVersion), DEFAULT_SERVICE: "undefined", ...buildDefines() },
  });
  // Resolve PAC off the event loop, including before the first connection.
  const resolver = join(out, "dokod-proxy");
  await buildProxy({ root, out: resolver, force: true });
  sign(resolver, { identifier: "ai.dokod.mac.proxy" });
  const daemon = join(out, "dokod-daemon");
  await seaDaemon(daemonBundle, daemon);
  sign(daemon, { identifier: "ai.dokod.mac.daemon", entitlements: join(mac, "bundle/daemon.entitlements") });
  if (run(daemon, ["--version"]).trim() !== `dokod-daemon ${desktopVersion}`) throw new Error("Unexpected daemon version");
  const archive = join(out, componentArchive);
  if (plan.reuseSha256) {
    const previous = await fetch(plan.reuseUrl ?? url, { signal: AbortSignal.timeout(120_000) });
    if (!previous.ok) throw new Error("Component lookup failed: " + previous.status);
    const bytes = new Uint8Array(await previous.arrayBuffer());
    if (hash(bytes) !== plan.reuseSha256) throw new Error("Published component checksum mismatch");
    await writeFile(archive, bytes);
    console.log("Reusing published computer", version);
  } else {
    await buildComputer({ archive, version, repo, mac, work });
  }
  const layers = await agentVMLayers(join(root, "dist/agent-vm"));
  const files = await Promise.all(layers.map(name => stat(join(root, "dist/agent-vm", name))));
  const computer = {
    version, url, sha256: hash(await readFile(archive)), inputsSha256: plan.inputsSha256,
    archiveBytes: (await stat(archive)).size,
    imageBytes: files.reduce((sum, file) => sum + file.size, 0),
  };
  await writeFile(join(out, "components.json"), JSON.stringify({ computer }, null, 2) + "\n");
  console.log("Built Desktop daemon", desktopVersion, "and computer", version);
} finally {
  await rm(work, { recursive: true, force: true });
}

// DokodDaemon is a Node single executable application built from this Node.js.
async function seaDaemon(bundle, target) {
  const config = join(work, "sea-config.json");
  const blob = join(work, "sea-prep.blob");
  await writeFile(config, JSON.stringify({ main: bundle, output: blob, disableExperimentalSEAWarning: true }));
  run(process.execPath, ["--experimental-sea-config", config], { stdio: "inherit" });
  await copyFile(process.execPath, target);
  await chmod(target, 0o755);
  run("/usr/bin/codesign", ["--remove-signature", target]);
  run(join(root, "node_modules/.bin/postject"), [target, "NODE_SEA_BLOB", blob,
    "--sentinel-fuse", "NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2", "--macho-segment-name", "NODE_SEA"], { stdio: "inherit" });
}
