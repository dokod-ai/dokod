import type { DokodClient } from "@dokod/sdk";
import { createWebAccountIdentity } from "./app/accountSession";
import { registerDesktopUpdate } from "./modules/desktop-update/composition";
import { InstantiationContext, InstantiationService, ServiceRegistry } from "@dokod/infra/di";
import { TooltipProvider } from "@dokod/ui-system/components/tooltip";
import { DokodMotionProvider } from "@dokod/ui-system/motion";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { createBrowserRouter, RouterProvider } from "react-router";
import { DokodApplication } from "./app/runtime";
import { showBootLoaderRetry, updateBootLoaderStage } from "./host/bootLoader";
import { appRoutes } from "./host/routes";
import { endPaymentTab } from "./host/paymentTab";
import { isAuthPopupPathname, readPaymentReturn } from "./host/workbench-location";
import { DokodI18nProvider, initDokodI18n, t } from "./i18n";
import { AppErrorBoundary } from "./shared/AppErrorPage";
import { startBootReads } from "./shared/bootPrefetch";
import { createWebDokodClient } from "./shared/dokodClient";
import { isDesktopShell } from "./shared/desktopShell";
import { installCssChunkFailureTracker } from "./shared/cssChunkRecovery";
import { retryDynamicImport } from "./shared/preloadableLazy";
import { loadWebTelemetry, receiveTelemetrySignals, signalTelemetry } from "./shared/telemetry/signals";
import { peekWebConfig } from "./shared/webConfig";
import { startWindowFocusTracking } from "./shared/windowFocus";
import "./styles.css";

installCssChunkFailureTracker();
startWindowFocusTracking();
const isPopupAuthRoute = isAuthPopupPathname(window.location.pathname);
const { pathname, search } = window.location;
const payment = readPaymentReturn(pathname, search);
if (!isPopupAuthRoute && peekWebConfig()?.dataFinder) {
  loadWebTelemetry({ pathname, search, entryUrl: import.meta.url, startedAt: performance.now() });
} else {
  receiveTelemetrySignals(null);
}
const readBoot = () => (isPopupAuthRoute ? createWebDokodClient() : startBootReads(pathname, undefined, search));
// A tab a payment page returned to usually closes at once, so it reads nothing before that is known.
const initialDokod = payment ? null : readBoot();
const initialI18nPromise = initDokodI18n();

async function start() {
  if (payment && (await endPaymentTab(payment, search, initialI18nPromise))) return;
  await mount(initialDokod ?? readBoot());
}

async function mount(dokod: DokodClient) {
  const element = document.getElementById("root");
  if (!element) throw new Error("Missing #root");

  updateBootLoaderStage(t("common.boot.init"), "INIT");
  const registry = new ServiceRegistry();
  registerDesktopUpdate(registry);
  const root = new InstantiationService(registry.makeCollection());
  const application = new DokodApplication(root, createWebAccountIdentity(fetch, dokod.account), undefined, dokod);
  const router = createBrowserRouter(appRoutes(application));

  const onPageHide = (event: PageTransitionEvent) => {
    if (event.persisted) application.suspend();
    else dispose();
  };
  const dispose = () => {
    window.removeEventListener("pagehide", onPageHide);
    router.dispose();
    application.dispose();
    root.dispose();
  };
  window.addEventListener("pagehide", onPageHide);
  if (!isPopupAuthRoute) {
    void application.start();
  }
  try {
    await initialI18nPromise;
  } catch {
    // Only core dictionary failure rejects initDokodI18n() (optional route
    // namespaces degrade inside initDokodI18n). Retry core once; if it still
    // fails, let mount() reject into showBootLoaderRetry() instead of mounting
    // raw translation keys.
    await initDokodI18n();
  }
  updateBootLoaderStage(t("common.boot.syncing"), "SYNCING");
  createRoot(element).render(
    <StrictMode>
      <DokodMotionProvider>
        <DokodI18nProvider>
          <TooltipProvider delayDuration={420} skipDelayDuration={350}>
            <InstantiationContext instantiationService={root}>
              <AppErrorBoundary>
                <RouterProvider router={router} />
              </AppErrorBoundary>
            </InstantiationContext>
          </TooltipProvider>
        </DokodI18nProvider>
      </DokodMotionProvider>
    </StrictMode>,
  );

  import.meta.hot?.dispose(dispose);
}

void start().catch((error) => {
  console.error("[dokod] Workbench startup failed:", error);
  signalTelemetry("failed", { stage: "mount", error });
  showBootLoaderRetry();
});

// The worker script is a build output; the dev server has none.
if (import.meta.env.PROD && !isPopupAuthRoute && isDesktopShell()) {
  void retryDynamicImport(() => import("./host/desktopAssetCache")).then(({ startDesktopAssetCache }) => {
    startDesktopAssetCache(() => peekWebConfig()?.assetCache === true);
  }, () => {});
}
