import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { describe, it } from "node:test";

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
});

const {
  evaluateBackupCatalogLoadState,
  evaluateRouterSlotAvailability,
  isBackupSupersededByPrimaryDraft,
  reconcileBackupAgentDraft,
  reconcileBackupCatalogRequest,
  resolveRouterSlotHeaderStatus,
  routerBackupComputerId,
  routerUsesBackup,
} = await import("./routerSlotAvailability.ts");
const { retainedTargetUnavailable } = await import("./setup.ts");

const baseTarget = {
  computerId: "computer-1",
  agentKey: "claude-code",
  modelSourceId: "src-official",
  model: "claude-sonnet-4-5",
};

const baseComputer = {
  computerId: "computer-1",
  status: "running",
};

const baseAgent = {
  availability: { status: "available" as const },
  accountStatus: "signed_in" as const,
  sourceSummary: [
    { modelSourceId: "src-official", kind: "official_subscription" },
    { modelSourceId: "src-api", kind: "api" },
  ],
};

describe("evaluateRouterSlotAvailability", () => {
  it("returns unconfigured and hides header status when target is null or incomplete", () => {
    assert.equal(
      evaluateRouterSlotAvailability({
        target: null,
        directoryReady: true,
        computer: baseComputer,
        agent: baseAgent,
      }),
      "unconfigured",
    );
    assert.equal(
      evaluateRouterSlotAvailability({
        target: { ...baseTarget, model: "" },
        directoryReady: true,
        computer: baseComputer,
        agent: baseAgent,
      }),
      "unconfigured",
    );
    assert.equal(resolveRouterSlotHeaderStatus({ slot: "primary", availability: "unconfigured" }), null);
  });

  it("returns available and hides header status when computer, agent, and model source are ready", () => {
    const result = evaluateRouterSlotAvailability({
      target: baseTarget,
      directoryReady: true,
      computer: baseComputer,
      agent: baseAgent,
    });
    assert.equal(result, "available");
    assert.equal(resolveRouterSlotHeaderStatus({ slot: "primary", availability: result }), null);

    // Sleeping/paused Cloud Computer wakes on demand and remains available.
    assert.equal(
      evaluateRouterSlotAvailability({
        target: baseTarget,
        directoryReady: true,
        computer: { computerId: "computer-1", status: "paused" },
        agent: baseAgent,
      }),
      "available",
    );
  });

  it("shows a quota pause in amber even when the configured target is available", () => {
    const result = evaluateRouterSlotAvailability({
      target: baseTarget,
      directoryReady: true,
      computer: baseComputer,
      agent: baseAgent,
      usageLimited: true,
    });
    assert.equal(result, "usage_limited");
    assert.equal(resolveRouterSlotHeaderStatus({ slot: "primary", availability: result })?.tone, "amber");
  });

  it("returns unavailable when primary setupState reports retained_target_unavailable", () => {
    const result = evaluateRouterSlotAvailability({
      target: baseTarget,
      directoryReady: true,
      computer: baseComputer,
      agent: baseAgent,
      setupState: retainedTargetUnavailable,
    });
    assert.equal(result, "unavailable");
    assert.equal(resolveRouterSlotHeaderStatus({ slot: "primary", availability: result })?.tone, "amber");
  });

  it("stays available after a start that was cut off or timed out, because the next send starts it again", () => {
    for (const startupErrorCode of ["START_INTERRUPTED", "START_TIMEOUT", "START_CONFLICT", "START_UNAVAILABLE"]) {
      for (const status of ["paused", "starting"]) {
        assert.equal(
          evaluateRouterSlotAvailability({
            target: baseTarget,
            directoryReady: true,
            computer: { computerId: "computer-1", status, startupErrorCode },
            agent: baseAgent,
          }),
          "available",
          `${status} ${startupErrorCode}`,
        );
      }
    }
  });

  it("returns unavailable when computer is missing, deleted, or cannot start again", () => {
    assert.equal(
      evaluateRouterSlotAvailability({
        target: baseTarget,
        directoryReady: true,
        computer: null,
        agent: baseAgent,
      }),
      "unavailable",
    );
    assert.equal(
      evaluateRouterSlotAvailability({
        target: baseTarget,
        directoryReady: true,
        computer: { computerId: "computer-1", status: "deleted" },
        agent: baseAgent,
      }),
      "unavailable",
    );
    for (const computer of [
      { computerId: "computer-1", status: "stopped", startupErrorCode: "START_REGION_NO_CAPACITY" },
      { computerId: "computer-1", status: "lost", startupErrorCode: "START_COMPUTER_LOST" },
      { computerId: "computer-1", status: "paused", startupErrorCode: "START_UNSUPPORTED" },
      { computerId: "computer-1", status: "failed", startupErrorCode: "START_UNAVAILABLE" },
    ]) {
      assert.equal(
        evaluateRouterSlotAvailability({ target: baseTarget, directoryReady: true, computer, agent: baseAgent }),
        "unavailable",
        computer.startupErrorCode,
      );
    }
  });

  it("returns unavailable when agent is missing or marked unavailable", () => {
    assert.equal(
      evaluateRouterSlotAvailability({
        target: baseTarget,
        directoryReady: true,
        computer: baseComputer,
        agent: null,
      }),
      "unavailable",
    );
    assert.equal(
      evaluateRouterSlotAvailability({
        target: baseTarget,
        directoryReady: true,
        computer: baseComputer,
        agent: { ...baseAgent, availability: { status: "unavailable" } },
      }),
      "unavailable",
    );
  });

  it("returns unavailable when official subscription source is signed out", () => {
    assert.equal(
      evaluateRouterSlotAvailability({
        target: baseTarget,
        directoryReady: true,
        computer: baseComputer,
        agent: { ...baseAgent, accountStatus: "signed_out" },
      }),
      "unavailable",
    );

    // Non-official API source stays available even if official account is signed out.
    assert.equal(
      evaluateRouterSlotAvailability({
        target: { ...baseTarget, modelSourceId: "src-api" },
        directoryReady: true,
        computer: baseComputer,
        agent: { ...baseAgent, accountStatus: "signed_out" },
      }),
      "available",
    );
  });

  it("blocks a missing official model only after its catalog has loaded and recovers when it returns", () => {
    const catalog = { phase: "ready" as const, error: "", models: [] as { id: string }[] };
    const check = () => evaluateRouterSlotAvailability({
      target: baseTarget,
      directoryReady: true,
      computer: baseComputer,
      agent: {
        ...baseAgent,
        sources: {
          phase: "ready",
          sources: baseAgent.sourceSummary,
          modelCatalogs: { "src-official": catalog },
        },
      },
    });
    assert.equal(check(), "unavailable");
    catalog.models.push({ id: baseTarget.model });
    assert.equal(check(), "available");
  });

  it("stays available when the model list could not be read", () => {
    for (const errorCode of ["", "UNAVAILABLE", "AGENT_BUSY", "ABORTED", "MODEL_SOURCE_CATALOG_UNSUPPORTED"]) {
      for (const source of baseAgent.sourceSummary) {
        assert.equal(
          evaluateRouterSlotAvailability({
            target: { ...baseTarget, modelSourceId: source.modelSourceId },
            directoryReady: true,
            computer: baseComputer,
            agent: {
              ...baseAgent,
              sources: {
                phase: "ready",
                sources: baseAgent.sourceSummary,
                modelCatalogs: {
                  [source.modelSourceId]: { phase: "error", errorCode, error: "Could not read models", models: [] },
                },
              },
            },
          }),
          "available",
          `${source.kind} ${errorCode}`,
        );
      }
    }
  });

  it("accepts a typed model ID that an API source does not list", () => {
    assert.equal(
      evaluateRouterSlotAvailability({
        target: { ...baseTarget, modelSourceId: "src-api", model: "relay-only-model" },
        directoryReady: true,
        computer: baseComputer,
        agent: {
          ...baseAgent,
          sources: {
            phase: "ready",
            sources: baseAgent.sourceSummary,
            modelCatalogs: { "src-api": { phase: "ready", error: "", models: [{ id: "listed-model" }] } },
          },
        },
      }),
      "available",
    );
  });

  it("returns unavailable when the model source is unbound or refuses its credentials", () => {
    // Missing from directory sourceSummary
    assert.equal(
      evaluateRouterSlotAvailability({
        target: { ...baseTarget, modelSourceId: "src-removed" },
        directoryReady: true,
        computer: baseComputer,
        agent: baseAgent,
      }),
      "unavailable",
    );

    // Missing from loaded sources list
    assert.equal(
      evaluateRouterSlotAvailability({
        target: baseTarget,
        directoryReady: true,
        computer: baseComputer,
        agent: {
          ...baseAgent,
          sources: {
            phase: "ready",
            sources: [{ modelSourceId: "src-api", kind: "api" }],
            modelCatalogs: {},
          },
        },
      }),
      "unavailable",
    );

    // Unobserved sleeping-computer catalog stays available under zero-wake rules
    assert.equal(
      evaluateRouterSlotAvailability({
        target: baseTarget,
        directoryReady: true,
        computer: { computerId: "computer-1", status: "paused" },
        agent: {
          ...baseAgent,
          sources: {
            phase: "ready",
            sources: [{ modelSourceId: "src-official", kind: "official_subscription" }],
            modelCatalogs: {
              "src-official": { phase: "error", errorCode: "MODEL_CATALOG_UNOBSERVED", error: "Unobserved" },
            },
          },
        },
      }),
      "available",
    );

    // The source refused its credentials while listing models
    assert.equal(
      evaluateRouterSlotAvailability({
        target: baseTarget,
        directoryReady: true,
        computer: baseComputer,
        agent: {
          ...baseAgent,
          sources: {
            phase: "ready",
            sources: [{ modelSourceId: "src-official", kind: "official_subscription" }],
            modelCatalogs: {
              "src-official": { phase: "error", errorCode: "MODEL_SOURCE_CREDENTIALS_REJECTED", error: "Unauthorized" },
            },
          },
        },
      }),
      "unavailable",
    );

  });

  it("marks backup unavailable when it shares the primary modelSourceId", () => {
    assert.equal(
      evaluateRouterSlotAvailability({
        target: baseTarget,
        directoryReady: true,
        computer: baseComputer,
        agent: baseAgent,
        conflictModelSourceId: "src-official",
      }),
      "unavailable",
    );
  });

  it("stays optimistically available while directory is still loading", () => {
    assert.equal(
      evaluateRouterSlotAvailability({
        target: baseTarget,
        directoryReady: false,
        computer: null,
        agent: null,
      }),
      "available",
    );
  });
});

describe("resolveRouterSlotHeaderStatus", () => {

});

describe("isBackupSupersededByPrimaryDraft", () => {
  it("returns false when primary is not switching target or switches to a non-conflicting same-computer source", () => {
    assert.equal(
      isBackupSupersededByPrimaryDraft({
        savedComputerId: "c1",
        savedBackupModelSourceId: "src-backup",
        switchingTarget: false,
        activeComputerId: "c1",
        activeModelSourceId: "src-backup",
      }),
      false,
    );
    assert.equal(
      isBackupSupersededByPrimaryDraft({
        savedComputerId: "c1",
        savedBackupModelSourceId: "src-backup",
        switchingTarget: true,
        activeComputerId: "c1",
        activeModelSourceId: "src-other",
      }),
      false,
    );
  });

  it("returns true when primary switches computers or takes over the saved backup model source", () => {
    assert.equal(
      isBackupSupersededByPrimaryDraft({
        savedComputerId: "c1",
        savedBackupModelSourceId: "",
        switchingTarget: true,
        activeComputerId: "c2",
        activeModelSourceId: "src-2",
      }),
      true,
    );
    assert.equal(
      isBackupSupersededByPrimaryDraft({
        savedComputerId: "c1",
        savedBackupModelSourceId: "src-backup",
        switchingTarget: true,
        activeComputerId: "c1",
        activeModelSourceId: "src-backup",
      }),
      true,
    );
  });
});

describe("backup on its own computer", () => {

  it("is superseded only by its own model source, never by the primary changing computer", () => {
    const draft = {
      savedComputerId: "c1",
      savedBackupComputerId: "c2",
      savedBackupModelSourceId: "src-backup",
      switchingTarget: true,
      activeComputerId: "c3",
    };
    assert.equal(isBackupSupersededByPrimaryDraft({ ...draft, activeModelSourceId: "src-other" }), false);
    assert.equal(isBackupSupersededByPrimaryDraft({ ...draft, activeModelSourceId: "src-backup" }), true);
    assert.equal(
      isBackupSupersededByPrimaryDraft({ ...draft, savedBackupComputerId: "", activeModelSourceId: "src-other" }),
      true,
    );
  });
});

describe("reconcileBackupAgentDraft", () => {

});

describe("backup catalog deferred load intent", () => {

});
