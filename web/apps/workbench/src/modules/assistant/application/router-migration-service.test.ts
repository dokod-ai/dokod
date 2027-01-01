import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { DokodClient } from "@dokod/sdk";
import type { AgentWorkbenchService } from "../../agent/contract";
import type { AssistantRouterProfile, AssistantRouterProfileState, SaveAssistantRouterProfileInput } from "../ports/router-profile.ts";
import type { IAssistantService } from "../contract";
import type { AssistantRouterProfileService, SaveRouterProfileResult } from "./router-profile-service.ts";

const requireFromWeb = createRequire(new URL("../../../../../package.json", import.meta.url));
const esbuild = requireFromWeb("esbuild") as typeof import("esbuild");

const I18N_STUB_URL =
  "data:text/javascript,export function t(key, params){return params && 'number' in params ? `${key}:${params.number}` : key;}";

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

const { RouterMigrationServiceImpl } = await import("./router-migration-service.ts");

function makeProfile(overrides: Partial<AssistantRouterProfile> = {}): AssistantRouterProfile {
  return {
    computerId: "computer-1",
    agentKey: "antigravity",
    modelSourceId: "src-old",
    model: "old-model",
    reasoningEffort: "",
    speed: "",
    compactThreshold: "200000",
    backup: null,
    ...overrides,
  };
}

function createHarness(options: {
  profile?: AssistantRouterProfile | null;
  saveImpl?: (input: SaveAssistantRouterProfileInput) => Promise<SaveRouterProfileResult>;
  computers?: Array<{ computerId: string; name: string; kind: string; status: string; scheduledDeletion?: { reason: string } }>;
  selectableByComputer?: Record<string, Array<{ ref: { agentKey: string }; label: string }>>;
  sources?: Array<{ modelSourceId: string; kind?: string }>;
  models?: Array<{
    id: string;
    reasoningKnown?: boolean;
    reasoningEfforts?: Array<{ value: string; label?: string }>;
  }>;
  removeFails?: boolean;
} = {}) {
  const savedInputs: SaveAssistantRouterProfileInput[] = [];
  let profileRefreshes = 0;
  let assistantRefreshes = 0;
  const syncedProfiles: Array<AssistantRouterProfile | null> = [];
  const removeCalls: Array<{ computerId: string; options: unknown }> = [];

  const profileStore = {
    profile: options.profile === undefined ? makeProfile() : options.profile,
    usageLimits: null,
    phase: "ready" as const,
    refreshing: false,
    saving: false,
    error: "",
  };

  const routerProfile: Pick<AssistantRouterProfileService, "store" | "save" | "refresh"> = {
    store: profileStore,
    async save(input) {
      savedInputs.push(input);
      if (options.saveImpl) return options.saveImpl(input);
      const nextProfile: AssistantRouterProfile = {
        computerId: input.computerId,
        agentKey: input.agentKey,
        modelSourceId: input.modelSourceId,
        model: input.model,
        reasoningEffort: input.reasoningEffort ?? "",
        speed: input.speed ?? "",
        compactThreshold: input.compactThreshold ?? "0",
        backup: input.backup ?? null,
      };
      profileStore.profile = nextProfile;
      const state: AssistantRouterProfileState = {
        profile: nextProfile,
      };
      return { ok: true, state };
    },
    async refresh() {
      profileRefreshes += 1;
    },
  };

  const assistant = {
    refresh: async () => {
      assistantRefreshes += 1;
    },
    syncRouterProfile: (profile: AssistantRouterProfile | null) => {
      syncedProfiles.push(profile);
    },
  } as unknown as IAssistantService;

  const workbench = {
    computers: {
      store: {
        directory: { computers: options.computers ?? [] },
        activity: { deleteError: "" },
      },
      remove: async (computerId: string, opts?: unknown) => {
        removeCalls.push({ computerId, options: opts });
        return options.removeFails ? false : true;
      },
    },
    management: {
      selectable: (computerId: string) => options.selectableByComputer?.[computerId] ?? [],
    },
  } as unknown as AgentWorkbenchService;

  const dokod = {
    assistant: {
      routerProfile: {
        get: async () => ({ profile: profileStore.profile }),
      },
    },
    agentManage: {
      agentSources: async () => ({
        modelSources: options.sources ?? [{ modelSourceId: "src-new" }],
      }),
      sourceModels: async () => ({
        models: options.models ?? [{ id: "grok-fast" }],
      }),
    },
  } as unknown as Pick<DokodClient, "assistant" | "agentManage">;

  const service = new RouterMigrationServiceImpl(
    dokod,
    workbench,
    routerProfile,
    () => assistant,
  );

  return {
    service,
    savedInputs,
    syncedProfiles,
    removeCalls,
    get profileRefreshes() {
      return profileRefreshes;
    },
    get assistantRefreshes() {
      return assistantRefreshes;
    },
  };
}

describe("RouterMigrationServiceImpl", () => {

  it("persists the account router profile with reset compactThreshold and syncs assistant state when switching agent on uninstall", async () => {
    const unrelatedBackup = {
      agentKey: "codex",
      modelSourceId: "src-backup",
      model: "gpt-5",
      reasoningEffort: "",
      speed: "",
    };
    const h = createHarness({
      profile: makeProfile({ compactThreshold: "250000", backup: unrelatedBackup }),
    });

    const result = await h.service.migrateRouterTarget({
      computerId: "computer-1",
      agentKey: "grok",
    });

    assert.deepEqual(result, { ok: true });
    assert.equal(h.savedInputs.length, 1);
    assert.deepEqual(h.savedInputs[0], {
      computerId: "computer-1",
      agentKey: "grok",
      modelSourceId: "src-new",
      model: "grok-fast",
      reasoningEffort: "",
      speed: "",
      compactThreshold: "0",
      backup: unrelatedBackup,
    });
    assert.equal(h.syncedProfiles.length, 1);
    assert.equal(h.syncedProfiles[0]?.agentKey, "grok");
    assert.equal(h.assistantRefreshes, 1);
  });

  it("drops backup when migrating away from a computer or when backup points to the uninstalled or new agent", async () => {
    const uninstalledBackup = {
      agentKey: "antigravity",
      modelSourceId: "src-backup",
      model: "gemini",
      reasoningEffort: "",
      speed: "",
    };
    const sameComputer = createHarness({
      profile: makeProfile({ backup: uninstalledBackup }),
    });
    await sameComputer.service.migrateRouterTarget({
      computerId: "computer-1",
      agentKey: "grok",
    });
    assert.equal(sameComputer.savedInputs[0]?.backup, null);

    const crossComputer = createHarness({
      profile: makeProfile({
        backup: {
          agentKey: "codex",
          modelSourceId: "src-backup",
          model: "gpt-5",
          reasoningEffort: "",
          speed: "",
        },
      }),
    });
    await crossComputer.service.migrateRouterTarget({
      computerId: "computer-2",
      agentKey: "grok",
    });
    assert.equal(crossComputer.savedInputs[0]?.backup, null);
  });

  it("keeps a backup on its own computer, even when the primary moves onto its Agent, unless that computer goes away", async () => {
    const backup = {
      computerId: "computer-2",
      agentKey: "grok",
      modelSourceId: "src-backup",
      model: "grok-4",
      reasoningEffort: "",
      speed: "",
    };
    const migrate = async (target: { computerId: string; agentKey: string }, deletingComputerId?: string) => {
      const h = createHarness({ profile: makeProfile({ backup }) });
      if (deletingComputerId) {
        await h.service.deleteComputerWithDisposition({
          computerId: deletingComputerId,
          ownership: { status: "affects_router" },
          action: "migrate",
          target,
        });
      } else {
        await h.service.migrateRouterTarget(target);
      }
      return h.savedInputs[0]?.backup;
    };
    assert.deepEqual(await migrate({ computerId: "computer-3", agentKey: "codex" }), backup);
    assert.deepEqual(
      await migrate({ computerId: "computer-3", agentKey: "grok" }),
      backup,
      "the same Agent on another computer is not the backup's",
    );
    assert.deepEqual(await migrate({ computerId: "computer-2", agentKey: "grok" }), backup);
    assert.deepEqual(await migrate({ computerId: "computer-3", agentKey: "codex" }, "computer-1"), backup);
    assert.equal(await migrate({ computerId: "computer-3", agentKey: "codex" }, "computer-2"), null);
  });

  it("deletes a computer by migrating routerProfile first or passing clearRouterProfile without archiving", async () => {
    const h = createHarness();

    assert.deepEqual(
      await h.service.deleteComputerWithDisposition({
        computerId: "computer-1",
        ownership: { status: "affects_router" },
        action: "migrate",
        target: { computerId: "computer-2", agentKey: "grok" },
      }),
      { ok: true },
    );
    assert.deepEqual(
      await h.service.deleteComputerWithDisposition({
        computerId: "computer-2",
        ownership: { status: "affects_router" },
        action: "fallback",
      }),
      { ok: true },
    );
    assert.deepEqual(
      await h.service.deleteComputerWithDisposition({
        computerId: "computer-3",
        ownership: { status: "unaffected" },
        action: "fallback",
      }),
      { ok: true },
    );
    assert.equal(h.savedInputs.length, 1);
    assert.equal(h.savedInputs[0]?.computerId, "computer-2");
    assert.deepEqual(h.removeCalls, [
      { computerId: "computer-1", options: undefined },
      { computerId: "computer-2", options: { clearRouterProfile: true } },
      { computerId: "computer-3", options: undefined },
    ]);
    assert.equal(h.profileRefreshes, 3);

    const failed = createHarness({ removeFails: true });
    assert.deepEqual(
      await failed.service.deleteComputerWithDisposition({
        computerId: "computer-2",
        ownership: { status: "unaffected" },
        action: "fallback",
      }),
      { ok: false, error: "assistant.errors.dokodUnavailable" },
    );
  });

  it("carries supported reasoningEffort during Router migration, resets unsupported, and preserves on same-tuple computer move", async () => {
    const supported = createHarness({
      profile: makeProfile({ reasoningEffort: "high" }),
      models: [{ id: "new-model", reasoningKnown: true, reasoningEfforts: [{ value: "medium" }, { value: "high" }] }],
    });
    assert.deepEqual(
      await supported.service.migrateRouterTarget({ computerId: "computer-2", agentKey: "grok" }),
      { ok: true },
    );
    assert.equal(supported.savedInputs[0]?.reasoningEffort, "high");

    const unsupported = createHarness({
      profile: makeProfile({ reasoningEffort: "xhigh" }),
      models: [{ id: "new-model", reasoningKnown: true, reasoningEfforts: [{ value: "medium" }, { value: "high" }] }],
    });
    assert.deepEqual(
      await unsupported.service.migrateRouterTarget({ computerId: "computer-2", agentKey: "grok" }),
      { ok: true },
    );
    assert.equal(unsupported.savedInputs[0]?.reasoningEffort, "");

    const sameTupleUnobserved = createHarness({
      profile: makeProfile({ agentKey: "antigravity", modelSourceId: "src-old", model: "old-model", reasoningEffort: "high" }),
      sources: [{ modelSourceId: "src-old", kind: "official_subscription" }],
      models: [{ id: "old-model", reasoningKnown: false, reasoningEfforts: [] }],
    });
    assert.deepEqual(
      await sameTupleUnobserved.service.migrateRouterTarget({ computerId: "computer-2", agentKey: "antigravity" }),
      { ok: true },
    );
    assert.equal(sameTupleUnobserved.savedInputs[0]?.reasoningEffort, "high");
  });

  it("marks candidates on a suspended Cloud Computer or an offline Mac, for deletion and for uninstall", () => {
    const agent = [{ ref: { agentKey: "codex" }, label: "Codex" }];
    const h = createHarness({
      computers: [
        { computerId: "computer-1", name: "Old", kind: "cloud", status: "ready" },
        { computerId: "sleeping", name: "Sleeping", kind: "cloud", status: "paused" },
        { computerId: "suspended", name: "Suspended", kind: "cloud", status: "paused", scheduledDeletion: { reason: "plan_limit" } },
        { computerId: "mac", name: "Mac", kind: "local", status: "offline" },
      ],
      selectableByComputer: { "computer-1": agent, sleeping: agent, suspended: agent, mac: agent },
    });
    const marks = (candidates: readonly { computerId: string; unavailable: string | null }[]) =>
      Object.fromEntries(candidates.filter((c) => c.computerId !== "computer-1").map((c) => [c.computerId, c.unavailable]));
    const expected = { sleeping: null, suspended: "suspended", mac: "offline" };
    assert.deepEqual(marks(h.service.candidatesForComputerDeletion("computer-1")), expected);
    assert.deepEqual(marks(h.service.candidatesForAgentUninstall("computer-1", "antigravity")), expected);
  });
});
