import "../../../../scripts/transformTestTypes.mjs";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const I18N_STUB_URL =
  "data:text/javascript,export function t(key){return key;}";
const SONNER_STUB_URL =
  "data:text/javascript,export const toastErrors = []; export const toast = { error(msg) { toastErrors.push(msg); }, success() {} };";
const IMAGE_PRELOAD_STUB_URL =
  "data:text/javascript,export async function preloadChatImageUrl(){}";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith("/i18n") || specifier === "../../../i18n") {
      return { url: I18N_STUB_URL, shortCircuit: true };
    }
    if (specifier === "@dokod/ui-system/components/sonner") {
      return { url: SONNER_STUB_URL, shortCircuit: true };
    }
    if (specifier.endsWith("/imagePreloadCache")) {
      return { url: IMAGE_PRELOAD_STUB_URL, shortCircuit: true };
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

const { AccountProfileService } = await import("./accountProfileService.ts");
const { parseBareLoginProvider, resolveAccountDisplayIdentifier } = await import("../domain/accountIdentifier.ts");
const sonnerStub = (await import("@dokod/ui-system/components/sonner" as string)) as {
  toastErrors: string[];
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("AccountProfileService optimistic avatar save", () => {
  it("applies cropped blob preview immediately and swaps to server URL on success", async () => {
    const initial = { id: "acc-1", displayName: "Alice", avatarUrl: "https://cdn.example/old.png" };
    const saved = { id: "acc-1", displayName: "Alice", avatarUrl: "https://cdn.example/new.png" };
    const saveGate = deferred<typeof saved>();
    const updates: string[] = [];
    let released = 0;

    const images = {
      read: async () => ({ url: "blob:src", width: 200, height: 200 }),
      crop: async () => new Blob(["png"], { type: "image/png" }),
      release: () => {
        released += 1;
      },
    };
    const port = {
      save: async () => saveGate.promise,
    };

    const service = new AccountProfileService(initial, images, port, (acc) => {
      updates.push(acc.avatarUrl);
    });
    await service.select(new File(["img"], "avatar.png", { type: "image/png" }));
    assert.ok(service.store.source);

    const pending = service.save({ x: 0, y: 0, width: 100, height: 100 });
    await new Promise((r) => setTimeout(r, 10));

    // Crop dialog closed and optimistic blob URL applied immediately before port.save resolves.
    assert.equal(service.store.source, null);
    assert.equal(released, 1);
    assert.match(service.store.account.avatarUrl, /^blob:/);
    assert.equal(updates.length, 1);

    saveGate.resolve(saved);
    await pending;

    assert.equal(service.store.account.avatarUrl, saved.avatarUrl);
    assert.equal(updates.at(-1), saved.avatarUrl);
    assert.equal(service.store.saving, false);
    service.dispose();
  });

  it("rolls back avatar URL and surfaces toast error when port.save fails", async () => {
    sonnerStub.toastErrors.length = 0;
    const initial = { id: "acc-1", displayName: "Alice", avatarUrl: "https://cdn.example/old.png" };
    const saveGate = deferred<typeof initial>();
    const updates: string[] = [];

    const images = {
      read: async () => ({ url: "blob:src", width: 200, height: 200 }),
      crop: async () => new Blob(["png"], { type: "image/png" }),
      release: () => undefined,
    };
    const port = {
      save: async () => saveGate.promise,
    };

    const service = new AccountProfileService(initial, images, port, (acc) => {
      updates.push(acc.avatarUrl);
    });
    await service.select(new File(["img"], "avatar.png", { type: "image/png" }));

    const pending = service.save({ x: 0, y: 0, width: 100, height: 100 });
    await new Promise((r) => setTimeout(r, 10));
    assert.match(service.store.account.avatarUrl, /^blob:/);

    saveGate.reject(new Error("upload failed"));
    await pending;

    assert.equal(service.store.account.avatarUrl, initial.avatarUrl);
    assert.equal(updates.at(-1), initial.avatarUrl);
    assert.equal(service.store.error, "common.profile.saveFailed");
    assert.equal(sonnerStub.toastErrors.length, 1);
    service.dispose();
  });

  it("resolves account identifier preferring email, falling back to phone/OAuth, and avoiding duplicate displayName", async () => {
    assert.equal(
      resolveAccountDisplayIdentifier(
        [
          { provider: "github", display: "linxiaoman" },
          { provider: "email", display: "xiaoman@example.com" },
          { provider: "phone", display: "138****1234" },
        ],
        "林小满",
      ),
      "xiaoman@example.com",
    );
    assert.equal(
      resolveAccountDisplayIdentifier(
        [
          { provider: "github", display: "linxiaoman" },
          { provider: "google", display: "xiaoman@example.com" },
        ],
        "林小满",
      ),
      "xiaoman@example.com",
    );
    assert.equal(
      resolveAccountDisplayIdentifier(
        [
          { provider: "wechat", display: "林小满" },
          { provider: "phone", display: "138****1234" },
        ],
        "林小满",
      ),
      "138****1234",
    );
    assert.equal(
      resolveAccountDisplayIdentifier(
        [{ provider: "github", display: "linxiaoman" }],
        "林小满",
      ),
      "linxiaoman",
    );
    assert.equal(
      resolveAccountDisplayIdentifier(
        [{ provider: "google", display: "林小满" }],
        "林小满",
      ),
      "",
    );
    assert.equal(
      resolveAccountDisplayIdentifier(
        [{ provider: "email", display: "z***@example.com" }],
        "zhangsan@example.com",
      ),
      "",
    );
    assert.equal(
      resolveAccountDisplayIdentifier(
        [{ provider: "email", display: "z***@example.com" }],
        "zhangsan",
      ),
      "z***@example.com",
    );
    assert.equal(
      resolveAccountDisplayIdentifier(
        [{ provider: "phone", display: "138****1234" }],
        "13800131234",
      ),
      "",
    );
    assert.equal(
      resolveAccountDisplayIdentifier(
        [
          { provider: "github", display: "github" },
          { provider: "google", display: "linxiaoman" },
        ],
        "林小满",
      ),
      "linxiaoman",
    );
    assert.equal(
      resolveAccountDisplayIdentifier(
        [{ provider: "github", display: "github" }],
        "张三",
      ),
      "github",
    );
    assert.equal(parseBareLoginProvider("github"), "github");
    assert.equal(parseBareLoginProvider(" Google "), "google");
    assert.equal(parseBareLoginProvider("wechat"), "wechat");
    assert.equal(parseBareLoginProvider("linxiaoman"), null);

    let readCalls = 0;
    const images = {
      read: async () => ({ url: "blob:src", width: 200, height: 200 }),
      crop: async () => new Blob(["png"], { type: "image/png" }),
      release: () => undefined,
    };
    const service = new AccountProfileService(
      { id: "acc-1", displayName: "林小满", avatarUrl: "" },
      images,
      {
        save: async () => ({ id: "acc-1", displayName: "林小满", avatarUrl: "" }),
        readLoginIdentities: async () => {
          readCalls += 1;
          return [
            { provider: "github", display: "linxiaoman" },
            { provider: "email", display: "xiaoman@example.com" },
          ];
        },
      },
      () => {},
    );

    await Promise.all([service.loadAccountName(), service.loadAccountName()]);
    await service.loadAccountName();
    assert.equal(readCalls, 1);
    assert.equal(service.store.accountName, "xiaoman@example.com");

    service.dispose();
  });

  it("cancels pending crop on cancel(), ignores cancel() during upload, and aborts upload on dispose()", async () => {
    const initial = { id: "acc-1", displayName: "Alice", avatarUrl: "https://cdn.example/old.png" };
    let cropGate = deferred<Blob>();
    let saveGate = deferred<typeof initial>();
    const signals: AbortSignal[] = [];
    const service = new AccountProfileService(
      initial,
      { read: async () => ({ url: "blob:src", width: 200, height: 200 }), crop: () => cropGate.promise, release: () => undefined },
      { save: (_img, signal) => { signals.push(signal); return saveGate.promise; } },
      () => undefined,
    );

    // 1. cancel() during crop prevents port.save from ever starting (e.g. logout during crop).
    await service.select(new File(["img"], "a.png", { type: "image/png" }));
    const cropped = service.save({ x: 0, y: 0, width: 100, height: 100 });
    service.cancel();
    cropGate.resolve(new Blob(["png"], { type: "image/png" }));
    await cropped;
    assert.equal(signals.length, 0);

    // 2. Once port.save has started, cancel() does not abort it, while dispose() (logout) does.
    cropGate = deferred<Blob>();
    await service.select(new File(["img"], "b.png", { type: "image/png" }));
    const uploading = service.save({ x: 0, y: 0, width: 100, height: 100 });
    cropGate.resolve(new Blob(["png"], { type: "image/png" }));
    await new Promise<void>(r => setImmediate(r));
    service.cancel();
    assert.equal(service.store.saving, true);
    assert.equal(signals[0]?.aborted, false);

    service.dispose();
    assert.equal(signals[0]?.aborted, true);
    saveGate.reject(new Error("aborted"));
    await uploading;
  });
});
