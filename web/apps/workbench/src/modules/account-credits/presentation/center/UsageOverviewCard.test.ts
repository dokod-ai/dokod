import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import { afterEach, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const requireFromWeb = createRequire(new URL("../../../../../../package.json", import.meta.url));
const requireFromWorkbench = createRequire(new URL("../../../../../package.json", import.meta.url));
const esbuild = requireFromWeb("esbuild") as typeof import("esbuild");
const { JSDOM } = requireFromWorkbench("jsdom") as typeof import("jsdom");

const state: Record<string, unknown> = {};
Object.assign(globalThis, { usageCardState: state });
const react = import.meta.resolve("react");
const stubs: Record<string, string> = {
  "../../../../i18n": `
    export const useDokodI18n = () => ({ locale: "en", t: (key, values) => values ? key + JSON.stringify(values) : key });
    export const formatLocaleDateTime = String;
    export const formatLocaleNumber = String;`,
  "@dokod/infra/di": "export const useService = () => ({ store: { computersRunning: 0 } }); export const createDecorator = () => () => {};",
  "../../../../shared/useVisibleSnapshot": "export const usePaneSnapshot = store => store;",
  "../../../../shared/planUpgrade": "export const preloadPlanUpgrade = () => {};",
  "../../../../shared/QuickTooltip": "export const QuickTooltip = ({ children }) => children;",
  "../../../../shared/ResizableDrawerHandle": "export const ResizableDrawerHandle = () => null;",
  "../../../../shared/SurfaceErrorBoundary": "export const SurfaceErrorBoundary = ({ children }) => children;",
  "../AllowanceGauge": "export const AllowanceGauge = () => null;",
  "../CreditsLabel": "export const CreditsLabel = () => null;",
  "./PlanNotices": "export const PlanNotices = () => null;",
  "./Common": `
    import { createElement } from "${react}";
    const state = globalThis.usageCardState;
    export const useCenter = () => ({});
    export const useCenterState = () => state;
    export const LoadingRows = () => null;
    export const ResourceView = ({ id, children }) => children(state[id].data);
    export const DayColumns = ({ days }) => days.map(d => createElement("i", { key: d.date, "data-day": d.date }, d.label));`,
};

registerHooks({
  resolve(specifier, context, nextResolve) {
    const stub = stubs[specifier];
    if (stub && context.parentURL?.includes("/account-credits/")) return { url: `data:text/javascript,${encodeURIComponent(stub)}`, shortCircuit: true };
    if (/^\.\.?\//.test(specifier) && !/\.[a-z0-9]+$/i.test(specifier) && context.parentURL?.startsWith("file:")) {
      const base = new URL(specifier, context.parentURL).href;
      for (const url of [`${base}.tsx`, `${base}.ts`, `${base}/index.tsx`, `${base}/index.ts`]) {
        if (existsSync(fileURLToPath(url))) return { url: pathToFileURL(fileURLToPath(url)).href, shortCircuit: true };
      }
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (!url.startsWith("file:")) return nextLoad(url, context);
    const path = fileURLToPath(url);
    if (/\.(?:svg|png|webp|css)$/.test(path)) return { format: "module", source: 'export default "asset";', shortCircuit: true };
    if (!/\.tsx?$/.test(path) || path.includes("/node_modules/")) return nextLoad(url, context);
    const { code } = esbuild.transformSync(readFileSync(path, "utf8"), { loader: path.endsWith("x") ? "tsx" : "ts", jsx: "automatic", format: "esm", target: "es2022" });
    return { format: "module", source: code, shortCircuit: true };
  },
});

const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: "http://localhost" });
Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, Element: dom.window.Element, Node: dom.window.Node, IS_REACT_ACT_ENVIRONMENT: true });
const { act, createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { UsageOverviewCard } = await import("./UsageOverviewCard.tsx");
const { MinutesUsageSection } = await import("./MinutesUsage.tsx");

const rootElement = document.getElementById("root")!;
let root: ReturnType<typeof createRoot> | undefined;
afterEach(() => act(() => root?.unmount()));

function show(paid: boolean, used: number, overage = 0) {
  const windowEnd = paid ? "2099-01-09T00:00:00Z" : null;
  const minutes = { plan: paid ? "lite" : "free", allowanceMinutes: 1000, usedMinutes: used, leftMinutes: 1000 - used, exhausted: used >= 1000, overageMinutes: overage, windowEnd, trialDays: 0, trialEndsAt: null, creditsShort: false };
  Object.assign(state, {
    member: { data: { is_vip: paid, vip_level: paid ? "lite" : "free", available_credits: "5" } },
    minutes: { data: minutes },
    minutesUsage: { data: { ...minutes, windowStart: "2098-12-10T00:00:00Z", overageCredits: overage ? "12" : "0", computers: [], days: [{ date: "2098-12-10", minutes: 3 }, { date: "2098-12-11", minutes: 7 }] } },
    plans: { data: undefined }, change: {}, wallet: {}, tiers: {}, busyAction: "",
  });
  let toppedUp = 0;
  const nothing = () => {};
  root = createRoot(rootElement);
  act(() => root!.render([
    createElement(UsageOverviewCard, { key: "card", enforced: true, onPlans: nothing, onTopUp: () => { toppedUp++; }, onUsage: nothing, onBills: nothing, onComputer: nothing }),
    createElement(MinutesUsageSection, { key: "minutes" }),
  ]));
  const button = [...rootElement.querySelectorAll("button")].find(b => b.textContent === "accountCenter.topup");
  return { button, text: rootElement.textContent!, days: rootElement.querySelectorAll("[data-day]").length, toppedUp: () => toppedUp };
}

it("keeps a quiet top-up for a paid plan with plenty left, and raises it below 10%", () => {
  const plenty = show(true, 400);
  assert.ok(plenty.button);
  const quiet = plenty.button.className;
  act(() => plenty.button!.click());
  assert.equal(plenty.toppedUp(), 1);
  act(() => root!.unmount());
  const low = show(true, 950);
  assert.ok(low.button);
  assert.notEqual(low.button.className, quiet);
});

it("offers the free plan no top-up", () => {
  assert.equal(show(false, 400).button, undefined);
  act(() => root!.unmount());
  assert.equal(show(false, 1000).button, undefined);
});

it("shows each day's minutes and what went over the plan without opening anything", () => {
  const { text, days } = show(true, 1000, 260);
  assert.equal(days, 2);
  assert.match(text, /accountCenter\.machineUsage\.overage260accountCenter\.machineUsage\.collected/);
});
