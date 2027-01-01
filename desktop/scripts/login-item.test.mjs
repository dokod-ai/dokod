import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { buildLoginItem } from "../native/scripts/login-item.mjs";

const require = createRequire(import.meta.url);

test("login item addon reports status and does not register", async t => {
  if (process.platform !== "darwin") return;
  const dir = await mkdtemp(join(tmpdir(), "dokod-login-item-addon-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const out = join(dir, "login-item.node");
  await buildLoginItem({ out });
  const addon = require(out);
  assert.equal(addon.register, undefined);
  assert.equal(typeof addon.unregister, "function");
  assert.equal(addon.status("ai.dokod.mac.not-a-real-agent.plist"), "not-found");
});
