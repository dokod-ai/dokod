// Load the packaged main process and preload against a local workbench.
// A fresh HOME and Chromium profile keep this separate from any running app.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { extractFile } from "@electron/asar";
import { once } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";

const contents = "release/mac-arm64/dokod.app/Contents";
const { version } = JSON.parse(await readFile("package.json", "utf8"));
const plistVersion = execFileSync("plutil", [
  "-extract", "CFBundleShortVersionString", "raw", contents + "/Info.plist",
], { encoding: "utf8" }).trim();
const packaged = JSON.parse(extractFile(contents + "/Resources/app.asar", "package.json"));
assert.equal(plistVersion, version, "About version differs from the Desktop build");
assert.equal(packaged.version, version, "Electron version differs from the Desktop build");

const home = await mkdtemp("/tmp/dokod-startup-");
const server = createServer((req, res) => {
  if (req.url === "/ready") {
    res.writeHead(204).end();
    server.emit("ready");
    return;
  }
  res.writeHead(200, { "Content-Type": "text/html" });
  res.end(`<script type="module">
    const { updater, ready } = window.dokodDesktop;
    const unsubscribe = updater.onStateChange(() => {});
    const state = await updater.getState();
    unsubscribe();
    if (state.status !== "idle") throw new Error("Unexpected update on local workbench");
    ready();
    fetch("/ready");
  </script>`);
});

try {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const app = spawn(contents + "/MacOS/dokod", [
    `--user-data-dir=${home}/profile`, "--no-error-dialogs",
  ], {
    env: { HOME: home, PATH: process.env.PATH, DOKOD_APP_URL: `http://127.0.0.1:${server.address().port}/` },
    stdio: "inherit",
  });
  const exited = once(app, "exit");
  try {
    console.log("Waiting for the packaged Desktop window and preload");
    await Promise.race([
      once(server, "ready", { signal: AbortSignal.timeout(30_000) }),
      exited.then(([code, signal]) => { throw new Error(`Desktop exited before loading the workbench: ${code ?? signal}`); }),
    ]);
    console.log("Verified packaged Desktop launch and preload");
  } finally {
    app.kill("SIGKILL");
    await exited;
  }
} finally {
  server.close();
  // Chromium helpers can finish writing cache files just after Electron exits.
  await rm(home, { recursive: true, force: true, maxRetries: 5 });
}
