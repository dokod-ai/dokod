import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const workbench = new URL("../apps/workbench/", import.meta.url);
const require = createRequire(new URL("package.json", workbench));
const { createServer } = await import(pathToFileURL(require.resolve("vite")).href);
const { createElement } = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const { MemoryRouter } = await import(pathToFileURL(require.resolve("react-router")).href);

const vite = await createServer({
  root: fileURLToPath(workbench),
  configFile: false,
  optimizeDeps: { noDiscovery: true },
  server: { middlewareMode: true, hmr: false, watch: null },
  ssr: { noExternal: [/^@dokod\//] },
});
after(() => vite.close());

const { InstantiationContext, InstantiationService, ServiceOwnership, ServiceRegistry } =
  await vite.ssrLoadModule("@dokod/infra/di");
const modulePath = "/src/modules/automations/";
const { AutomationService } = await vite.ssrLoadModule(modulePath + "application/automationsService.ts");
const { IAutomations, IAutomationSummaryCatalog } = await vite.ssrLoadModule(modulePath + "contract.ts");
const { IAgentWorkbench } = await vite.ssrLoadModule("/src/modules/agent/contract.ts");
const { IAssistantMatters, IAssistantService } = await vite.ssrLoadModule("/src/modules/assistant/contract.ts");
const { AutomationsPage } = await vite.ssrLoadModule(modulePath + "presentation/AutomationsPage.tsx");
const { AutomationsLoading } = await vite.ssrLoadModule(modulePath + "presentation/AutomationsLoading.tsx");

const githubRule = {
  id: "github-rule",
  revision: "1",
  title: "Review pull requests",
  prompt: "Review it",
  executionMode: "main",
  publishToInbox: false,
  state: "enabled",
  pauseReason: "",
  syncState: "synced",
  triggers: [{ id: "tr-1", type: "github", event: "pr_ready", repositoryConnectionId: "conn-1", repository: "acme/repo" }],
  attachments: [],
  nextRuns: [],
};

function setup(t) {
  const requests = [];
  const service = new AutomationService({
    definitions: {
      list(_pageSize, _pageToken, signal) {
        const { promise, resolve, reject } = Promise.withResolvers();
        signal.addEventListener("abort", () => reject(signal.reason), { once: true });
        requests.push({
          signal,
          complete: (automations = []) => resolve({ automations, nextPageToken: "" }),
          fail: reject,
        });
        return promise;
      },
      get: async () => githubRule,
      runs: async () => ({ runs: [], nextPageToken: "" }),
    },
  }, {});
  const registry = new ServiceRegistry();
  registry.registerInstance(IAutomations, service, { ownership: ServiceOwnership.Owned });
  registry.registerInstance(IAgentWorkbench, { navigate() { assert.fail("unexpected navigation"); } });
  registry.registerInstance(IAssistantService, {});
  registry.registerInstance(IAssistantMatters, {});
  registry.registerInstance(IAutomationSummaryCatalog, {});
  const scope = new InstantiationService(registry.makeCollection());
  t.after(() => scope.dispose());
  return {
    requests,
    service,
    renderPage(showLoadingSkeleton) {
      return renderToStaticMarkup(createElement(InstantiationContext, { instantiationService: scope },
        createElement(MemoryRouter, { initialEntries: ["/workbench/automations"] },
          createElement(AutomationsPage, { showLoadingSkeleton }),
        ),
      ));
    },
  };
}

test("opening the tab joins the list request already started by hover", async (t) => {
  const { service, requests } = setup(t);
  const preload = service.activate();
  const mount = service.activate();
  assert.equal(requests.length, 1);
  assert.equal(requests[0].signal.aborted, false);
  requests[0].complete();
  await Promise.all([preload, mount]);
  assert.equal(service.store.loaded, true);
  assert.equal(service.store.loading, false);
});

test("switching tabs keeps the one list request and selects only what the tab lists", async (t) => {
  const { service, requests } = setup(t);
  const initial = service.activate();
  assert.equal(service.store.filter, "time");
  service.setFilter("event");
  service.setFilter("time");
  assert.equal(requests.length, 1);
  requests[0].complete([githubRule]);
  await initial;
  assert.equal(service.store.selectedId, "");
  service.setFilter("event");
  assert.equal(service.store.selectedId, githubRule.id);
});

test("opening a rule by link moves to the tab that lists it", async (t) => {
  const { service, requests } = setup(t);
  const initial = service.activate();
  requests[0].complete([]);
  await initial;
  await service.openById(githubRule.id);
  assert.equal(service.store.selectedId, githubRule.id);
  assert.equal(service.store.filter, "event");
});

test("returning to an empty tab keeps the template layout before and during its refresh", async (t) => {
  const { service, requests, renderPage } = setup(t);
  const initial = service.activate();
  requests[0].complete();
  await initial;
  service.deactivate();
  const before = renderPage(true);
  assert.match(before, /aria-label="automations\.templates\.pageTitle"/);
  assert.doesNotMatch(before, /data-layout="split"/);
  assert.doesNotMatch(before, /data-slot="page-hint"/, "AutomationsPage empty state must not render a proactive PageHint");
  assert.match(before, /data-testid="automation-empty-chat-entry"/, "Ask doko action must live in the empty-state actions");

  const refresh = service.activate();
  assert.equal(requests.length, 2);
  assert.equal(service.store.loading, true);
  assert.equal(renderPage(true), before);
  requests[1].complete();
  await refresh;
  assert.equal(renderPage(true), before);
});

test("filtered empty state places Ask doko alongside Templates and New without PageHint", async (t) => {
  const { service, requests, renderPage } = setup(t);
  const initial = service.activate();
  requests[0].complete([githubRule]);
  await initial;
  const html = renderPage(true);
  assert.match(html, /class="automation-empty"/);
  assert.doesNotMatch(html, /data-slot="page-hint"/);
  assert.match(html, /automations\.page\.templatesAction/);
  assert.match(html, /data-testid="automation-empty-chat-entry"[^>]*>.*automations\.page\.askAssistantAction/);
  assert.match(html, /automations\.page\.newAction/);
});

test("the lazy fallback and the first list read show the same skeleton only after the delay", (t) => {
  const { renderPage } = setup(t);
  const renderFallback = (showSkeleton) =>
    renderToStaticMarkup(createElement(AutomationsLoading, { showSkeleton }));
  const skeletons = (markup) => markup.match(/<div[^>]*data-slot="skeleton"[^>]*>/g) ?? [];

  assert.deepEqual(skeletons(renderFallback(false)), []);
  assert.deepEqual(skeletons(renderPage(false)), []);
  const fallback = skeletons(renderFallback(true));
  assert.ok(fallback.length > 0);
  assert.deepEqual(skeletons(renderPage(true)), fallback);
});

test("retrying an initial list failure keeps the existing alert visible", async (t) => {
  const { service, requests, renderPage } = setup(t);
  const initial = service.activate();
  requests[0].fail(new Error("List read failed"));
  await initial;
  assert.match(renderPage(true), /role="alert"[^>]*><div[^>]*>List read failed/);

  const retry = service.refresh();
  assert.match(renderPage(true), /role="alert"[^>]*><div[^>]*>List read failed/);
  requests[1].complete();
  await retry;
  assert.doesNotMatch(renderPage(true), /List read failed/);
});
