import assert from "node:assert/strict";
import test from "node:test";

import { messages } from "../../app/i18n/messages.ts";
import {
  handbackErrorText,
  computeAgentOverlayState,
  computeGlowCutoutRects,
  computeGlowScreenBounds,
  computeMaxPillWidth,
  computePillContentBounds,
  defaultPillCutoutShapes,
  doesActivityMatchTab,
  mapRpcMethodToActionText,
  movePillPlace,
  sanitizeOverlayConfig,
  scaleAndClampPointerEvent,
} from "./agent-overlay-state.ts";
import type { LocalBrowserTabSummary } from "../host.ts";

function makeTab(overrides: Partial<LocalBrowserTabSummary> = {}): LocalBrowserTabSummary {
  return {
    tabId: "tab_agent_1",
    url: "https://example.com",
    title: "Example",
    canGoBack: false,
    canGoForward: false,
    secure: true,
    partition: "persist:dokod-browser",
    isEphemeral: false,
    createdBy: "agent",
    ownerKind: "agent",
    ownerLabel: "Agent (space-1)",
    memoryState: "active",
    unsettled: false,
    epoch: 1,
    active: true,
    ...overrides,
  };
}

const stageRect = { x: 400, y: 84, width: 600, height: 700 };

test("hidden states when invisible, occluded, missing rect, or user tab", () => {
  const agentTab = makeTab();
  assert.deepEqual(
    computeAgentOverlayState({
      panelVisible: false,
      occluded: false,
      panelRect: stageRect,
      activeTab: agentTab,
      activity: null,
      activityActive: false,
    }),
    { mode: "hidden", tabId: "tab_agent_1", glowVisible: false, pillVisible: false, actionText: "" },
  );
  assert.equal(
    computeAgentOverlayState({
      panelVisible: true,
      occluded: true,
      panelRect: stageRect,
      activeTab: agentTab,
      activity: null,
      activityActive: false,
    }).mode,
    "hidden",
  );
  assert.equal(
    computeAgentOverlayState({
      panelVisible: true,
      occluded: false,
      panelRect: null,
      activeTab: agentTab,
      activity: null,
      activityActive: false,
    }).mode,
    "hidden",
  );
  assert.equal(
    computeAgentOverlayState({
      panelVisible: true,
      occluded: false,
      panelRect: stageRect,
      activeTab: makeTab({ tabId: "tab_user", createdBy: "user", ownerKind: "none", ownerLabel: undefined }),
      activity: null,
      activityActive: false,
    }).mode,
    "hidden",
  );
  assert.equal(
    computeAgentOverlayState({
      panelVisible: true,
      occluded: false,
      panelRect: stageRect,
      activeTab: null,
      activity: null,
      activityActive: false,
    }).mode,
    "hidden",
  );
});

test("agent-active vs agent-idle transitions and activity matching", () => {
  const agentTab = makeTab({ tabId: "tab_a", ownerLabel: "Agent (s1)" });
  const idle = computeAgentOverlayState({
    panelVisible: true,
    occluded: false,
    panelRect: stageRect,
    activeTab: agentTab,
    activity: null,
    activityActive: false,
  });
  assert.deepEqual(idle, {
    mode: "agent-idle",
    tabId: "tab_a",
    glowVisible: true,
    pillVisible: true,
    actionText: messages.en.overlay.agentWaiting,
  });

  const matchingByPage = computeAgentOverlayState({
    panelVisible: true,
    occluded: false,
    panelRect: stageRect,
    activeTab: agentTab,
    activity: { activeCount: 1, spaceId: "other", pageId: "tab_a", method: "script run" },
    activityActive: true,
  });
  assert.deepEqual(matchingByPage, {
    mode: "agent-active",
    tabId: "tab_a",
    glowVisible: true,
    pillVisible: true,
    actionText: messages.en.overlay.actionScript,
  });

  const mismatchByPage = computeAgentOverlayState({
    panelVisible: true,
    occluded: false,
    panelRect: stageRect,
    activeTab: agentTab,
    activity: { activeCount: 1, spaceId: "s1", pageId: "tab_other", method: "script run" },
    activityActive: true,
  });
  assert.equal(mismatchByPage.mode, "agent-idle");

  assert.equal(
    doesActivityMatchTab({ activeCount: 1, spaceId: "s1", method: "tab new" }, agentTab),
    true,
  );
  assert.equal(
    doesActivityMatchTab({ activeCount: 1, spaceId: "s2", method: "tab new" }, agentTab),
    false,
  );
  assert.equal(
    doesActivityMatchTab(
      { activeCount: 1, spaceId: "s2", method: "tab new" },
      makeTab({ ownerLabel: "Custom Agent" }),
    ),
    true,
  );
  assert.equal(
    doesActivityMatchTab(
      { activeCount: 1, spaceId: "s2", method: "tab new" },
      makeTab({ ownerKind: "none" }),
    ),
    false,
  );
});

test("human takeover or handoff shows pill on both agent-created and claimed user tabs", () => {
  const takenOver = computeAgentOverlayState({
    panelVisible: true,
    occluded: false,
    panelRect: stageRect,
    activeTab: makeTab({ ownerKind: "human", createdBy: "agent" }),
    activity: { activeCount: 1, spaceId: "space-1", pageId: "tab_agent_1", method: "script run" },
    activityActive: true,
  });
  assert.deepEqual(takenOver, {
    mode: "human",
    tabId: "tab_agent_1",
    glowVisible: false,
    pillVisible: true,
    actionText: "",
  });

  const userCreatedHuman = computeAgentOverlayState({
    panelVisible: true,
    occluded: false,
    panelRect: stageRect,
    activeTab: makeTab({
      ownerKind: "human",
      createdBy: "user",
      handoffReason: "请完成企业 SSO 登录",
    }),
    activity: null,
    activityActive: false,
  });
  assert.deepEqual(userCreatedHuman, {
    mode: "human",
    tabId: "tab_agent_1",
    glowVisible: false,
    pillVisible: true,
    actionText: "请完成企业 SSO 登录",
  });
});

test("a crashed page says so in the language of the workbench", () => {
  const { mode, actionText } = computeAgentOverlayState({
    panelVisible: true,
    occluded: false,
    panelRect: stageRect,
    activeTab: makeTab({ ownerKind: "human", handoffReason: "网页崩溃了", pageCrashed: true }),
    activity: null,
    activityActive: false,
    strings: { ...messages.en.overlay, pageCrashed: "This page crashed" },
  });
  assert.deepEqual([mode, actionText], ["human", "This page crashed"]);
});

test("mapRpcMethodToActionText maps known methods and falls back empty", () => {
  assert.equal(mapRpcMethodToActionText("tab new"), messages.en.overlay.actionNavigate);
  assert.equal(mapRpcMethodToActionText("tab list"), messages.en.overlay.actionInspect);
  assert.equal(mapRpcMethodToActionText("script run"), messages.en.overlay.actionScript);
  assert.equal(mapRpcMethodToActionText("unknown_method"), "");
});

test("computeGlowScreenBounds applies zoom, clamping, and macOS corner radius", () => {
  const result = computeGlowScreenBounds({
    contentBounds: { x: 100, y: 50, width: 1000, height: 800 },
    panelRect: { x: 400, y: 100, width: 600, height: 700 },
    zoomFactor: 1,
    isMac: true,
    isFullScreen: false,
  });
  assert.deepEqual(result, {
    bounds: { x: 500, y: 150, width: 600, height: 700 },
    bottomRightRadius: 10,
  });

  const zoomed = computeGlowScreenBounds({
    contentBounds: { x: 100, y: 50, width: 1000, height: 800 },
    panelRect: { x: 400, y: 80, width: 500, height: 600 },
    zoomFactor: 1.25,
    isMac: true,
    isFullScreen: false,
  });
  assert.deepEqual(zoomed, {
    bounds: { x: 600, y: 150, width: 500, height: 700 },
    bottomRightRadius: 10,
  });

  const fullscreen = computeGlowScreenBounds({
    contentBounds: { x: 0, y: 0, width: 1000, height: 800 },
    panelRect: { x: 400, y: 100, width: 600, height: 700 },
    zoomFactor: 1,
    isMac: true,
    isFullScreen: true,
  });
  assert.equal(fullscreen?.bottomRightRadius, 0);

  const nonEdge = computeGlowScreenBounds({
    contentBounds: { x: 0, y: 0, width: 1000, height: 800 },
    panelRect: { x: 400, y: 100, width: 580, height: 680 },
    zoomFactor: 1,
    isMac: true,
    isFullScreen: false,
  });
  assert.equal(nonEdge?.bottomRightRadius, 0);

  assert.equal(
    computeGlowScreenBounds({
      contentBounds: { x: 0, y: 0, width: 1000, height: 800 },
      panelRect: { x: 980, y: 780, width: 100, height: 100 },
      zoomFactor: 1,
      isMac: true,
      isFullScreen: false,
    }),
    null,
  );
});

test("computePillContentBounds centers the pill and clamps it", () => {
  const centered = computePillContentBounds({
    panelRect: { x: 400, y: 84, width: 600, height: 700 },
    zoomFactor: 1,
    contentSize: { width: 1200, height: 800 },
    measuredSize: { width: 320, height: 64 },
  });
  assert.deepEqual(centered, { x: 540, y: 720, width: 320, height: 64 });

  const clamped = computePillContentBounds({
    panelRect: { x: 100, y: 80, width: 220, height: 300 },
    zoomFactor: 1,
    contentSize: { width: 1000, height: 800 },
    measuredSize: { width: 420, height: 400 },
  });
  assert.deepEqual(clamped, { x: 100, y: 80, width: 220, height: 300 });

  assert.equal(
    computePillContentBounds({
      panelRect: { x: 100, y: 80, width: 120, height: 300 },
      zoomFactor: 1,
      contentSize: { width: 1000, height: 800 },
      measuredSize: { width: 300, height: 64 },
    }),
    null,
  );
});

test("movePillPlace keeps the pill in the panel and puts it at an edge close by", () => {
  const stage = {
    panelRect: { x: 200, y: 40, width: 700, height: 600 },
    zoomFactor: 1,
    contentSize: { width: 900, height: 640 },
    measuredSize: { width: 394, height: 58 },
  };
  const boundsAfter = (dx: number, dy: number, released = true) =>
    computePillContentBounds({ ...stage, place: movePillPlace({ ...stage, dx, dy, released })! });

  assert.deepEqual(boundsAfter(-100, -300), { x: 253, y: 282, width: 394, height: 58 });
  assert.deepEqual(boundsAfter(9000, -9000), { x: 506, y: 40, width: 394, height: 58 });
  assert.equal(boundsAfter(-145, 0, false)?.x, 208);
  assert.equal(boundsAfter(-145, 0)?.x, 200);

  const place = movePillPlace({ ...stage, dx: 153, dy: -542, released: true })!;
  const smaller = { ...stage, panelRect: { x: 500, y: 40, width: 400, height: 260 } };
  assert.deepEqual(computePillContentBounds({ ...smaller, place }), { x: 506, y: 40, width: 394, height: 58 });
  // An error above the pill moves it down only as far as it needs.
  assert.deepEqual(computePillContentBounds({ ...stage, measuredSize: { width: 394, height: 96 }, place }), { x: 506, y: 40, width: 394, height: 96 });
});

test("computeMaxPillWidth caps pill width to panel stage width and 560px ceiling", () => {
  assert.equal(
    computeMaxPillWidth({
      panelRect: { x: 400, y: 60, width: 800, height: 700 },
      zoomFactor: 1,
      contentSize: { width: 1400, height: 900 },
    }),
    560,
  );
  assert.equal(
    computeMaxPillWidth({
      panelRect: { x: 400, y: 60, width: 420, height: 700 },
      zoomFactor: 1,
      contentSize: { width: 1400, height: 900 },
    }),
    420,
  );
  assert.equal(
    computeMaxPillWidth({
      panelRect: null,
      zoomFactor: 1,
      contentSize: { width: 1400, height: 900 },
    }),
    560,
  );
});

test("sanitizeOverlayConfig filters invalid values and unknown keys", () => {
  assert.deepEqual(sanitizeOverlayConfig(null), {});
  assert.deepEqual(sanitizeOverlayConfig("bad"), {});
  assert.deepEqual(
    sanitizeOverlayConfig({
      theme: "dark",
      lang: " en ",
      extra: true,
      strings: {
        agentOperating: "Agent active",
        agentHolding: "",
        takeoverAction: 123,
        unknownKey: "ignored",
      },
    }),
    {
      theme: "dark",
      lang: "en",
      strings: {
        agentOperating: "Agent active",
      },
    },
  );
  assert.deepEqual(sanitizeOverlayConfig({ theme: "neon", lang: "  ", strings: {} }), {});
});

test("scaleAndClampPointerEvent scales by zoom, clamps bounds, and drops invalid coords/boxes", () => {
  assert.deepEqual(
    scaleAndClampPointerEvent(
      {
        tabId: "tab-1",
        kind: "click",
        x: 200,
        y: 120,
        box: { x: 180, y: 100, width: 40, height: 40 },
        button: "right",
        clickCount: 2,
      },
      { guestZoomFactor: 1.25, viewport: { width: 800, height: 600 } },
    ),
    {
      tabId: "tab-1",
      kind: "click",
      x: 250,
      y: 150,
      box: { x: 225, y: 125, width: 50, height: 50 },
      button: "right",
      clickCount: 2,
    },
  );

  // A page that is shown smaller has a margin around it.
  const { x, y, box } = scaleAndClampPointerEvent(
    { tabId: "tab-1", kind: "click", x: 200, y: 120, box: { x: 180, y: 100, width: 40, height: 40 } },
    { guestZoomFactor: 0.5, viewport: { width: 640, height: 400 }, origin: { x: 0, y: 150 } },
  )!;
  assert.deepEqual({ x, y, box }, { x: 100, y: 210, box: { x: 90, y: 200, width: 20, height: 20 } });

  // Clamps edge box and strips box completely when off-screen.
  assert.deepEqual(
    scaleAndClampPointerEvent(
      {
        tabId: "tab-1",
        kind: "move",
        x: -20,
        y: 900,
        box: { x: -10, y: 580, width: 30, height: 50 },
      },
      { guestZoomFactor: 1, viewport: { width: 400, height: 600 } },
    ),
    {
      tabId: "tab-1",
      kind: "move",
      x: 0,
      y: 600,
      box: { x: 0, y: 580, width: 20, height: 20 },
    },
  );

  const droppedBox = scaleAndClampPointerEvent(
    {
      tabId: "tab-1",
      kind: "click",
      x: 50,
      y: 50,
      box: { x: 500, y: 700, width: 40, height: 20 },
    },
    { guestZoomFactor: 0, viewport: { width: 400, height: 600 } },
  );
  assert.deepEqual(droppedBox, { tabId: "tab-1", kind: "click", x: 50, y: 50 });

  // Preserves scroll deltas and never leaks unexpected properties.
  assert.deepEqual(
    scaleAndClampPointerEvent(
      {
        tabId: "tab-1",
        kind: "scroll",
        x: 100,
        y: 200,
        deltaX: 12.4,
        deltaY: -120.6,
        durationMs: 1450,
        ...({ text: "secret-password" } as object),
      },
      { guestZoomFactor: 1, viewport: { width: 400, height: 600 } },
    ),
    { tabId: "tab-1", kind: "scroll", x: 100, y: 200, deltaX: 12, deltaY: -121, durationMs: 1000 },
  );

  assert.deepEqual(
    scaleAndClampPointerEvent(
      {
        tabId: "tab-1",
        kind: "move",
        x: 100,
        y: 200,
        durationMs: 312.6,
      },
      { guestZoomFactor: 1, viewport: { width: 400, height: 600 } },
    ),
    { tabId: "tab-1", kind: "move", x: 100, y: 200, durationMs: 313 },
  );

  assert.equal(
    scaleAndClampPointerEvent(
      { tabId: "tab-1", kind: "move", x: Number.NaN, y: 10 },
      { guestZoomFactor: 1, viewport: { width: 400, height: 600 } },
    ),
    null,
  );
  assert.equal(
    scaleAndClampPointerEvent(
      { tabId: "tab-1", kind: "move", x: 10, y: 10 },
      { guestZoomFactor: 1, viewport: { width: 0, height: 600 } },
    ),
    null,
  );
});

test("handbackErrorText says why a tab cannot go back to the Agent", () => {
  const strings = messages["zh-CN"].overlay;
  assert.match(handbackErrorText("page_not_responding", strings) ?? "", /刷新/);
  assert.equal(handbackErrorText("not_human_controlled", strings), null);
});

test("sanitizeOverlayConfig normalizes known provider aliases and strips unknown agentKey", () => {
  assert.equal(sanitizeOverlayConfig({ agentKey: "claude" }).agentKey, "claude-code");
  assert.equal(sanitizeOverlayConfig({ agentKey: "CLAUDE_CODE" }).agentKey, "claude-code");
  assert.equal(sanitizeOverlayConfig({ agentKey: "agy" }).agentKey, "antigravity");
  assert.equal(sanitizeOverlayConfig({ agentKey: "codex" }).agentKey, "codex");
  assert.equal(sanitizeOverlayConfig({ agentKey: "grok" }).agentKey, "grok");
  assert.equal(sanitizeOverlayConfig({ agentKey: "unknown-agent" }).agentKey, "");
  assert.equal(sanitizeOverlayConfig({ agentKey: 123 }).agentKey, undefined);
  assert.equal(sanitizeOverlayConfig({}).agentKey, undefined);
});

test("defaultPillCutoutShapes derives inset pill bar and drops degenerate sizes", () => {
  assert.deepEqual(defaultPillCutoutShapes({ width: 394, height: 58 }), [
    { x: 10, y: 10, width: 374, height: 38, radius: 12 },
  ]);
  // Taller view (e.g. error banner above pill) anchors the default pill bar to the bottom inset.
  assert.deepEqual(defaultPillCutoutShapes({ width: 394, height: 96 }), [
    { x: 10, y: 48, width: 374, height: 38, radius: 12 },
  ]);
  assert.deepEqual(defaultPillCutoutShapes({ width: 20, height: 58 }), []);
});

test("computeGlowCutoutRects maps pill shapes into glow viewport coordinates and clamps", () => {
  const contentBounds = { x: 100, y: 80, width: 1060, height: 672 };
  const glowBounds = { x: 340, y: 128, width: 820, height: 624 };
  const pillBounds = { x: 447, y: 614, width: 407, height: 58 };

  // Falls back to defaultPillCutoutShapes when measured shapes are absent.
  assert.deepEqual(
    computeGlowCutoutRects({ contentBounds, glowBounds, pillBounds }),
    [{ x: 217, y: 576, width: 387, height: 38, radius: 12 }],
  );

  // Uses measured shapes (e.g. error banner + pill) and rounds to 0.5px increments.
  assert.deepEqual(
    computeGlowCutoutRects({
      contentBounds,
      glowBounds,
      pillBounds: { x: 447, y: 576, width: 407, height: 96 },
      shapes: [
        { x: 40.2, y: 10.3, width: 326.6, height: 30.2, radius: 10 },
        { x: 10, y: 48, width: 387, height: 38, radius: 12 },
      ],
    }),
    [
      { x: 247, y: 538.5, width: 326.5, height: 30, radius: 10 },
      { x: 217, y: 576, width: 387, height: 38, radius: 12 },
    ],
  );

  // Clamps shapes extending past glow bounds and drops shapes completely outside or tiny.
  assert.deepEqual(
    computeGlowCutoutRects({
      contentBounds,
      glowBounds,
      pillBounds: { x: 220, y: 614, width: 400, height: 58 },
      shapes: [
        { x: 10, y: 10, width: 380, height: 38, radius: 30 },
        { x: 0, y: 0, width: 1, height: 38, radius: 12 },
      ],
    }),
    [{ x: 0, y: 576, width: 370, height: 38, radius: 19 }],
  );

  assert.deepEqual(
    computeGlowCutoutRects({
      contentBounds,
      glowBounds: { x: 0, y: 0, width: 1, height: 600 },
      pillBounds,
    }),
    [],
  );
});
