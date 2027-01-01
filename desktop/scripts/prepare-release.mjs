// Stapling changes the DMG after electron-builder wrote its update feed.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile, copyFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { dump, load } from "js-yaml";
import { readComponentRelease } from "../daemon/src/computer/release.ts";

const { version } = JSON.parse(await readFile("package.json"));
const computer = await readComponentRelease("dist/computer/components.json");
const feedPath = "release/latest-mac.yml";
const feed = load(await readFile(feedPath, "utf8"));
assert.equal(feed.version, version);
const zip = `dokod-${version}-mac-arm64.zip`;
const dmg = `dokod-${version}-mac-arm64.dmg`;
assert.equal(feed.path, zip);
assert.deepEqual(feed.files.map(f => f.url).sort(), [dmg, zip]);
for (const file of feed.files) {
  const data = await readFile(join("release", file.url));
  const sha512 = createHash("sha512").update(data).digest("base64");
  if (file.url === zip) {
    assert.equal(file.sha512, sha512);
    assert.equal(feed.sha512, sha512);
  }
  file.sha512 = sha512;
  file.size = data.length;
}
await writeFile(feedPath, dump(feed, { lineWidth: -1 }));
const component = basename(computer.url);
assert.equal(component, `dokod-computer-${computer.version}-mac-arm64.tar.xz`);
await copyFile(join("dist/computer", component), join("release", component));
await copyFile("dist/computer/components.json", "release/components.json");
