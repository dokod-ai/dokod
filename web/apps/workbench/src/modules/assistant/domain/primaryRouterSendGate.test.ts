import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { describe, it } from "node:test";
import type { PrimaryRouterManagedAgentSnapshot } from "./primaryRouterSendGate";

const I18N_STUB_URL = "data:text/javascript,export function t(key){return key;}";
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith("/i18n") || specifier === "../../../i18n") {
      return { url: I18N_STUB_URL, shortCircuit: true };
    }
    if ((specifier.startsWith("./") || specifier.startsWith("../")) && !/\.[a-z0-9]+$/i.test(specifier) && context.parentURL?.startsWith("file:")) {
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

const {
  appendPrimaryRouterGuidanceTurn,
  doesUnavailableTargetNeedLogin,
  evaluatePrimaryRouterSendBlock,
  hasAnyUsableInstalledAgent,
  isRouterProfileBackupAvailable,
  isUnconfiguredFirstSession,
  resolveConfirmedRouterProfile,
  resolveEffectivePrimaryTarget,
} = await import("./primaryRouterSendGate.ts");
const { retainedProfileUnavailable, retainedTargetUnavailable } = await import("./setup.ts");

function makeAgent(
  overrides: Partial<PrimaryRouterManagedAgentSnapshot> = {},
): PrimaryRouterManagedAgentSnapshot {
  return {
    management: {
      state: "installed",
      account: "signed_in",
      ...overrides.management,
    },
    availability: {
      status: "available",
      ...overrides.availability,
    },
    sourceSummary: overrides.sourceSummary ?? [
      { modelSourceId: "official", kind: "official_subscription" },
    ],
  };
}

describe("evaluatePrimaryRouterSendBlock", () => {
  const computers = [{ computerId: "pc-1", status: "running" }];

  it("never blocks before directory is ready or before an Agent is installed", () => {
    const agentsByComputer = {
      "pc-1": {
        antigravity: makeAgent({
          management: { state: "installed", account: "signed_out" },
          availability: { status: "unavailable" },
          sourceSummary: [{ modelSourceId: "official", kind: "official_subscription" }],
        }),
      },
    };
    assert.equal(
      evaluatePrimaryRouterSendBlock({
        directoryReady: false,
        installation: "installed",
        computers,
        agentsByComputer,
        agentState: null,
        target: null,
      }),
      null,
    );
    assert.equal(
      evaluatePrimaryRouterSendBlock({
        directoryReady: true,
        installation: "empty",
        computers,
        agentsByComputer,
        agentState: null,
        target: null,
      }),
      null,
    );
  });

  it("blocks with needs_auth when the installed Agent only has a signed-out official account", () => {
    const agentsByComputer = {
      "pc-1": {
        antigravity: makeAgent({
          management: { state: "installed", account: "signed_out" },
          availability: { status: "available" },
          sourceSummary: [{ modelSourceId: "official", kind: "official_subscription" }],
        }),
      },
    };
    assert.equal(hasAnyUsableInstalledAgent(computers, agentsByComputer), false);
    const block = evaluatePrimaryRouterSendBlock({
      directoryReady: true,
      installation: "installed",
      computers,
      agentsByComputer,
      agentState: {
        mainRouterConversationId: "rc-1",
        setupState: "ready",
        setupAvailable: true,
        routers: [],
        routerProfile: null,
        routerProfileState: "uninitialized",
      },
      target: {
        computerId: "pc-1",
        agentKey: "antigravity",
        modelSourceId: "official",
        model: "gemini-3",
      },
    });
    assert.deepEqual(block, {
      reason: "needs_auth",
      focusTarget: { computerId: "pc-1", agentKey: "antigravity" },
      hasReadyAgent: false,
    });
  });

  it("blocks with unavailable when the primary points to a signed-out Agent while another Agent is ready", () => {
    const agentsByComputer = {
      "pc-1": {
        antigravity: makeAgent({
          management: { state: "installed", account: "signed_out" },
          availability: { status: "available" },
          sourceSummary: [{ modelSourceId: "official", kind: "official_subscription" }],
        }),
        codex: makeAgent({
          management: { state: "installed", account: "signed_in" },
          availability: { status: "available" },
          sourceSummary: [{ modelSourceId: "official-codex", kind: "official_subscription" }],
        }),
      },
    };
    const block = evaluatePrimaryRouterSendBlock({
      directoryReady: true,
      installation: "installed",
      computers,
      agentsByComputer,
      agentState: {
        mainRouterConversationId: "rc-1",
        setupState: "ready",
        setupAvailable: true,
        routers: [],
        routerProfile: null,
        routerProfileState: "uninitialized",
      },
      target: {
        computerId: "pc-1",
        agentKey: "antigravity",
        modelSourceId: "official",
        model: "gemini-3",
      },
    });
    assert.deepEqual(block, {
      reason: "unavailable",
      focusTarget: { computerId: "pc-1", agentKey: "antigravity" },
      hasReadyAgent: true,
    });
  });

  it("blocks with unconfigured when no primary target is set yet even though an Agent is ready", () => {
    const agentsByComputer = {
      "pc-1": {
        codex: makeAgent(),
      },
    };
    const block = evaluatePrimaryRouterSendBlock({
      directoryReady: true,
      installation: "installed",
      computers,
      agentsByComputer,
      agentState: {
        mainRouterConversationId: "",
        setupState: retainedTargetUnavailable,
        setupAvailable: true,
        routers: [],
        routerProfile: null,
        routerProfileState: "uninitialized",
      },
      target: {
        computerId: "",
        agentKey: "",
        modelSourceId: "",
        model: "",
      },
      isInitialDraft: true,
    });
    assert.deepEqual(block, {
      reason: "unconfigured",
      focusTarget: { computerId: "pc-1", agentKey: "codex" },
      hasReadyAgent: true,
    });
  });

  it("blocks initial draft when retainedProfileUnavailable setup blocker is active", () => {
    const agentsByComputer = {
      "pc-1": {
        codex: makeAgent(),
      },
    };
    const block = evaluatePrimaryRouterSendBlock({
      directoryReady: true,
      installation: "installed",
      computers,
      agentsByComputer,
      agentState: {
        mainRouterConversationId: "",
        setupState: retainedProfileUnavailable,
        setupAvailable: true,
        routers: [],
        routerProfile: null,
        routerProfileState: "uninitialized",
      },
      target: {
        computerId: "pc-1",
        agentKey: "codex",
        modelSourceId: "official",
        model: "gpt-5",
      },
      isInitialDraft: true,
    });
    assert.equal(block?.reason, "unconfigured");
  });

  it("allows send when primary target uses an official subscription on a sleeping computer with unknown account", () => {
    // Its last wake was cut off; this send is what wakes it again.
    const sleepingComputers = [{ computerId: "pc-1", status: "paused", startupErrorCode: "START_INTERRUPTED" }];
    const agentsByComputer = {
      "pc-1": {
        codex: makeAgent({
          management: { state: "installed", account: "unknown" },
          availability: { status: "available" },
          sourceSummary: [{ modelSourceId: "official", kind: "official_subscription" }],
        }),
      },
    };
    assert.equal(
      evaluatePrimaryRouterSendBlock({
        directoryReady: true,
        installation: "installed",
        computers: sleepingComputers,
        agentsByComputer,
        agentState: {
          mainRouterConversationId: "rc-1",
          setupState: "ready",
          setupAvailable: true,
          routers: [],
          routerProfile: null,
        routerProfileState: "uninitialized",
        },
        target: {
          computerId: "pc-1",
          agentKey: "codex",
          modelSourceId: "official",
          model: "gpt-5",
        },
      }),
      null,
    );
  });

  it("allows send when primary target is configured with a usable API source", () => {
    const agentsByComputer = {
      "pc-1": {
        "claude-code": makeAgent({
          management: { state: "installed", account: "signed_out" },
          availability: { status: "available" },
          sourceSummary: [{ modelSourceId: "api-1", kind: "api" }],
        }),
      },
    };
    assert.equal(
      evaluatePrimaryRouterSendBlock({
        directoryReady: true,
        installation: "installed",
        computers,
        agentsByComputer,
        agentState: {
          mainRouterConversationId: "rc-1",
          setupState: "ready",
          setupAvailable: true,
          routers: [],
          routerProfile: null,
        routerProfileState: "uninitialized",
        },
        target: {
          computerId: "pc-1",
          agentKey: "claude-code",
          modelSourceId: "api-1",
          model: "claude-opus-4-6",
        },
      }),
      null,
    );
  });

  it("keeps at most 3 guidance turns per scope and resets on scope change", () => {
    let state = appendPrimaryRouterGuidanceTurn(null, {
      scopeKey: "router:rc-1:th-1",
      userText: "msg 1",
      reason: "needs_auth",
      now: 1,
    });
    state = appendPrimaryRouterGuidanceTurn(state, {
      scopeKey: "router:rc-1:th-1",
      userText: "msg 2",
      reason: "needs_auth",
      now: 2,
    });
    state = appendPrimaryRouterGuidanceTurn(state, {
      scopeKey: "router:rc-1:th-1",
      userText: "msg 3",
      reason: "needs_auth",
      now: 3,
    });
    state = appendPrimaryRouterGuidanceTurn(state, {
      scopeKey: "router:rc-1:th-1",
      userText: "msg 4",
      reason: "unavailable",
      now: 4,
    });
    assert.deepEqual(
      state.turns.map((t) => t.userText),
      ["msg 2", "msg 3", "msg 4"],
    );
    const nextScope = appendPrimaryRouterGuidanceTurn(state, {
      scopeKey: "router:rc-2:th-2",
      userText: "hello",
      reason: "unconfigured",
      now: 5,
    });
    assert.deepEqual(
      nextScope.turns.map((t) => t.userText),
      ["hello"],
    );
  });

  it("only shows unavailable login CTA when the unavailable target itself needs login", () => {
    const multiComputers = [
      { computerId: "pc-deleted", status: "deleted" },
      { computerId: "pc-running", status: "running" },
    ];
    const agentsByComputer = {
      "pc-deleted": { codex: makeAgent() },
      "pc-running": {
        antigravity: makeAgent({
          management: { state: "installed", account: "signed_out" },
          sourceSummary: [{ modelSourceId: "official", kind: "official_subscription" }],
        }),
        codex: makeAgent({
          sourceSummary: [{ modelSourceId: "official-codex", kind: "official_subscription" }],
        }),
      },
    };
    assert.equal(doesUnavailableTargetNeedLogin({ focusTarget: { computerId: "pc-running", agentKey: "antigravity" }, computers: multiComputers, agentsByComputer }), true);
    assert.equal(doesUnavailableTargetNeedLogin({ focusTarget: { computerId: "pc-running", agentKey: "codex" }, computers: multiComputers, agentsByComputer }), false);
    assert.equal(doesUnavailableTargetNeedLogin({ focusTarget: { computerId: "pc-deleted", agentKey: "codex" }, computers: multiComputers, agentsByComputer }), false);
  });

  it("never blocks before agentState loads, falls back past empty draftSelection, and respects a healthy backup", () => {
    const agentsByComputer = {
      "pc-1": {
        codex: makeAgent({
          management: { state: "installed", account: "signed_out" },
          sourceSummary: [{ modelSourceId: "official-codex", kind: "official_subscription" }],
        }),
        antigravity: makeAgent({
          sourceSummary: [{ modelSourceId: "official-ag", kind: "official_subscription" }],
        }),
      },
    };
    const emptyDraft = { computerId: "", agentKey: "", modelSourceId: "", model: "" };
    const retained = { computerId: "pc-1", agentKey: "antigravity", modelSourceId: "official-ag", model: "gemini-4" };

    assert.equal(
      evaluatePrimaryRouterSendBlock({
        directoryReady: true,
        installation: "installed",
        computers,
        agentsByComputer,
        agentState: null,
        target: emptyDraft,
        isInitialDraft: true,
        hasSavedRouterProfile: true,
      }),
      null,
    );

    assert.deepEqual(resolveEffectivePrimaryTarget(emptyDraft, retained, "configured"), retained);
    assert.equal(
      evaluatePrimaryRouterSendBlock({
        directoryReady: true,
        installation: "installed",
        computers,
        agentsByComputer,
        agentState: {
          mainRouterConversationId: "",
          setupState: "ready",
          setupAvailable: true,
          routers: [],
          routerProfile: retained,
          routerProfileState: "configured",
        },
        target: emptyDraft,
        isInitialDraft: true,
        hasSavedRouterProfile: true,
      }),
      null,
    );

    const elsewhere = {
      computerId: "pc-1",
      modelSourceId: "official-codex",
      backup: { computerId: "pc-2", agentKey: "antigravity", modelSourceId: "official-ag", model: "gemini-4" },
    };
    const withSecondComputer = {
      profile: elsewhere,
      targetComputerId: "pc-1",
      directoryReady: true,
      computers: [...computers, { computerId: "pc-2", status: "running" }],
    };
    assert.equal(
      isRouterProfileBackupAvailable({ ...withSecondComputer, agentsByComputer }),
      false,
      "the same Agent on the primary's computer does not stand in for the backup",
    );
    assert.equal(
      isRouterProfileBackupAvailable({
        ...withSecondComputer,
        agentsByComputer: {
          "pc-1": { codex: agentsByComputer["pc-1"].codex },
          "pc-2": { antigravity: agentsByComputer["pc-1"].antigravity },
        },
      }),
      true,
    );

    const profile = {
      computerId: "pc-1",
      modelSourceId: "official-codex",
      backup: { agentKey: "antigravity", modelSourceId: "official-ag", model: "gemini-4" },
    };
    assert.equal(isRouterProfileBackupAvailable({ profile, targetComputerId: "pc-1", directoryReady: true, computers, agentsByComputer }), true);
    assert.equal(isRouterProfileBackupAvailable({ profile, targetComputerId: "pc-2", directoryReady: true, computers, agentsByComputer }), false);
    assert.equal(
      isRouterProfileBackupAvailable({
        profile: { ...profile, backup: { ...profile.backup, modelSourceId: "official-codex" } },
        targetComputerId: "pc-1",
        directoryReady: true,
        computers,
        agentsByComputer,
      }),
      false,
    );
  });

  it("defers primary selection to first session creation when no session or saved profile exists", () => {
    const unconfiguredAssistant = {
      mainRouterConversationId: "",
      setupState: "ready",
      setupAvailable: true,
      routers: [],
      retainedProfile: null,
    };
    const signedInAgents = {
      pc: {
        codex: makeAgent({
          management: { state: "installed", account: "signed_in" },
          sourceSummary: [{ modelSourceId: "official-codex", kind: "official_subscription" }],
        }),
        antigravity: makeAgent({
          management: { state: "installed", account: "signed_in" },
          sourceSummary: [{ modelSourceId: "official-ag", kind: "official_subscription" }],
        }),
      },
    };

    assert.equal(
      isUnconfiguredFirstSession({
        isInitialDraft: true,
        agentState: unconfiguredAssistant,
        hasSavedRouterProfile: false,
      }),
      true,
    );
    assert.equal(
      isUnconfiguredFirstSession({
        isInitialDraft: true,
        agentState: unconfiguredAssistant,
        hasSavedRouterProfile: true,
      }),
      false,
    );
    assert.equal(
      isUnconfiguredFirstSession({
        isInitialDraft: true,
        agentState: { ...unconfiguredAssistant, setupState: retainedTargetUnavailable },
        hasSavedRouterProfile: false,
      }),
      false,
    );

    const allowed = evaluatePrimaryRouterSendBlock({
      directoryReady: true,
      installation: "installed",
      computers: [{ computerId: "pc", status: "running" }],
      agentsByComputer: signedInAgents,
      agentState: unconfiguredAssistant,
      target: { computerId: "", agentKey: "", modelSourceId: "", model: "" },
      isInitialDraft: true,
      hasSavedRouterProfile: false,
    });
    assert.equal(allowed, null);

    const needsAuth = evaluatePrimaryRouterSendBlock({
      directoryReady: true,
      installation: "installed",
      computers: [{ computerId: "pc", status: "running" }],
      agentsByComputer: {
        pc: {
          codex: makeAgent({
            management: { state: "installed", account: "signed_out" },
            sourceSummary: [{ modelSourceId: "official-codex", kind: "official_subscription" }],
          }),
        },
      },
      agentState: unconfiguredAssistant,
      target: { computerId: "", agentKey: "", modelSourceId: "", model: "" },
      isInitialDraft: true,
      hasSavedRouterProfile: false,
    });
    assert.equal(needsAuth?.reason, "needs_auth");
  });

  it("prefers savedRouterProfile over a stale pinned target so lazy next-Turn alignment can proceed", () => {
    const stalePinned = { computerId: "pc-old", agentKey: "codex", modelSourceId: "dead-src", model: "gpt-old" };
    const savedProfile = { computerId: "pc-1", agentKey: "codex", modelSourceId: "official-codex", model: "gpt-6.2-sol" };
    assert.deepEqual(resolveEffectivePrimaryTarget(stalePinned, savedProfile, "configured"), savedProfile);
    // Legacy inherited profile must NOT override an active side conversation's own binding.
    assert.deepEqual(resolveEffectivePrimaryTarget(stalePinned, savedProfile, "inherited"), stalePinned);
    const block = evaluatePrimaryRouterSendBlock({
      directoryReady: true,
      installation: "installed",
      computers: [
        { computerId: "pc-old", status: "deleted" },
        { computerId: "pc-1", status: "running" },
      ],
      agentsByComputer: {
        "pc-1": {
          codex: makeAgent({
            management: { state: "installed", account: "signed_in" },
            sourceSummary: [{ modelSourceId: "official-codex", kind: "official_subscription" }],
          }),
        },
      },
      agentState: {
        mainRouterConversationId: "rc-1",
        setupState: "ready",
        setupAvailable: true,
        routers: [{ routerConversationId: "rc-1", ...stalePinned } as never],
        routerProfile: null,
        routerProfileState: "uninitialized",
      },
      target: stalePinned,
      hasSavedRouterProfile: true,
      savedRouterProfile: savedProfile,
    });
    assert.equal(block, null);
  });

  it("blocks active routers as unconfigured when RouterProfile was cleared even if the same Agent was reinstalled", () => {
    const previousTarget = {
      computerId: "pc-1",
      agentKey: "codex",
      modelSourceId: "official-codex",
      model: "gpt-6.2-sol",
    };
    const signedInAgents = {
      "pc-1": {
        codex: makeAgent({
          management: { state: "installed", account: "signed_in" },
          sourceSummary: [{ modelSourceId: "official-codex", kind: "official_subscription" }],
        }),
      },
    };
    const clearedAgentState = {
      mainRouterConversationId: "rc-1",
      setupState: "ready",
      setupAvailable: true,
      routers: [{ routerConversationId: "rc-1", setupState: "setup_required", ...previousTarget } as never],
      retainedProfile: null,
    };

    const blockedByProfileReady = evaluatePrimaryRouterSendBlock({
      directoryReady: true,
      installation: "installed",
      computers: [{ computerId: "pc-1", status: "running" }],
      agentsByComputer: signedInAgents,
      agentState: {
        ...clearedAgentState,
        routers: [{ routerConversationId: "rc-1", setupState: "ready", ...previousTarget } as never],
      },
      target: previousTarget,
      hasSavedRouterProfile: false,
      savedRouterProfile: null,
      routerProfileReady: true,
    });
    assert.equal(blockedByProfileReady?.reason, "unconfigured");
    assert.equal(blockedByProfileReady?.hasReadyAgent, true);

    const blockedByMainSetupRequired = evaluatePrimaryRouterSendBlock({
      directoryReady: true,
      installation: "installed",
      computers: [{ computerId: "pc-1", status: "running" }],
      agentsByComputer: signedInAgents,
      agentState: clearedAgentState,
      target: previousTarget,
      hasSavedRouterProfile: false,
      savedRouterProfile: null,
      routerProfileReady: false,
    });
    assert.equal(blockedByMainSetupRequired?.reason, "unconfigured");

    const needsAuthFirst = evaluatePrimaryRouterSendBlock({
      directoryReady: true,
      installation: "installed",
      computers: [{ computerId: "pc-1", status: "running" }],
      agentsByComputer: {
        "pc-1": {
          codex: makeAgent({
            management: { state: "installed", account: "signed_out" },
            sourceSummary: [{ modelSourceId: "official-codex", kind: "official_subscription" }],
          }),
        },
      },
      agentState: clearedAgentState,
      target: previousTarget,
      hasSavedRouterProfile: false,
      savedRouterProfile: null,
      routerProfileReady: true,
    });
    assert.equal(needsAuthFirst?.reason, "needs_auth");

    const unblockedAfterSave = evaluatePrimaryRouterSendBlock({
      directoryReady: true,
      installation: "installed",
      computers: [{ computerId: "pc-1", status: "running" }],
      agentsByComputer: signedInAgents,
      agentState: clearedAgentState,
      target: previousTarget,
      hasSavedRouterProfile: true,
      savedRouterProfile: previousTarget,
      routerProfileReady: true,
    });
    assert.equal(unblockedAfterSave, null);

    const blockedClearedInitialDraft = evaluatePrimaryRouterSendBlock({
      directoryReady: true,
      installation: "installed",
      computers: [{ computerId: "pc-1", status: "running" }],
      agentsByComputer: signedInAgents,
      agentState: {
        mainRouterConversationId: "",
        setupState: "setup_required",
        setupAvailable: true,
        routers: [],
        routerProfile: null,
        routerProfileState: "cleared",
      },
      target: { computerId: "", agentKey: "", modelSourceId: "", model: "" },
      isInitialDraft: true,
      hasSavedRouterProfile: false,
      routerProfileReady: true,
      routerProfileState: "cleared",
    });
    assert.equal(blockedClearedInitialDraft?.reason, "unconfigured");

    // Cleared profile must still block even if backupAvailable is erroneously passed true.
    const blockedClearedEvenWithBackup = evaluatePrimaryRouterSendBlock({
      directoryReady: true,
      installation: "installed",
      computers: [{ computerId: "pc-1", status: "running" }],
      agentsByComputer: signedInAgents,
      agentState: {
        ...clearedAgentState,
        routerProfileState: "cleared",
      },
      target: previousTarget,
      hasSavedRouterProfile: false,
      savedRouterProfile: null,
      routerProfileReady: true,
      routerProfileState: "cleared",
      backupAvailable: true,
    });
    assert.equal(blockedClearedEvenWithBackup?.reason, "unconfigured");
  });

  it("resolves confirmed Router profile consistently across ready, loading, and cleared states", () => {
    const saved = {
      computerId: "pc-new",
      agentKey: "codex",
      modelSourceId: "official-codex",
      model: "gpt-6.2-sol",
    };
    const home = {
      computerId: "pc-home",
      agentKey: "claude-code",
      modelSourceId: "official-claude",
      model: "claude-opus-4-6",
    };

    assert.deepEqual(
      resolveConfirmedRouterProfile(
        { phase: "loading", profile: null, profileState: null },
        { routerProfile: home, routerProfileState: "configured" },
      ),
      { profileReady: false, profileStatus: "configured", confirmedProfile: home },
    );

    assert.deepEqual(
      resolveConfirmedRouterProfile(
        { phase: "ready", profile: saved, profileState: "configured" },
        { routerProfile: home, routerProfileState: "configured" },
      ),
      { profileReady: true, profileStatus: "configured", confirmedProfile: saved },
    );

    assert.deepEqual(
      resolveConfirmedRouterProfile(
        { phase: "ready", profile: saved, profileState: "cleared" },
        { routerProfile: home, routerProfileState: "configured" },
      ),
      { profileReady: true, profileStatus: "cleared", confirmedProfile: null },
    );
  });

  it("never lets a partial draftSelection shadow a complete inherited account profile after main reset", () => {
    const inheritedProfile = {
      computerId: "pc-1",
      agentKey: "codex",
      modelSourceId: "official",
      model: "gpt-6.2-sol",
    };
    const partialDraftSelection = {
      computerId: "pc-1",
      agentKey: "",
      modelSourceId: "",
      model: "",
    };
    assert.deepEqual(
      resolveEffectivePrimaryTarget(partialDraftSelection, inheritedProfile, "inherited", {
        preferCompleteAccountProfile: true,
      }),
      inheritedProfile,
    );
    // Existing conversations keep their own target unless explicitly opted in for initial drafts.
    assert.deepEqual(
      resolveEffectivePrimaryTarget(partialDraftSelection, inheritedProfile, "inherited"),
      partialDraftSelection,
    );

    const block = evaluatePrimaryRouterSendBlock({
      directoryReady: true,
      installation: "installed",
      computers: [{ computerId: "pc-1", status: "running" }],
      agentsByComputer: { "pc-1": { codex: makeAgent() } },
      agentState: {
        mainRouterConversationId: "",
        setupState: "ready",
        setupAvailable: true,
        routers: [],
        routerProfile: inheritedProfile,
        routerProfileState: "inherited",
      },
      target: partialDraftSelection,
      isInitialDraft: true,
      hasSavedRouterProfile: true,
      savedRouterProfile: inheritedProfile,
      routerProfileReady: true,
      routerProfileState: "inherited",
    });
    assert.equal(block, null);
  });
});
