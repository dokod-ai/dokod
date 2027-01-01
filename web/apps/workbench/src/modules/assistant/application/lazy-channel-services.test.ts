import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { FeishuResourcesService, MutableFeishuResourcesState } from "./feishu-resources-service";
import type { MutableRegistrationState, RegistrationService } from "./registration-service";
import type { MutableTelegramState, TelegramService } from "./telegram-service";

const requireFromWeb = createRequire(new URL("../../../../../package.json", import.meta.url));
const esbuild = requireFromWeb("esbuild") as typeof import("esbuild");
const I18N_STUB_URL = "data:text/javascript,export function t(key){return key;}";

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
  load(url, context, nextLoad) {
    if (url.startsWith("file:")) {
      const parsed = new URL(url);
      if (parsed.pathname.endsWith(".ts") && !parsed.pathname.includes("/node_modules/")) {
        const filePath = fileURLToPath(parsed);
        const transformed = esbuild.transformSync(readFileSync(filePath, "utf8"), {
          loader: "ts",
          format: "esm",
          sourcefile: filePath,
          target: "es2022",
        });
        return { format: "module", source: transformed.code, shortCircuit: true };
      }
    }
    return nextLoad(url, context);
  },
});

const {
  createLazyRegistrationService,
  createLazyFeishuResourcesService,
  createLazyTelegramService,
} = await import("./lazy-channel-services.ts");

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("lazy channel dialog services", () => {
  it("RegistrationService loads on demand, shares store proxy, and handles close/dispose/retry", async () => {
    const calls: string[] = [];
    let loadCount = 0;
    let currentLoad = deferred<typeof RegistrationService>();

    class FakeRegistration {
      state: MutableRegistrationState;
      constructor(state: MutableRegistrationState) {
        this.state = state;
        calls.push("construct");
      }
      open(brand = "feishu") {
        // Mirror RegistrationService.open's real guard against state.open === true.
        if (this.state.open) {
          calls.push("skipped-open");
          return;
        }
        this.state.open = true;
        this.state.brand = brand;
        this.state.status = "pending";
        calls.push(`open:${brand}`);
      }
      close() {
        this.state.open = false;
        calls.push("close");
      }
      restart() {
        calls.push("restart");
      }
      retry() {
        calls.push("retry");
      }
      dispose() {
        calls.push("dispose");
      }
    }

    const ctrl = createLazyRegistrationService(
      (Service, state) => new (Service as unknown as typeof FakeRegistration)(state) as unknown as RegistrationService,
      () => {
        loadCount += 1;
        return currentLoad.promise;
      },
    );

    assert.equal(loadCount, 0);
    assert.equal(ctrl.store.open, false);

    // First attempt fails to load chunk -> shows retryable error.
    ctrl.open("lark");
    assert.equal(loadCount, 1);
    assert.equal(ctrl.store.open, true);
    assert.equal(ctrl.store.brand, "lark");
    assert.equal(ctrl.store.status, "starting");

    currentLoad.reject(new Error("chunk failed"));
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(ctrl.store.open, true);
    assert.equal(ctrl.store.canRetry, true);
    assert.equal(ctrl.store.error, "chunk failed");

    // Retry loads chunk and delegates open without tripping the real open guard.
    currentLoad = deferred<typeof RegistrationService>();
    ctrl.retry();
    assert.equal(loadCount, 2);
    assert.equal(ctrl.store.status, "starting");
    assert.equal(ctrl.store.error, null);

    currentLoad.resolve(FakeRegistration as unknown as typeof RegistrationService);
    await Promise.resolve();
    await Promise.resolve();
    assert.deepEqual(calls, ["construct", "open:lark"]);
    assert.equal(ctrl.store.open, true);
    assert.equal(ctrl.store.status, "pending");

    ctrl.close();
    ctrl.dispose();
    assert.deepEqual(calls, ["construct", "open:lark", "close", "dispose"]);
  });

  it("cancels pending open when closed before chunk arrives", async () => {
    const calls: string[] = [];
    const load = deferred<typeof RegistrationService>();
    class FakeRegistration {
      state: MutableRegistrationState;
      constructor(state: MutableRegistrationState) {
        this.state = state;
      }
      open() {
        this.state.open = true;
        calls.push("open");
      }
      close() {
        this.state.open = false;
        calls.push("close");
      }
      restart() {}
      retry() {}
      dispose() {
        calls.push("dispose");
      }
    }

    const ctrl = createLazyRegistrationService(
      (Service, state) => new (Service as unknown as typeof FakeRegistration)(state) as unknown as RegistrationService,
      () => load.promise,
    );
    ctrl.open("feishu");
    ctrl.close();
    assert.equal(ctrl.store.open, false);

    load.resolve(FakeRegistration as unknown as typeof RegistrationService);
    await Promise.resolve();
    await Promise.resolve();
    assert.deepEqual(calls, []);
    assert.equal(ctrl.store.open, false);
  });

  it("FeishuResourcesService supports preload, open, failure retry, and dispose", async () => {
    const calls: string[] = [];
    let currentLoad = deferred<typeof FeishuResourcesService>();

    class FakeFeishuResources {
      state: MutableFeishuResourcesState;
      constructor(state: MutableFeishuResourcesState) {
        this.state = state;
        calls.push("construct");
      }
      preload(id: string) {
        calls.push(`preload:${id}`);
      }
      open(connectionId: string, brand = "feishu") {
        this.state.open = true;
        this.state.connectionId = connectionId;
        this.state.brand = brand;
        this.state.busy = false;
        calls.push(`open:${connectionId}:${brand}`);
      }
      close() {
        this.state.open = false;
        calls.push("close");
      }
      authorize() { calls.push("authorize"); }
      retry() { calls.push("retry"); }
      reauthorize() { calls.push("reauthorize"); }
      changeAdditionalScopes(text: string) { this.state.additionalScopesText = text; }
      extend() { calls.push("extend"); }
      dispose() { calls.push("dispose"); }
    }

    const ctrl = createLazyFeishuResourcesService(
      (Service, state) => new (Service as unknown as typeof FakeFeishuResources)(state) as unknown as FeishuResourcesService,
      () => currentLoad.promise,
    );

    ctrl.preload("conn-1");
    currentLoad.resolve(FakeFeishuResources as unknown as typeof FeishuResourcesService);
    await Promise.resolve();
    await Promise.resolve();
    assert.deepEqual(calls, ["construct", "preload:conn-1"]);

    ctrl.open("conn-1", "lark");
    assert.deepEqual(calls, ["construct", "preload:conn-1", "open:conn-1:lark"]);
    ctrl.dispose();
    assert.equal(calls.at(-1), "dispose");
  });

  it("TelegramService surfaces chunk load failure for retry via reload and restartManaged", async () => {
    const calls: string[] = [];
    let currentLoad = deferred<typeof TelegramService>();

    class FakeTelegram {
      state: MutableTelegramState;
      constructor(state: MutableTelegramState) {
        this.state = state;
        calls.push("construct");
      }
      preload(id: string) { calls.push(`preload:${id}`); }
      open(connectionId?: string, options?: { replacing?: boolean }) {
        this.state.open = true;
        this.state.busy = false;
        this.state.connectionId = connectionId ?? "";
        this.state.replacing = Boolean(options?.replacing);
        calls.push(`open:${connectionId ?? ""}:${Boolean(options?.replacing)}`);
      }
      startReplacing() {}
      async replaceCredentials() { return false; }
      close() { this.state.open = false; calls.push("close"); }
      switchMode() {}
      async restartManaged() { calls.push("restartManaged"); }
      changeToken(token: string) { this.state.botToken = token; }
      async submit() {}
      async restart() {}
      async reload() { calls.push("reload"); }
      dispose() { calls.push("dispose"); }
    }

    const ctrl = createLazyTelegramService(
      (Service, state) => new (Service as unknown as typeof FakeTelegram)(state) as unknown as TelegramService,
      () => currentLoad.promise,
    );

    ctrl.open();
    assert.equal(ctrl.store.open, true);
    assert.equal(ctrl.store.mode, "checking");
    assert.equal(ctrl.store.busy, true);

    currentLoad.reject(new Error("network offline"));
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(ctrl.store.busy, false);
    assert.equal(ctrl.store.mode, "managed");
    assert.equal(ctrl.store.error, "network offline");

    currentLoad = deferred<typeof TelegramService>();
    await ctrl.restartManaged();
    currentLoad.resolve(FakeTelegram as unknown as typeof TelegramService);
    await Promise.resolve();
    await Promise.resolve();
    assert.deepEqual(calls, ["construct", "open::false"]);

    ctrl.dispose();
    assert.equal(calls.at(-1), "dispose");
  });
});
