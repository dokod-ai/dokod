// Run in Electron's main process: plain Node does not virtualize .asar files.
import assert from "node:assert/strict";
import { createPackage } from "@electron/asar";
import { app } from "electron";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { withUpdateStaging } from "../src/app/updater/update-staging.ts";

const fs = createRequire(import.meta.url)("original-fs").promises;
const root = await fs.mkdtemp(join(tmpdir(), "dokod-staging-test-"));
try {
  const source = join(root, "source");
  await fs.mkdir(source);
  await fs.writeFile(join(source, "keep"), "original");
  let staged;
  await withUpdateStaging(async directory => {
    staged = directory;
    const resources = join(directory, "dokod.app/Contents/Resources");
    await fs.mkdir(resources, { recursive: true });
    await createPackage(source, join(resources, "app.asar"));
    await fs.symlink(source, join(resources, "external"));
  });
  await assert.rejects(fs.stat(staged), { code: "ENOENT" });
  assert.equal(await fs.readFile(join(source, "keep"), "utf8"), "original");
  console.log("Verified Electron staging cleanup");
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  await fs.rm(root, { recursive: true, force: true });
  app.exit(process.exitCode ?? 0);
}
