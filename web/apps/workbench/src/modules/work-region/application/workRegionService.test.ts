import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { WorkRegion } from "@dokod/sdk";
import { proxy } from "valtio/vanilla";

const I18N_STUB_URL =
  "data:text/javascript,export function t(key){return key;}";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith("/i18n") || specifier === "../../../i18n") {
      return { url: I18N_STUB_URL, shortCircuit: true };
    }
    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      !/\.[a-z0-9]+$/i.test(specifier) &&
      context.parentURL?.startsWith("file:")
    ) {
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

const { WorkRegionService } = await import("./workRegionService.ts");

interface Existing { workRegion: WorkRegion | ""; createdAt?: string; lastSeen?: string }

function setup(read: () => Promise<readonly WorkRegion[]>, existing: readonly Existing[] = []) {
  const record = (item: Existing) => ({ computerId: crypto.randomUUID(), kind: "cloud", createdAt: "2026-01-01T00:00:00Z", ...item });
  const store = proxy({ directory: { computers: existing.map(record) } });
  const service = new WorkRegionService({ read }, { store } as never);
  return { service, add: (item: Existing) => store.directory.computers.push(record(item)) };
}

describe("WorkRegionService", () => {
  it("creates the first computer in the default region", async () => {
    const { service } = setup(async () => ["us", "eu"]);
    assert.equal(await service.forNewComputer(), "us");
    service.dispose();
  });

  it("follows the most recently used Cloud Computer, a new one counting from its creation", async () => {
    const { service, add } = setup(async () => ["us", "eu", "india"], [
      { workRegion: "eu", createdAt: "2026-01-01T00:00:00Z", lastSeen: "2026-03-02T00:00:00.5Z" },
      { workRegion: "us", createdAt: "2026-02-01T00:00:00Z", lastSeen: "2026-03-01T00:00:00Z" },
    ]);
    assert.equal(await service.forNewComputer(), "eu");
    add({ workRegion: "india", createdAt: "2026-03-03T00:00:00Z" });
    await Promise.resolve();
    assert.equal(service.store.workRegion, "india");
    service.dispose();
  });

  it("does not follow a computer in a region no longer offered", async () => {
    const { service } = setup(async () => ["us", "eu"], [{ workRegion: "india" }]);
    assert.equal(await service.forNewComputer(), "us");
    service.dispose();
  });

  it("names no region when the deployment offers none", async () => {
    const { service } = setup(async () => [], [{ workRegion: "" }]);
    assert.equal(await service.forNewComputer(), "");
    assert.equal(service.store.status, "ready");
    service.dispose();
  });

  it("reads the regions once, and again after a failure", async () => {
    let reads = 0;
    const { service } = setup(async () => {
      if (++reads === 1) throw new Error("offline");
      return ["us"];
    });
    await Promise.all([service.load(), assert.rejects(service.forNewComputer(), /offline/)]);
    assert.equal(reads, 1);
    assert.equal(service.store.status, "error");
    await service.load();
    await service.load();
    assert.equal(reads, 2);
    assert.equal(service.store.workRegion, "us");
    service.dispose();
  });
});
