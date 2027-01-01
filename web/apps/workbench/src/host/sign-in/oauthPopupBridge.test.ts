import "../../../scripts/resolveTestModules.mjs";
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";

const {
  AUTH_POPUP_CHANNEL_NAME,
  AUTH_POPUP_STORAGE_KEY,
  buildAuthPopupCompleteUrl,
  buildAuthPopupStartUrl,
  canUseOAuthPopup,
  isAuthPopupPathname,
  openOAuthPopupWindow,
  parseAuthPopupCompleteParams,
  parseAuthPopupStartParams,
  publishAuthPopupEvent,
  watchAuthPopupEvents,
} = await import("./oauthPopupBridge.ts");

const originalWindow = globalThis.window;
const originalBroadcastChannel = globalThis.BroadcastChannel;

afterEach(() => {
  if (originalWindow === undefined) {
    delete (globalThis as { window?: unknown }).window;
  } else {
    (globalThis as { window?: unknown }).window = originalWindow;
  }
  if (originalBroadcastChannel === undefined) {
    delete (globalThis as { BroadcastChannel?: unknown }).BroadcastChannel;
  } else {
    (globalThis as { BroadcastChannel?: unknown }).BroadcastChannel = originalBroadcastChannel;
  }
});

describe("oauthPopupBridge URL & eligibility helpers", () => {
  it("builds and parses start/complete popup URLs while rejecting malformed inputs", () => {
    const startUrl = buildAuthPopupStartUrl("https://dokod.ai", "google", "sess_12345678");
    assert.equal(
      startUrl,
      "https://dokod.ai/workbench/auth-popup/start?provider=google&session=sess_12345678",
    );
    assert.deepEqual(parseAuthPopupStartParams(new URL(startUrl).search), {
      provider: "google",
      sessionId: "sess_12345678",
    });

    const completeUrl = buildAuthPopupCompleteUrl("https://dokod.ai", "sess_12345678");
    assert.equal(
      completeUrl,
      "https://dokod.ai/workbench/auth-popup/complete?session=sess_12345678",
    );
    assert.deepEqual(parseAuthPopupCompleteParams(new URL(completeUrl).search), {
      sessionId: "sess_12345678",
    });

    assert.equal(parseAuthPopupStartParams("?provider=unknown&session=sess_12345678"), null);
    assert.equal(parseAuthPopupStartParams("?provider=google&session=short"), null);
    assert.equal(parseAuthPopupStartParams("?provider=google&session=bad/chars!!"), null);
    assert.equal(parseAuthPopupCompleteParams("?session=bad"), null);
  });

  it("matches popup auth pathnames with or without /workbench prefix", () => {
    assert.equal(isAuthPopupPathname("/workbench/auth-popup/start"), true);
    assert.equal(isAuthPopupPathname("/workbench/auth-popup/complete/"), true);
    assert.equal(isAuthPopupPathname("/auth-popup/start"), true);
    assert.equal(isAuthPopupPathname("/auth-popup/complete"), true);
    assert.equal(isAuthPopupPathname("/workbench/"), false);
    assert.equal(isAuthPopupPathname("/github/callback"), false);
  });

  it("enables popup OAuth only on same-origin desktop browsers", () => {
    assert.equal(
      canUseOAuthPopup({
        loginUrl: "https://dokod.ai/auth/login",
        currentOrigin: "https://dokod.ai",
        desktopShell: false,
        viewportWidth: 1280,
        hasCoarsePointer: false,
      }),
      true,
    );
    assert.equal(
      canUseOAuthPopup({
        loginUrl: "https://dokod.ai/auth/login",
        currentOrigin: "https://app.dokod.ai",
        desktopShell: false,
        viewportWidth: 1280,
        hasCoarsePointer: false,
      }),
      false,
    );
    assert.equal(
      canUseOAuthPopup({
        loginUrl: "https://dokod.ai/auth/login",
        currentOrigin: "https://dokod.ai",
        desktopShell: true,
        viewportWidth: 1280,
        hasCoarsePointer: false,
      }),
      false,
    );
    assert.equal(
      canUseOAuthPopup({
        loginUrl: "https://dokod.ai/auth/login",
        currentOrigin: "https://dokod.ai",
        desktopShell: false,
        viewportWidth: 390,
        hasCoarsePointer: true,
      }),
      false,
    );
  });
});

describe("oauthPopupBridge popup detection & cross-tab signaling", () => {
  it("synchronously detects blocked popups (null, closed, or throwing window.open)", () => {
    (globalThis as { window?: unknown }).window = {
      outerWidth: 1280,
      outerHeight: 800,
      screenX: 0,
      screenY: 0,
      open: () => null,
    };
    assert.equal(openOAuthPopupWindow("https://dokod.ai/workbench/auth-popup/start"), null);

    (globalThis as { window?: unknown }).window = {
      outerWidth: 1280,
      outerHeight: 800,
      screenX: 0,
      screenY: 0,
      open: () => ({ closed: true }),
    };
    assert.equal(openOAuthPopupWindow("https://dokod.ai/workbench/auth-popup/start"), null);

    (globalThis as { window?: unknown }).window = {
      outerWidth: 1280,
      outerHeight: 800,
      screenX: 0,
      screenY: 0,
      open: () => {
        throw new Error("blocked");
      },
    };
    assert.equal(openOAuthPopupWindow("https://dokod.ai/workbench/auth-popup/start"), null);

    let focused = 0;
    const realPopup = {
      closed: false,
      focus: () => {
        focused += 1;
      },
    };
    (globalThis as { window?: unknown }).window = {
      outerWidth: 1280,
      outerHeight: 800,
      screenX: 100,
      screenY: 50,
      open: () => realPopup,
    };
    assert.equal(openOAuthPopupWindow("https://dokod.ai/workbench/auth-popup/start"), realPopup);
    assert.equal(focused, 1);
  });

  it("delivers opened and completed signals isolated by sessionId across BroadcastChannel and storage fallback", () => {
    const listeners = new Set<(event: StorageEvent) => void>();
    const channelPeers = new Set<{ name: string; onmessage: ((ev: { data: unknown }) => void) | null }>();

    class FakeBroadcastChannel {
      readonly name: string;
      onmessage: ((ev: { data: unknown }) => void) | null = null;
      constructor(name: string) {
        this.name = name;
        channelPeers.add(this);
      }
      postMessage(data: unknown) {
        for (const peer of channelPeers) {
          if (peer !== this && peer.name === this.name) {
            peer.onmessage?.({ data });
          }
        }
      }
      close() {
        channelPeers.delete(this);
      }
    }

    (globalThis as { BroadcastChannel?: unknown }).BroadcastChannel = FakeBroadcastChannel;
    (globalThis as { window?: unknown }).window = {
      addEventListener(type: string, fn: (event: StorageEvent) => void) {
        if (type === "storage") listeners.add(fn);
      },
      removeEventListener(type: string, fn: (event: StorageEvent) => void) {
        if (type === "storage") listeners.delete(fn);
      },
      localStorage: {
        setItem(key: string, value: string) {
          for (const fn of listeners) {
            fn({ key, newValue: value } as StorageEvent);
          }
        },
        removeItem() {},
      },
    };

    let openedCount = 0;
    let completedCount = 0;
    const failures: string[] = [];

    const stop = watchAuthPopupEvents("session_alpha_01", {
      onOpened: () => {
        openedCount += 1;
      },
      onCompleted: () => {
        completedCount += 1;
      },
      onFailed: (reason) => {
        failures.push(reason);
      },
    });

    // Unrelated session must be ignored.
    publishAuthPopupEvent({ type: "completed", sessionId: "session_other_99", at: 1 });
    assert.equal(completedCount, 0);

    // Opened fires once even when both BroadcastChannel and localStorage deliver it.
    publishAuthPopupEvent({ type: "opened", sessionId: "session_alpha_01", at: 2 });
    assert.equal(openedCount, 1);

    // Completed fires once and detaches listeners.
    publishAuthPopupEvent({ type: "completed", sessionId: "session_alpha_01", at: 3 });
    publishAuthPopupEvent({ type: "failed", sessionId: "session_alpha_01", reason: "LATE", at: 4 });
    assert.equal(completedCount, 1);
    assert.deepEqual(failures, []);
    assert.equal(listeners.size, 0);
    stop();

    // Verify channel & storage constants remain stable.
    assert.equal(AUTH_POPUP_CHANNEL_NAME, "dokod.auth-popup.v1");
    assert.equal(AUTH_POPUP_STORAGE_KEY, "dokod.auth-popup.signal.v1");
  });
});
