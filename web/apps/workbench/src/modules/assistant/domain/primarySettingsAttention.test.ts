import "../../../../scripts/resolveTestModules.mjs";
import assert from "node:assert/strict";
import { describe, it } from "node:test";

const { primarySettingsAttention } = await import("./primarySettingsAttention.ts");

const api = { modelSourceId: "key", kind: "api" };
const agent = {
  management: { state: "installed", account: "signed_out" },
  availability: { status: "available" },
  sourceSummary: [api],
} as const;
const home = {
  mainRouterConversationId: "",
  setupState: "ready",
  routerProfile: null as { computerId: string; agentKey: string; modelSourceId: string; model: string } | null,
  routerProfileState: "uninitialized" as "configured" | "inherited" | "uninitialized" | "cleared",
  routers: [],
};
const ready = {
  ready: true,
  assistant: home,
  computers: [{ computerId: "pc", status: "running" }],
  agentsByComputer: { pc: { codex: agent } },
};

describe("primarySettingsAttention", () => {
  it("does not badge settings before the first conversation when server auto-selection is ready", () => {
    assert.equal(primarySettingsAttention(ready), false);
  });

  const target = { computerId: "pc", agentKey: "codex", modelSourceId: "key", model: "gpt" };
  const main = { ...target, routerConversationId: "main", setupState: "ready" };
  const active = { ...home, mainRouterConversationId: "main", routerProfile: target, routerProfileState: "configured" as const, routers: [main] };
  const official = { modelSourceId: "official", kind: "official_subscription" };

  it("does not flag a saved primary before first send or when a side conversation is unchecked", () => {
    assert.equal(
      primarySettingsAttention({
        ...ready,
        assistant: { ...home, routerProfile: target, routerProfileState: "configured" },
      }),
      false,
    );
    assert.equal(primarySettingsAttention({ ...ready, assistant: {
      ...active, routers: [{ ...main, routerConversationId: "side", setupState: "unchecked" }, main],
    } }), false);
    // Stale main RouterSummary (old computer/agent) must not trigger false attention when account routerProfile is valid.
    assert.equal(primarySettingsAttention({ ...ready, assistant: {
      ...active,
      routers: [{ ...main, computerId: "gone", agentKey: "stale", modelSourceId: "dead" }],
    } }), false);
  });

  it("waits for home, directories and the actual main verdict", () => {
    assert.equal(primarySettingsAttention({ ...ready, ready: false }), false);
    assert.equal(primarySettingsAttention({ ...ready, assistant: null }), false);
    for (const assistant of [
      { ...active, routers: [] },
      { ...active, routers: [{ ...main, setupState: "unchecked", computerId: "gone" }] },
      { ...home, setupState: "unchecked" },
      { ...home, setupState: "" },
      { ...home, setupState: "retained_profile_unavailable" },
    ]) assert.equal(primarySettingsAttention({ ...ready, assistant }), false);
  });

  it("signals a lost computer, Agent or model source when a replacement exists", () => {
    for (const change of [
      { computerId: "gone" }, { agentKey: "gone" }, { modelSourceId: "gone" },
    ]) {
      assert.equal(primarySettingsAttention({ ...ready, assistant: {
        ...active, routerProfile: { ...target, ...change },
      } }), true);
    }
    assert.equal(primarySettingsAttention({ ...ready, assistant: {
      ...active, routers: [{ ...main, setupState: "setup_unusable" }],
    } }), true);
    assert.equal(primarySettingsAttention({ ...ready, assistant: {
      ...home, setupState: "retained_target_unavailable",
    } }), true);
  });

  it("requires an available computer, installed Agent and usable source on the same target", () => {
    assert.equal(primarySettingsAttention({ ...ready, computers: [] }), false);
    assert.equal(primarySettingsAttention({ ...ready, computers: [{ computerId: "pc", status: "failed" }] }), false);
    for (const candidate of [
      { ...agent, management: { ...agent.management, state: "installing" } },
      { ...agent, availability: { status: "unavailable" as const } },
      { ...agent, sourceSummary: [] },
      { ...agent, sourceSummary: [official] },
    ]) assert.equal(primarySettingsAttention({ ...ready, agentsByComputer: { pc: { codex: candidate } } }), false);
  });

  it("requires a confirmed official login and does not count login alone", () => {
    const signedIn = { ...agent, management: { state: "installed", account: "signed_in" as const } };
    for (const sourceSummary of [[], [official]]) {
      assert.equal(primarySettingsAttention({
        ...ready,
        assistant: { ...home, setupState: "retained_target_unavailable" },
        agentsByComputer: { pc: { codex: { ...signedIn, sourceSummary } } },
      }), sourceSummary.length > 0);
    }
  });

  it("waits for official account verification even with another valid source", () => {
    const check = (account: "unknown" | "signed_out" | "signed_in") => primarySettingsAttention({
      ...ready,
      assistant: { ...active, routerProfile: { ...target, modelSourceId: "official" } },
      agentsByComputer: { pc: { codex: {
        ...agent, management: { state: "installed", account }, sourceSummary: [official, api],
      } } },
    });
    assert.equal(check("unknown"), false);
    assert.equal(check("signed_out"), true);
    assert.equal(check("signed_in"), false);
  });

  it("waits for a catalog refresh and ignores sources with no selectable models", () => {
    const check = (catalog: { phase: "ready"; refreshing: boolean; models: { id: string }[]; error: string }) =>
      primarySettingsAttention({
        ...ready,
        assistant: { ...home, setupState: "retained_target_unavailable" },
        sourcesByComputer: { pc: { codex: {
          phase: "ready", sources: [api], modelCatalogs: { key: catalog },
        } } },
      });
    const catalog = { phase: "ready" as const, refreshing: false, models: [{ id: "gpt" }], error: "" };
    assert.equal(check({ ...catalog, refreshing: true }), false);
    assert.equal(check({ ...catalog, models: [] }), false);
    assert.equal(check(catalog), true);
  });

  it("does not mistake a pending check or the only refused source for a replacement", () => {
    const sources = {
      phase: "ready" as const, sources: [api],
      modelCatalogs: { key: { phase: "error" as const, error: "refused", errorCode: "MODEL_SOURCE_CREDENTIALS_REJECTED", models: [] } },
    };
    const check = (phase: "loading" | "ready", extra: typeof api[]) => primarySettingsAttention({
      ...ready, assistant: active,
      sourcesByComputer: { pc: { codex: { ...sources, phase, sources: [api, ...extra] } } },
    });
    const replacement = [{ ...api, modelSourceId: "another" }];
    assert.equal(check("ready", []), false);
    assert.equal(check("loading", replacement), false);
    assert.equal(check("ready", replacement), true);
  });

  it("keeps a working primary unflagged when its model list is unreadable or incomplete", () => {
    const replacement = { ...api, modelSourceId: "another" };
    const check = (catalog: { phase: "ready" | "error"; error: string; errorCode?: string; models: { id: string }[] }) =>
      primarySettingsAttention({
        ...ready, assistant: active,
        sourcesByComputer: { pc: { codex: {
          phase: "ready", sources: [api, replacement], modelCatalogs: { key: catalog },
        } } },
      });
    assert.equal(check({ phase: "error", error: "timeout", errorCode: "UNAVAILABLE", models: [] }), false);
    assert.equal(check({ phase: "ready", error: "", models: [{ id: "listed-model" }] }), false);
    assert.equal(check({ phase: "error", error: "refused", errorCode: "MODEL_SOURCE_CREDENTIALS_REJECTED", models: [] }), true);
  });
});
