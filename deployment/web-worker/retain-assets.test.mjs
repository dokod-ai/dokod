import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { nextHistory, retainAssets, retentionMs, retentionProfile } from "./retain-assets.mjs";

const day = 24 * 60 * 60 * 1000;
const now = Date.parse("2026-12-17T08:00:00.000Z");
const origin = "https://dokod.example";

/** A release in progress: output/web-app with this build's assets. */
async function release(t, files) {
  const outDir = await mkdtemp(join(tmpdir(), "dokod-retain-"));
  t.after(() => rm(outDir, { recursive: true, force: true }));
  await mkdir(join(outDir, "assets"), { recursive: true });
  for (const file of files) await writeFile(join(outDir, "assets", file), `new ${file}`);
  return outDir;
}

/** The live Worker: its history and the asset files it serves. */
function live(history, assets = {}) {
  const requests = [];
  return {
    requests,
    fetch: async (url) => {
      const path = new URL(url).pathname;
      requests.push(path);
      if (path === "/asset-history.json") {
        return history instanceof Response
          ? history
          : new Response(JSON.stringify(history), { headers: { "Content-Type": "application/json; charset=utf-8" } });
      }
      const file = path.slice("/assets/".length);
      return file in assets ? new Response(assets[file]) : new Response("missing", { status: 404 });
    },
  };
}

test("the live build retires now and builds retired more than 14 days ago are dropped", () => {
  const { history, retained } = nextHistory(
    {
      builds: [
        { files: ["gone-a.js", "shared.js"], retiredAt: new Date(now - retentionMs - 1).toISOString() },
        { files: ["old-b.js", "shared.js"], retiredAt: new Date(now - 3 * day).toISOString() },
        { files: ["live-c.js", "shared.js", "kept.css"] },
      ],
    },
    ["new-d.js", "shared.js"],
    now,
  );
  assert.deepEqual(history.builds, [
    { files: ["old-b.js", "shared.js"], retiredAt: new Date(now - 3 * day).toISOString() },
    { files: ["live-c.js", "shared.js", "kept.css"], retiredAt: new Date(now).toISOString() },
    { files: ["new-d.js", "shared.js"] },
  ]);
  assert.deepEqual(retained, ["kept.css", "live-c.js", "old-b.js"]);
});

test("a release downloads the kept builds' files it does not ship and writes the next history", async (t) => {
  const outDir = await release(t, ["new-d.js", "shared.js"]);
  const worker = live(
    { builds: [{ files: ["_old-b.js"], retiredAt: new Date(now - day).toISOString() }, { files: ["live-c.js", "shared.js"] }] },
    { "_old-b.js": "old b", "live-c.js": "live c", "shared.js": "never downloaded" },
  );
  assert.deepEqual(await retainAssets({ outDir, origin, fetch: worker.fetch, now }), { builds: 3, retained: 2 });
  const assets = join(outDir, "assets");
  assert.deepEqual((await readdir(assets)).sort(), ["_old-b.js", "live-c.js", "new-d.js", "shared.js"]);
  assert.equal(await readFile(join(assets, "_old-b.js"), "utf8"), "old b");
  assert.equal(await readFile(join(assets, "shared.js"), "utf8"), "new shared.js");
  assert.ok(!worker.requests.includes("/assets/shared.js"));
  const history = JSON.parse(await readFile(join(outDir, "asset-history.json"), "utf8"));
  assert.deepEqual(history.builds.at(-1), { files: ["new-d.js", "shared.js"] });
  assert.equal(history.builds.length, 3);
});

test("a Worker without a history (its first release with one) starts a new history", async (t) => {
  for (const response of [
    new Response("not found", { status: 404 }),
    new Response("<!doctype html>", { headers: { "Content-Type": "text/html" } }),
  ]) {
    const outDir = await release(t, ["new-d.js"]);
    assert.deepEqual(await retainAssets({ outDir, origin, fetch: live(response).fetch, now }), { builds: 1, retained: 0 });
    const history = JSON.parse(await readFile(join(outDir, "asset-history.json"), "utf8"));
    assert.deepEqual(history, { builds: [{ files: ["new-d.js"] }] });
  }
});

test("an unreachable history, a missing kept file or a file name with a path fails the release", async (t) => {
  const outDir = await release(t, ["new-d.js"]);
  await assert.rejects(retainAssets({ outDir, origin, fetch: live(new Response("down", { status: 503 })).fetch, now }), /503/);
  await assert.rejects(retainAssets({ outDir, origin, fetch: live({ builds: [{ files: ["lost.js"] }] }).fetch, now }), /lost\.js answered 404/);
  await assert.rejects(
    retainAssets({ outDir, origin, fetch: live({ builds: [{ files: ["../index.html"] }] }).fetch, now }),
    /invalid file/,
  );
});

test("the app reads and writes root history and retains only its own origin's assets", async t => {
  const outDir = await mkdtemp(join(tmpdir(), "dokod-app-retain-"));
  t.after(() => rm(outDir, { recursive: true, force: true }));
  await mkdir(join(outDir, "assets"));
  await writeFile(join(outDir, "assets", "new.js"), "new");
  const requests = [];
  const fetch = async (url, options) => {
    assert.equal(options.redirect, "error");
    requests.push(url.href);
    return url.pathname === "/asset-history.json"
      ? Response.json({ builds: [{ files: ["old.js", "new.js"] }] })
      : new Response("retained");
  };
  const profile = await retentionProfile();
  assert.deepEqual(profile, { origin: "https://app.dokod.ai", base: "/" });
  assert.deepEqual(await retainAssets({ outDir, ...profile, fetch, now }), { builds: 2, retained: 1 });
  assert.deepEqual(requests, ["https://app.dokod.ai/asset-history.json", "https://app.dokod.ai/assets/old.js"]);
  assert.equal(await readFile(join(outDir, "assets", "old.js"), "utf8"), "retained");
  assert.deepEqual(JSON.parse(await readFile(join(outDir, "asset-history.json"), "utf8")).builds, [
    { files: ["old.js", "new.js"], retiredAt: new Date(now).toISOString() },
    { files: ["new.js"] },
  ]);
});
