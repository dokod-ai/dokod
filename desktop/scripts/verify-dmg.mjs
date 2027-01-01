// Check the disk image users download: its compression, its checksums and the app inside.
// Usage: node scripts/verify-dmg.mjs <image.dmg>
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { constants } from "node:fs";
import { copyFile, mkdir, mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const images = process.argv.slice(2);
assert.equal(images.length, 1, `Expected exactly one disk image, got ${images.length}`);
const [image] = images;

const run = (file, args) => execFileSync(file, args, { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
const hdiutil = (...args) => run("/usr/bin/hdiutil", args);

const work = await mkdtemp(join(tmpdir(), "dokod-dmg-"));
try {
  // The helper process of the hdiutil that wrote an image sometimes stays alive
  // and keeps the file locked. A copy has the same bytes and no lock.
  const copy = join(work, "image.dmg");
  await copyFile(image, copy, constants.COPYFILE_FICLONE);
  const format = hdiutil("imageinfo", "-format", copy).trim();
  assert.equal(format, "ULMO", `${image} is ${format}, expected ULMO (LZMA)`);
  hdiutil("verify", copy);
  const mount = join(work, "mount");
  await mkdir(mount);
  hdiutil("attach", "-nobrowse", "-readonly", "-mountpoint", mount, copy);
  try {
    run("/usr/bin/codesign", ["--verify", "--deep", "--strict", join(mount, "dokod.app")]);
  } finally {
    hdiutil("detach", "-force", mount);
  }
} finally {
  await rm(work, { recursive: true, force: true });
}
console.log(`Verified ${image}: ULMO, ${((await stat(image)).size / 2 ** 20).toFixed(1)} MiB`);
