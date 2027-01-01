import "../../../../scripts/transformTestTypes.mjs";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { proxy } from "valtio/vanilla";

const stub = (source: string) => ({ url: `data:text/javascript,${encodeURIComponent(source)}`, shortCircuit: true });
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith("/i18n"))
      return stub("export const t = key => key; export const formatLocaleNumber = String; export const compareLocaleStrings = (a, b) => a.localeCompare(b); export const formatLocaleDateTime = String; export const getDokodLocale = () => 'en';");
    if (specifier === "@dokod/ui-system/components/sonner")
      return stub("export const toast = { error() {}, info() {}, success() {} };");
    if (specifier.startsWith(".") && !/\.[a-z0-9]+$/i.test(specifier) && context.parentURL?.startsWith("file:")) {
      for (const suffix of [".ts", "/index.ts"]) {
        const candidate = new URL(`${specifier}${suffix}`, context.parentURL);
        if (existsSync(fileURLToPath(candidate))) return { url: candidate.href, shortCircuit: true };
      }
    }
    return nextResolve(specifier, context);
  },
});

const { ManagedAgent } = await import("./managedAgent.ts");
const { AgentDraftService } = await import("../../agent/application/agentDraftService.ts");
const { ComposerDraftStore, ROUTER_SETUP_DRAFT_KEY } = await import("../../../shared/chat/composerDraftStore.ts");

const target = { computerId: "computer", agentKey: "claude-code" };
const source = { modelSourceId: "official", kind: "official_subscription", name: "" };

function setup() {
  /** What the Server knows of the account; the page learns it only by reading. */
  const server = { running: true, extraUsage: "off" as "off" | "on", wakes: [] as boolean[], modelReads: 0 };
  const wire = {
    agentKey: target.agentKey,
    installationState: "installed",
    availability: { status: "available", reason: "" },
    officialAccount: { state: "signed_in", accountLabel: "owner", plan: "pro" },
    loginMethods: [],
  };
  const port = {
    agentSources: async () => ({ modelSources: [source] }),
    sourceModels: async () => {
      server.modelReads++;
      return {
        models: [{ id: "fable", name: "Fable", extraUsage: server.extraUsage }, { id: "opus", name: "Opus" }],
        defaultModelId: "opus", cached: true, observedAt: "2026-12-01T00:00:00Z",
      };
    },
    refreshAgentUsageLimits: async (_computer: string, _agent: string, wake: boolean) => {
      server.wakes.push(wake);
      server.running ||= wake;
      return { agent: wire, refreshed: server.running };
    },
  };
  const management = {
    store: proxy({ sources: [source] }),
    acceptSource() {},
    refreshComputer: async () => { agent.reconcile(wire as never, true, server.running, [source] as never); },
  };
  const agent = new ManagedAgent(target, wire as never, management as never, port as never, {} as never);
  agent.reconcile(wire as never, true, true, [source] as never);
  return { agent, server };
}

it("unlocks a model as soon as the account's usage is read again, inside the catalog's cache time", async () => {
  const { agent, server } = setup();
  await agent.sources.refresh();
  await agent.sources.refreshModels("official");
  assert.equal(await agent.refreshExtraUsage("official", false), "locked");
  server.extraUsage = "on";
  assert.equal(await agent.refreshExtraUsage("official", false), "unlocked");
  assert.equal(agent.sources.store.modelCatalogs.official?.models[0]?.extraUsage, "on");
});

it("asks before waking the computer, and reads the models again once it was woken", async () => {
  const { agent, server } = setup();
  await agent.sources.refresh();
  await agent.sources.refreshModels("official");
  server.running = false;
  server.extraUsage = "on";
  const reads = server.modelReads;
  assert.equal(await agent.refreshExtraUsage("official", false), "needs-wake");
  assert.deepEqual([server.wakes, server.modelReads], [[false], reads]);
  assert.equal(await agent.refreshExtraUsage("official", true), "unlocked");
  assert.deepEqual(server.wakes, [false, true]);
});

it("starts a new conversation on an included model, not on a remembered one that is locked now", async () => {
  const { agent } = setup();
  await agent.sources.refresh();
  await agent.sources.refreshModels("official");
  const setupDraft = new ComposerDraftStore(ROUTER_SETUP_DRAFT_KEY, { lifetimeSignal: new AbortController().signal });
  const draft = new AgentDraftService(target, () => agent as never, setupDraft, () => null);
  draft.selectModel("official", "fable");
  assert.equal(draft.store.draft.model, "opus");
});
