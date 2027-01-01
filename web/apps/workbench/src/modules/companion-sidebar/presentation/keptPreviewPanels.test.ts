import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CompanionSidebarService } from "../application/companionSidebarService.ts";
import {
  createInitialKeptPreviewPanelsState,
  discardKeptPanel,
  markKeptPanelIdleUnmounted,
  previewCacheKey,
  resolveRenderedKeptPanels,
  syncActiveKeptPanel,
  type KeptPreviewPanelInput,
} from "./keptPreviewPanels.ts";
import {
  attachHiddenMediaPauseGuard,
  type PauseableMediaElementLike,
} from "../../../../../../packages/file-viewer/src/react/mediaVisibilityPause.ts";

function makePanel(
  scopeKey: string,
  key: string,
  kind = "attachment",
  canGoBack = false,
): KeptPreviewPanelInput {
  const content = { kind, key, payload: { id: key } };
  return {
    cacheKey: previewCacheKey(scopeKey, content),
    scopeKey,
    content,
    canGoBack,
  };
}

describe("CompanionSidebarHost keep-alive 5-minute idle unmount state machine", () => {
  const isKeepable = (kind: string) => kind === "attachment" || kind === "website";

  it("keeps panel mounted when collapsed within 5 minutes for instant reopen", () => {
    const active = makePanel("thread:1", "att-1");
    let state = createInitialKeptPreviewPanelsState(active, true);
    assert.equal(state.panels.length, 1);

    // Collapse sidebar (visible -> false): panel stays mounted with original mountSeq.
    state = syncActiveKeptPanel(state, active, false);
    const collapsedRendered = resolveRenderedKeptPanels(state, {
      activeInput: active,
      visible: false,
      isKindKeepable: isKeepable,
    });
    assert.equal(collapsedRendered.length, 1);
    assert.equal(collapsedRendered[0]?.cacheKey, active.cacheKey);
    assert.equal(collapsedRendered[0]?.mountSeq, 1);

    // Reopen within 5 minutes (visible -> true): same mounted instance is reused.
    state = syncActiveKeptPanel(state, active, true);
    const reopenedRendered = resolveRenderedKeptPanels(state, {
      activeInput: active,
      visible: true,
      isKindKeepable: isKeepable,
    });
    assert.equal(reopenedRendered.length, 1);
    assert.equal(reopenedRendered[0]?.mountSeq, 1);
  });

  it("genuinely unmounts after 5-minute idle timeout and does not re-add on collapsed re-renders", () => {
    const active = makePanel("thread:1", "att-1");
    let state = createInitialKeptPreviewPanelsState(active, true);

    // Collapse, then 5-minute idle timer fires.
    state = markKeptPanelIdleUnmounted(state, active.cacheKey);
    assert.equal(state.panels.length, 0);
    assert.deepEqual(state.idleUnmountedKeys, [active.cacheKey]);

    // Subsequent collapsed render MUST NOT re-add the panel (breaks the 5-minute loop).
    const renderedAfterTimeout = resolveRenderedKeptPanels(state, {
      activeInput: active,
      visible: false,
      isKindKeepable: isKeepable,
    });
    assert.deepEqual(renderedAfterTimeout, []);

    // Even if canGoBack or content changes while still collapsed, it stays unmounted.
    const updatedWhileCollapsed = makePanel("thread:1", "att-1", "attachment", true);
    const nextState = syncActiveKeptPanel(state, updatedWhileCollapsed, false);
    assert.equal(nextState, state);
    assert.deepEqual(
      resolveRenderedKeptPanels(nextState, {
        activeInput: updatedWhileCollapsed,
        visible: false,
        isKindKeepable: isKeepable,
      }),
      [],
    );

    // Once user actively expands the sidebar again (visible -> true), it mounts immediately
    // on frame #1 and clears the idle-unmounted marker.
    const frame1Reopen = resolveRenderedKeptPanels(nextState, {
      activeInput: active,
      visible: true,
      isKindKeepable: isKeepable,
    });
    assert.equal(frame1Reopen.length, 1);
    assert.equal(frame1Reopen[0]?.cacheKey, active.cacheKey);

    const syncedReopen = syncActiveKeptPanel(nextState, active, true);
    assert.equal(syncedReopen.panels.length, 1);
    assert.deepEqual(syncedReopen.idleUnmountedKeys, []);
  });

  it("clears both kept panels and idle-unmounted keys on discard unless still retained", () => {
    const first = makePanel("thread:1", "att-1");
    const second = makePanel("thread:1", "att-2");
    let state = createInitialKeptPreviewPanelsState(first, true);
    state = syncActiveKeptPanel(state, second, true);
    state = markKeptPanelIdleUnmounted(state, first.cacheKey);

    // Discarding old instance of currently retained att-2 must not evict active panel.
    const unchanged = discardKeptPanel(
      state,
      second.content,
      "thread:1",
      (scope) => (scope === "thread:1" ? second.content : null),
    );
    assert.equal(unchanged, state);
    assert.equal(unchanged.panels.length, 1);

    // Discarding idle-unmounted att-1 cleans idleUnmountedKeys.
    const cleaned = discardKeptPanel(
      state,
      first.content,
      "thread:1",
      () => null,
    );
    assert.deepEqual(cleaned.idleUnmountedKeys, []);
    assert.equal(cleaned.panels.length, 1);

    // Discarding att-2 when no longer retained removes it from kept panels.
    const empty = discardKeptPanel(cleaned, second.content, "thread:1", () => null);
    assert.deepEqual(empty.panels, []);
  });

  it("preserves A's mounted iframe across A -> B -> A and two back() presses until all references leave", () => {
    const sidebar = new CompanionSidebarService();
    sidebar.setScope("thread:1");

    let state = createInitialKeptPreviewPanelsState(null, false);
    const syncFromSidebar = () => {
      const { scopeKey, open, content, canGoBack } = sidebar.store;
      if (!scopeKey || !content) return;
      state = syncActiveKeptPanel(
        state,
        {
          cacheKey: previewCacheKey(scopeKey, content),
          scopeKey,
          content,
          canGoBack,
        },
        open,
      );
    };

    sidebar.onContentDiscarded((discarded, discardedScopeKey) => {
      state = discardKeptPanel(state, discarded, discardedScopeKey, (candidateScopeKey) =>
        sidebar.findRetainedContent(candidateScopeKey, discarded),
      );
    });

    const pageA1 = { kind: "website", key: "https://a.example.com", payload: { url: "https://a.example.com", frameVersion: 1 } };
    const pageB = { kind: "website", key: "https://b.example.com", payload: { url: "https://b.example.com", frameVersion: 1 } };
    const pageA2 = { kind: "website", key: "https://a.example.com", payload: { url: "https://a.example.com", frameVersion: 1 } };

    // Open A -> B -> A
    sidebar.open("thread:1", pageA1);
    syncFromSidebar();
    const initialAMountSeq = state.panels.find((p) => p.content.key === "https://a.example.com")?.mountSeq;
    assert.equal(initialAMountSeq, 1);

    sidebar.open("thread:1", pageB);
    syncFromSidebar();
    sidebar.open("thread:1", pageA2);
    syncFromSidebar();
    assert.equal(state.panels.length, 2);

    // Back #1 (A2 -> B): A2 is discarded, but A1 is STILL in history -> A stays mounted without rebinding!
    assert.equal(sidebar.back(), true);
    syncFromSidebar();
    const panelAAfterFirstBack = state.panels.find((p) => p.content.key === "https://a.example.com");
    assert.ok(panelAAfterFirstBack, "A must stay mounted while another A entry remains in back-history");
    assert.equal(panelAAfterFirstBack.mountSeq, initialAMountSeq);
    assert.deepEqual(panelAAfterFirstBack.content, pageA2);
    assert.equal(state.panels.length, 2);

    // Back #2 (B -> A1): B is discarded and unmounted, A1 reuses the exact same mounted iframe instance!
    assert.equal(sidebar.back(), true);
    syncFromSidebar();
    assert.equal(state.panels.length, 1);
    assert.equal(state.panels[0]?.content.key, "https://a.example.com");
    assert.equal(state.panels[0]?.mountSeq, initialAMountSeq);

    // showHome(): last reference to A leaves -> A is finally unmounted.
    sidebar.showHome();
    assert.deepEqual(state.panels, []);

    sidebar.dispose();
  });

  it("keeps refreshed website frameVersion on A(v1) -> B -> A(v3) -> back(B) without regressing to v1", () => {
    const sidebar = new CompanionSidebarService();
    sidebar.setScope("thread:1");

    let state = createInitialKeptPreviewPanelsState(null, false);
    const syncFromSidebar = () => {
      const { scopeKey, open, content, canGoBack } = sidebar.store;
      if (!scopeKey || !content) return;
      state = syncActiveKeptPanel(
        state,
        {
          cacheKey: previewCacheKey(scopeKey, content),
          scopeKey,
          content,
          canGoBack,
        },
        open,
      );
    };

    sidebar.onContentDiscarded((discarded, discardedScopeKey) => {
      state = discardKeptPanel(state, discarded, discardedScopeKey, (candidateScopeKey) =>
        sidebar.findRetainedContent(candidateScopeKey, discarded),
      );
    });

    const pageA1 = {
      kind: "website",
      key: "https://a.example.com",
      payload: { url: "https://a.example.com", frameVersion: 1 },
    };
    const pageB = {
      kind: "website",
      key: "https://b.example.com",
      payload: { url: "https://b.example.com", frameVersion: 2 },
    };
    const pageA2 = {
      kind: "website",
      key: "https://a.example.com",
      payload: { url: "https://a.example.com", frameVersion: 1 },
    };
    const pageA2Refreshed = {
      kind: "website",
      key: "https://a.example.com",
      payload: { url: "https://a.example.com", frameVersion: 3 },
    };

    // Open A(v1) -> B(v2) -> A(v1), then reload A to frameVersion 3.
    sidebar.open("thread:1", pageA1);
    syncFromSidebar();
    sidebar.open("thread:1", pageB);
    syncFromSidebar();
    sidebar.open("thread:1", pageA2);
    syncFromSidebar();
    sidebar.open("thread:1", pageA2Refreshed);
    syncFromSidebar();

    assert.equal(
      (state.panels.find((p) => p.content.key === "https://a.example.com")?.content.payload as {
        frameVersion: number;
      }).frameVersion,
      3,
    );

    // Back to B: A2(v3) is discarded while A1(v1) remains in history.
    // The hidden kept website panel MUST keep frameVersion === 3 so its iframe does not remount in background.
    assert.equal(sidebar.back(), true);
    syncFromSidebar();
    const keptA = state.panels.find((p) => p.content.key === "https://a.example.com");
    assert.ok(keptA);
    assert.equal(keptA.mountSeq, 1);
    assert.equal(
      (keptA.content.payload as { frameVersion: number }).frameVersion,
      3,
    );

    sidebar.dispose();
  });

  it("rebinds kept duplicate attachment panel from discarded A2 bindingId to surviving A1 bindingId on first back()", () => {
    const sidebar = new CompanionSidebarService();
    sidebar.setScope("thread:1");
    const activeBindings = new Set<number>();

    let state = createInitialKeptPreviewPanelsState(null, false);
    const syncFromSidebar = () => {
      const { scopeKey, open, content, canGoBack } = sidebar.store;
      if (!scopeKey || !content) return;
      state = syncActiveKeptPanel(
        state,
        {
          cacheKey: previewCacheKey(scopeKey, content),
          scopeKey,
          content,
          canGoBack,
        },
        open,
      );
    };

    sidebar.onContentDiscarded((discarded, discardedScopeKey) => {
      const bindingId = (discarded.payload as { readonly bindingId?: number } | null)?.bindingId;
      if (typeof bindingId === "number") activeBindings.delete(bindingId);
      state = discardKeptPanel(state, discarded, discardedScopeKey, (candidateScopeKey) =>
        sidebar.findRetainedContent(candidateScopeKey, discarded),
      );
    });

    const attA1 = { kind: "attachment", key: "att-A", payload: { bindingId: 1, attachmentId: "att-A" } };
    const attB = { kind: "attachment", key: "att-B", payload: { bindingId: 2, attachmentId: "att-B" } };
    const attA2 = { kind: "attachment", key: "att-A", payload: { bindingId: 3, attachmentId: "att-A" } };
    activeBindings.add(1);
    sidebar.open("thread:1", attA1);
    syncFromSidebar();

    activeBindings.add(2);
    sidebar.open("thread:1", attB);
    syncFromSidebar();

    activeBindings.add(3);
    sidebar.open("thread:1", attA2);
    syncFromSidebar();
    assert.equal(
      (state.panels.find((p) => p.content.key === "att-A")?.content.payload as { bindingId: number }).bindingId,
      3,
    );

    // Back #1 (A2 -> B): bindingId 3 is deleted, but kept panel A MUST immediately rebind to surviving bindingId 1!
    assert.equal(sidebar.back(), true);
    syncFromSidebar();
    assert.equal(activeBindings.has(3), false);
    assert.equal(activeBindings.has(1), true);
    const keptA = state.panels.find((p) => p.content.key === "att-A");
    assert.ok(keptA);
    assert.equal(keptA.mountSeq, 1);
    assert.equal((keptA.content.payload as { bindingId: number }).bindingId, 1);
    assert.equal(activeBindings.has((keptA.content.payload as { bindingId: number }).bindingId), true);

    sidebar.dispose();
  });
});

describe("Hidden media pause guard on sidebar collapse", () => {
  it("immediately pauses playing media when visible becomes false and blocks background play events", () => {
    const listeners = new Set<() => void>();
    let paused = false;
    let pauseCalls = 0;

    const fakeMedia: PauseableMediaElementLike = {
      get paused() {
        return paused;
      },
      pause() {
        pauseCalls += 1;
        paused = true;
      },
      addEventListener(type, listener) {
        if (type === "play") listeners.add(listener);
      },
      removeEventListener(type, listener) {
        if (type === "play") listeners.delete(listener);
      },
    };

    // Visible: does not pause or register guard.
    assert.equal(attachHiddenMediaPauseGuard(fakeMedia, true), undefined);
    assert.equal(pauseCalls, 0);
    assert.equal(listeners.size, 0);

    // Collapse (visible -> false): pauses immediately.
    const cleanup = attachHiddenMediaPauseGuard(fakeMedia, false);
    assert.equal(pauseCalls, 1);
    assert.equal(paused, true);
    assert.equal(listeners.size, 1);

    // Deferred/external play while still hidden is immediately paused again.
    paused = false;
    for (const listener of listeners) listener();
    assert.equal(pauseCalls, 2);
    assert.equal(paused, true);

    // Re-expand cleanup removes play listener.
    cleanup?.();
    assert.equal(listeners.size, 0);
  });
});
