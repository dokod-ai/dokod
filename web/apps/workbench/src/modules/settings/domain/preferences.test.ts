import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  CURRENT_NAVIGATION_VERSION,
  defaultNavigationPreferences,
  defaultPreferences,
  isHomeOutputsTabVisible,
  mergeVisibleSidebarOrder,
  parsePreferences,
  placeNavigationSurface,
} from "./preferences.ts";

describe("appearance preferences", () => {
});

describe("call voice", () => {
});

describe("transcriptSize default preferences", () => {

});

describe("assistantMessageStyle default preferences", () => {

});

describe("sidebar order with hidden workspaces", () => {
  it("preserves hidden workspaces at its original non-default slot when dragging visible sidebar items (M3)", () => {
    // Non-default custom order with workspaces placed early (index 2, ahead of channels/automations).
    const initialSidebar = [
      "home",
      "computers",
      "workspaces",
      "channels",
      "automations",
      "assets",
      "connectors",
    ] as const;

    // User drags automations ahead of channels while workspaces is hidden.
    const nextVisible = [
      "home",
      "computers",
      "automations",
      "channels",
      "assets",
      "connectors",
    ] as const;

    const merged = mergeVisibleSidebarOrder(initialSidebar, nextVisible);
    assert.deepEqual(merged, [
      "home",
      "computers",
      "workspaces",
      "automations",
      "channels",
      "assets",
      "connectors",
    ]);

    // Round-trip through parsePreferences (simulating localStorage persistence).
    const persisted = parsePreferences({
      navigationCustomized: true,
      navigationVersion: CURRENT_NAVIGATION_VERSION,
      navigation: { sidebar: merged, accountMenu: [] },
    });
    assert.deepEqual(persisted.navigation.sidebar, [
      "home",
      "computers",
      "workspaces",
      "automations",
      "channels",
      "connectors",
    ]);
    assert.deepEqual(persisted.navigation.accountMenu, ["assets", "usage"]);
  });
});

describe("feature bar", () => {

  it("moves a tool entry to the account menu and back to its place, and survives a reload", () => {
    const hidden = (["automations", "channels"] as const).reduce(
      (navigation, surface) => placeNavigationSurface(navigation, surface, "accountMenu"),
      defaultNavigationPreferences,
    );
    assert.deepEqual(hidden.sidebar, ["home", "computers", "connectors", "workspaces"]);
    assert.deepEqual(hidden.accountMenu, ["assets", "usage", "channels", "automations"]);
    assert.deepEqual(
      parsePreferences({
        navigation: hidden,
        navigationCustomized: true,
        navigationVersion: CURRENT_NAVIGATION_VERSION,
      }).navigation,
      hidden,
    );
    const restored = (["automations", "channels"] as const).reduce(
      (navigation, surface) => placeNavigationSurface(navigation, surface, "sidebar"),
      hidden,
    );
    assert.deepEqual(restored, defaultNavigationPreferences);
  });
});

describe("home outputs tab visibility", () => {
  it("hides the Outputs tab whenever Matters is enabled without erasing showHomeOutputsTab", () => {
    assert.equal(isHomeOutputsTabVisible({ mattersEnabled: false, showHomeOutputsTab: false }), false);
    assert.equal(isHomeOutputsTabVisible({ mattersEnabled: false, showHomeOutputsTab: true }), true);
    assert.equal(isHomeOutputsTabVisible({ mattersEnabled: true, showHomeOutputsTab: false }), false);
    assert.equal(isHomeOutputsTabVisible({ mattersEnabled: true, showHomeOutputsTab: true }), false);

    const parsed = parsePreferences({ mattersEnabled: true, showHomeOutputsTab: true });
    assert.equal(parsed.mattersEnabled, true);
    assert.equal(parsed.showHomeOutputsTab, true);
    assert.equal(isHomeOutputsTabVisible(parsed), false);
  });
});

describe("shortcut overrides", () => {
  it("restores only valid custom bindings, including displaced actions", () => {
    const prefs = parsePreferences({ shortcuts: {
      openSearch: "Mod+Shift+F", openSettings: null, sendMessage: "J", toggleRail: null,
      quoteLatestReply: "Alt+T", nextResult: "Mod+Shift+F", moveTabLeft: "F3",
      toggleRailAlt: "Mod+U", zoomInAlt: "F3", saveAutomation: "Mod+Shift+S", zoomOut: null,
      openShortcuts: "Shift", archiveItem: "Escape", focusPageSearch: "/",
    } });
    assert.deepEqual(prefs.shortcuts, { openSearch: "Mod+Shift+F", saveAutomation: "Mod+Shift+S", zoomInAlt: "F3", zoomOut: null });
    assert.deepEqual(parsePreferences({}).shortcuts, {});
  });
});
