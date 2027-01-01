import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { DokodServerError } from "@dokod/sdk";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { BillingPreviewSettings } from "../ports/billingPreviewPort";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith("/i18n")) {
      return { url: "data:text/javascript,export function t(key){return key;}", shortCircuit: true };
    }
    if (/^\.\.?\//.test(specifier) && !/\.[a-z0-9]+$/i.test(specifier) && context.parentURL?.startsWith("file:")) {
      const base = new URL(specifier, context.parentURL);
      for (const candidate of [`${base.href}.ts`, `${base.href}/index.ts`]) {
        if (existsSync(fileURLToPath(candidate))) {
          return { url: pathToFileURL(fileURLToPath(candidate)).href, shortCircuit: true };
        }
      }
    }
    return nextResolve(specifier, context);
  },
});

const { BillingPreviewService } = await import("./billingPreviewService.ts");
const settings = (offered: boolean, enabled: boolean): BillingPreviewSettings => ({ billingPreviewOffered: offered, billingPreview: enabled });

test("the last of several choices is saved and shown, and re-reads the machine minutes once", async () => {
  const saves: boolean[] = [];
  let refreshes = 0;
  const service = new BillingPreviewService(
    { read: async () => settings(true, false), save: async (enabled) => { saves.push(enabled); return settings(true, enabled); } },
    async () => { refreshes += 1; },
  );
  await service.load();
  assert.deepEqual({ ...service.store }, { loaded: true, offered: true, enabled: false, saving: false, error: "" });
  const saving = service.save(true);
  assert.equal(service.store.saving, true);
  assert.equal(service.store.pendingEnabled, true);
  assert.equal(service.store.enabled, false);
  await service.save(false);
  assert.equal(service.store.pendingEnabled, false);
  await saving;
  assert.deepEqual(saves, [true, false]);
  assert.equal(service.store.enabled, false);
  assert.equal(service.store.pendingEnabled, undefined);
  assert.equal(refreshes, 1);
});

test("a failed save keeps the choice and says so until the next one", async () => {
  let fail = true;
  let refreshes = 0;
  const service = new BillingPreviewService(
    { read: async () => settings(true, false), save: async (enabled) => { if (fail) throw new Error("offline"); return settings(true, enabled); } },
    async () => { refreshes += 1; },
  );
  await service.load();
  await service.save(true);
  assert.equal(service.store.enabled, false);
  assert.equal(service.store.saving, false);
  assert.notEqual(service.store.error, "");
  assert.equal(refreshes, 0);
  fail = false;
  await service.save(true);
  assert.equal(service.store.enabled, true);
  assert.equal(service.store.error, "");
});

test("turning it off while a free account still has its Cloud Computer says to delete it first", async () => {
  const refused = new DokodServerError("", 400, "FAILED_PRECONDITION");
  const service = new BillingPreviewService({ read: async () => settings(true, true), save: async () => { throw refused; } }, async () => {});
  await service.load();
  await service.save(false);
  assert.equal(service.store.enabled, true);
  assert.equal(service.store.error, "settings.billingPreview.inUse");
});

test("a read that started before a save does not undo it", async () => {
  const read = Promise.withResolvers<BillingPreviewSettings>();
  const service = new BillingPreviewService(
    { read: () => read.promise, save: async (enabled) => settings(true, enabled) },
    async () => {},
  );
  const loading = service.load();
  await service.save(true);
  read.resolve(settings(true, false));
  await loading;
  assert.equal(service.store.enabled, true);
});

test("a failed read keeps the section hidden", async (context) => {
  context.mock.method(console, "warn", () => {});
  const service = new BillingPreviewService({ read: async () => { throw new Error("offline"); }, save: async () => settings(true, true) }, async () => {});
  await service.load();
  assert.equal(service.store.loaded, false);
  assert.equal(service.store.offered, false);
});
