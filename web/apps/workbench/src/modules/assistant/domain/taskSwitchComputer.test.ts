import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { AssistantSnapshot } from "../contract";
import {
  canAssistantSwitchComputer,
  canTaskSwitchComputer,
  resolveSwitchComputerRouterId,
  resolveSwitchComputerTarget,
  type SwitchComputerAssistantState,
} from "./taskSwitchComputer.ts";

function makeAssistantState(
  overrides?: Partial<SwitchComputerAssistantState>,
): SwitchComputerAssistantState {
  return {
    phase: "ready",
    homeReady: true,
    selectedRouterConversationId: "rc-main",
    agent: {
      mainRouterConversationId: "rc-main",
      routers: [
        { routerConversationId: "rc-main", status: "active" },
        { routerConversationId: "rc-side", status: "active" },
      ],
    } as AssistantSnapshot["agent"],
    ...overrides,
  };
}

describe("canTaskSwitchComputer", () => {
});

describe("resolveSwitchComputerRouterId", () => {

});

describe("resolveSwitchComputerTarget", () => {
  it("selects a loaded active owning Router directly without needing openRouterThread", () => {
    assert.deepEqual(
      resolveSwitchComputerTarget(makeAssistantState({ selectedRouterConversationId: "rc-main" }), "rc-side"),
      { routerConversationId: "rc-side", needsOpen: false },
    );
  });

  it("marks an unloaded owning Router as needing openRouterThread", () => {
    assert.deepEqual(
      resolveSwitchComputerTarget(makeAssistantState({ selectedRouterConversationId: "rc-main" }), "rc-page-2"),
      { routerConversationId: "rc-page-2", needsOpen: true },
    );
  });

  it("falls back to an active Router when the owning Router is absent or known archived", () => {
    assert.deepEqual(
      resolveSwitchComputerTarget(
        makeAssistantState({
          selectedRouterConversationId: "rc-main",
          agent: {
            mainRouterConversationId: "rc-main",
            routers: [
              { routerConversationId: "rc-main", status: "active" },
              { routerConversationId: "rc-archived", status: "archived" },
            ],
          } as AssistantSnapshot["agent"],
        }),
        "rc-archived",
      ),
      { routerConversationId: "rc-main", needsOpen: false },
    );
    assert.deepEqual(
      resolveSwitchComputerTarget(makeAssistantState({ selectedRouterConversationId: "rc-main" })),
      { routerConversationId: "rc-main", needsOpen: false },
    );
  });

  it("marks targets as needing openRouterThread whenever Home has not booted yet (homeReady=false)", () => {
    assert.deepEqual(
      resolveSwitchComputerTarget(
        makeAssistantState({ homeReady: false, selectedRouterConversationId: "" }),
        "rc-side",
      ),
      { routerConversationId: "rc-side", needsOpen: true },
    );
    assert.deepEqual(
      resolveSwitchComputerTarget(
        makeAssistantState({ homeReady: false, selectedRouterConversationId: "" }),
      ),
      { routerConversationId: "rc-main", needsOpen: true },
    );
    assert.deepEqual(
      resolveSwitchComputerTarget(
        makeAssistantState({
          phase: "loading",
          homeReady: false,
          selectedRouterConversationId: "",
          agent: null,
        }),
        "rc-side",
      ),
      { routerConversationId: "rc-side", needsOpen: true },
    );
  });

  it("returns null when Assistant is unavailable", () => {
    assert.equal(resolveSwitchComputerTarget(makeAssistantState({ phase: "signed_out" }), "rc-side"), null);
    assert.equal(resolveSwitchComputerTarget(makeAssistantState({ agent: null }), "rc-side"), null);
  });
});

describe("canAssistantSwitchComputer", () => {
});
