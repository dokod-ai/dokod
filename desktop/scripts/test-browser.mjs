// Checks the local browser in Electron: the host, the CDP relay and the page driver together.
// ONLY="a pattern" runs the tests whose name matches it.
import { build } from "esbuild";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildDesktop } from "./build.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
await buildDesktop();
await build({
  absWorkingDir: root,
  entryPoints: ["scripts/browser-e2e/main.ts"],
  outfile: "dist/browser-e2e.mjs",
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  external: ["electron", "ws", "@dokod/page-driver"],
  logLevel: "warning",
});
const electron = createRequire(import.meta.url)("electron");
// The artifact folder and the files to upload must be inside the home folder.
const home = mkdtempSync(join(homedir(), "dokod-browser-e2e-"));
// The tests mostly wait for pages, so three processes share them.
const shards = process.env.ONLY ? 1 : 3;
const codes = await Promise.all(Array.from({ length: shards }, async (_, shard) => {
  const own = join(home, String(shard));
  mkdirSync(own);
  const env = { ...process.env, E2E_HOME: own, SHARD: String(shard), SHARDS: String(shards) };
  const [code] = await once(spawn(electron, ["dist/browser-e2e.mjs"], { cwd: root, stdio: "inherit", env }), "exit");
  return code;
}));
// Chromium writes to its profile until it has exited.
rmSync(home, { recursive: true, force: true });
process.exit(codes.every((code) => code === 0) ? 0 : 1);
