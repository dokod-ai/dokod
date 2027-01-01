import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const I18N_STUB_URL =
  "data:text/javascript,export function t(key){return key;}";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith("/i18n") || specifier === "../i18n") {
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

const { connectGitHub } = await import("./githubConnection.ts");

test("opens GitHub authorization in the system browser and resolves when focus finds the connection", async () => {
  const opened: string[] = [];
  const authorizeOptions: unknown[] = [];
  const listeners = new Map<string, Set<() => void>>();
  const prevWindow = globalThis.window;
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      dokodDesktop: { appLink: true },
      open(url: string) {
        opened.push(url);
        return null;
      },
      addEventListener(type: string, listener: () => void) {
        let set = listeners.get(type);
        if (!set) listeners.set(type, (set = new Set()));
        set.add(listener);
      },
      removeEventListener(type: string, listener: () => void) {
        listeners.get(type)?.delete(listener);
      },
    },
  });
  let connection: { status: "disconnected" | "connected" | "reauth_required"; revision: string; userId: string } = {
    status: "disconnected",
    revision: "0",
    userId: "",
  };
  try {
    const pending = connectGitHub(
      async (_signal, options) => {
        authorizeOptions.push(options);
        return { authorizeUrl: "https://github.com/login/oauth/authorize?state=s1" };
      },
      new AbortController().signal,
      undefined,
      async () => connection,
    );
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(opened, ["https://github.com/login/oauth/authorize?state=s1"]);
    // The callback page offers dokod://open because this shell takes it back.
    assert.deepEqual(authorizeOptions, [{ returnTarget: "mac_app" }]);
    connection = { status: "connected", revision: "1", userId: "42" };
    for (const listener of listeners.get("focus") ?? []) listener();
    assert.equal(await pending, true);
  } finally {
    Object.defineProperty(globalThis, "window", { configurable: true, value: prevWindow });
  }
});

test("waits for a new connection revision when switching accounts in the desktop shell", async () => {
  const opened: string[] = [];
  const listeners = new Map<string, Set<() => void>>();
  const prevWindow = globalThis.window;
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      dokodDesktop: { appLink: true },
      open(url: string) {
        opened.push(url);
        return null;
      },
      addEventListener(type: string, listener: () => void) {
        let set = listeners.get(type);
        if (!set) listeners.set(type, (set = new Set()));
        set.add(listener);
      },
      removeEventListener(type: string, listener: () => void) {
        listeners.get(type)?.delete(listener);
      },
    },
  });
  let connection: { status: "disconnected" | "connected" | "reauth_required"; revision: string; userId: string } = {
    status: "connected",
    revision: "3",
    userId: "42",
  };
  let settled = false;
  try {
    const pending = connectGitHub(
      async () => ({ authorizeUrl: "https://github.com/login/oauth/authorize?state=s2&prompt=select_account" }),
      new AbortController().signal,
      undefined,
      async () => connection,
    ).then(result => {
      settled = true;
      return result;
    });
    await new Promise(resolve => setImmediate(resolve));
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(opened, ["https://github.com/login/oauth/authorize?state=s2&prompt=select_account"]);
    // Returning focus while the previous connection is still unchanged must not finish the switch.
    for (const listener of listeners.get("focus") ?? []) listener();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(settled, false);

    // Once GitHub completes and bumps the revision, the switch resolves.
    connection = { status: "connected", revision: "4", userId: "99" };
    for (const listener of listeners.get("focus") ?? []) listener();
    assert.equal(await pending, true);
  } finally {
    Object.defineProperty(globalThis, "window", { configurable: true, value: prevWindow });
  }
});
