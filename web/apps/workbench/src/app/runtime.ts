import { stripWorkbenchPrefix, workbenchBase } from "../shared/workbenchBase.ts";
import { accountSignInUrl } from "@dokod/sdk/account-login";
import { createHandoffsApi } from "../modules/handoffs/composition";
import { IHandoffsApi } from "../modules/handoffs/contract";
import type { DokodClient } from "@dokod/sdk";
import {
  clearBootApiPrefetchPool,
  confirmBootPrefetchAccount,
  createWebDokodClient,
} from "../shared/dokodClient";
import { prefetchAccountSideRouterHome, watchDrivePrewarm } from "../shared/bootPrefetch";
import { clearLocalReadCache, setLocalReadCacheAccount, suspendLocalReadCache } from "../shared/localReadCache";
import { resetUxGuidanceAccount, setUxGuidanceAccount } from "../shared/uxDiscoveryGuidance";
import {
  initAssistantLastScreenCacheInvalidation,
  invalidateAssistantLastScreenCache,
  prefetchAssistantLastScreenPreview,
} from "../shared/assistantLastScreenCache";
import { registerAssistantDocumentServices } from "../modules/assistant/documentComposition";
import { registerCustomMCPServices } from "../modules/custom-mcp/composition";
import { registerComputerDirectoryServices } from "../modules/computer-directory/composition";
import { isCloudComputer } from "../modules/computer-directory/contract";
import {
  registerAgentManagementServices,
  createWebAgentManagementPort,
} from "../modules/agent-management/composition";
import { IDriveItemSummaryCatalog, IDriveUploads } from "../modules/drive/contract";
import { registerDriveViewer } from "../modules/drive/composition";
import { registerAutomationSummaryCatalog } from "../modules/automations/composition";
import { registerCompanionSidebarServices } from "../modules/companion-sidebar/composition";
import { registerWebPreviewServices } from "../modules/web-preview/composition";
import {
  registerSettingsServices,
  createBrowserPreferences,
  createBrowserNotifications,
} from "../modules/settings/composition";
import { ISettings } from "../modules/settings/contract";
import { registerAccountProfileServices } from "../modules/account-profile/composition";
import { registerWorkRegionServices } from "../modules/work-region/composition";
import { registerBillingPreviewServices } from "../modules/billing-preview/composition";
import { registerPromptSuggestionsServices } from "../modules/prompt-suggestions/composition";
import { registerUnreadRecapServices } from "../modules/unread-recap/composition";
import { IAccountProfile } from "../modules/account-profile/contract";
import { registerAccountCreditsServices, createBrowserCreditsVisibility, createBrowserCreditsNotices, claimLoginCredits } from "../modules/account-credits/composition";
import { desktopAuthBridge } from "../modules/desktop-auth/contract";
import { desktopWindowChromeBridge } from "../modules/desktop-window/contract";
import { watchCloudComputerAccess } from "../shared/cloudComputerAccess";
import { isDesktopShell } from "../shared/desktopShell";
import { signalTelemetry } from "../shared/telemetry/signals";
import { localTimeZone } from "../shared/timeZone";
import { IAccountCredits } from "../modules/account-credits/contract";
import { proxy, subscribe } from "valtio/vanilla";
import {
  ServiceRegistry,
  type IInstantiationService,
} from "@dokod/infra/di";
import { errorMessage, type Account } from "../modules/agent/contract";
import { isWorkbenchPathname, taskTranscriptTarget } from "../host/workbench-location";
import { htmlPreviewPageTarget } from "../shared/htmlPreviewPage";
import { t } from "../i18n";
import {
  createBrowserAccountNavigation,
  createWebAccountIdentity,
  type AccountIdentityPort,
  type AccountNavigationPort,
} from "./accountSession";

export interface AccountScope {
  readonly dokod: DokodClient;
  readonly account: Account;
  readonly container: IInstantiationService;
  readonly lifetime: AbortSignal;
}

// How often the Mac app's window asks again whether Server still admits its version. A refused
// window asks more often, to open again soon after the minimum is lowered.
const desktopRecheckMs = 10 * 60_000;
const refusedDesktopRecheckMs = 60_000;

/** The Root host validates identity on startup and BFCache return; capability pages lease Account children. */
export class DokodApplication {
  readonly store = proxy({
    phase: "loading" as "loading" | "ready" | "signed-out" | "error" | "upgrade-required",
    error: "",
    loginUrl: "",
    publicOrigin: "",
    signingIn: false,
    signingOut: false,
    logoutError: "",
  });
  private readonly lifetime = new AbortController();
  private scope: AccountScope | null = null;
  private startup = new AbortController();
  private running: Promise<void> | null = null;
  private accountLifetime: AbortController | null = null;
  private hadAuthenticatedSession = false;
  private logoutOperation: {
    readonly controller: AbortController;
    promise: Promise<void>;
  } | null = null;
  private readonly stopWatchingReturn: () => void;
  private desktopRecheck?: ReturnType<typeof setTimeout>;
  constructor(
    private readonly root: IInstantiationService,
    private readonly identity: AccountIdentityPort = createWebAccountIdentity(),
    private readonly navigation: AccountNavigationPort = createBrowserAccountNavigation(),
    private initialDokod?: DokodClient,
  ) {
    initAssistantLastScreenCacheInvalidation();
    try {
      const preferences = createBrowserPreferences();
      preferences.apply(preferences.read());
    } catch {
      // Keep default document attributes when local storage is unavailable.
    }
    this.stopWatchingReturn = navigation.onReturn(() => {
      if (this.lifetime.signal.aborted) return;
      if (this.store.phase === "upgrade-required") return void this.recheckDesktop();
      this.suspend();
      void this.start();
    });
  }

  // A signed-out window does not ask: signing in loads the page, which reads the session.
  private scheduleDesktopRecheck(): void {
    clearTimeout(this.desktopRecheck);
    const { phase } = this.store;
    if (this.lifetime.signal.aborted || !isDesktopShell() || phase === "loading" || phase === "signed-out") return;
    this.desktopRecheck = setTimeout(
      () => void this.recheckDesktop(),
      phase === "upgrade-required" ? refusedDesktopRecheckMs : desktopRecheckMs,
    );
  }

  // Server decides on the session read, before it looks at the login. Only its
  // answer locks the window or lets it work again; a failed read changes neither.
  private async recheckDesktop(): Promise<void> {
    const { phase } = this.store;
    if (this.lifetime.signal.aborted || phase === "loading" || phase === "signed-out") return;
    const session = this.startup;
    try {
      await this.identity.account(this.lifetime.signal);
    } catch (error) {
      if (this.lifetime.signal.aborted || this.startup !== session) return;
      if (hasReason(error, "DESKTOP_UPGRADE_REQUIRED")) return this.requireUpgrade();
      if (!isUnauthenticated(error)) return;
    } finally {
      this.scheduleDesktopRecheck();
    }
    if (this.startup === session && this.store.phase === "upgrade-required") void this.start();
  }

  /** Ends the whole session: the account's services close their connections with it. */
  private requireUpgrade(): void {
    this.suspend();
    this.store.phase = "upgrade-required";
    this.scheduleDesktopRecheck();
  }

  // A frozen document may return under different cookies. Retire services
  // before any visibility handlers can resume reads under the old account.
  suspend(): void {
    if (this.startup.signal.aborted) return;
    this.startup.abort();
    this.running = null;
    this.logoutOperation?.controller.abort();
    this.logoutOperation = null;
    this.store.phase = "loading";
    this.store.signingIn = this.store.signingOut = false;
    this.store.error = this.store.logoutError = "";
    this.store.loginUrl = this.store.publicOrigin = "";
    this.retireAccount();
  }

  get accountScope() {
    return this.scope;
  }
  start(): Promise<void> {
    if (this.lifetime.signal.aborted) return Promise.resolve();
    if (this.running) return this.running;
    this.startup = new AbortController();
    const signal = this.startup.signal;
    const dokod = this.initialDokod ?? createWebDokodClient();
    this.initialDokod = undefined;
    this.running = (async () => {
      let accountResolved = false;
      try {
        // Start config and account in parallel so even un-inlined dev boots avoid a serial RTT.
        const configPromise = this.identity.config(signal);
        const accountPromise = this.identity.account(signal);
        accountPromise.then(
          (account) => {
            accountResolved = true;
            if (!signal.aborted) syncSignedOutDraft(account.id);
          },
          (error) => {
            if (signal.aborted) return;
            if (isUnauthenticated(error)) syncSignedOutDraft();
            else clearSignedOutDraftKey();
          },
        );
        const config = await configPromise;
        const url = new URL(config.accountLoginUrl);
        if (url.protocol !== "https:" || url.username || url.password)
          throw new Error(t("common.auth.httpsRequired"));
        if (signal.aborted) return;
        this.store.loginUrl = url.href;
        this.store.publicOrigin = config.publicOrigin;
        const account = await accountPromise;
        if (signal.aborted) return;
        signalTelemetry("identity", account.id);
        confirmBootPrefetchAccount(account.id);
        setLocalReadCacheAccount(account.id);
        setUxGuidanceAccount(account.id);
        const current = new URL(this.navigation.currentUrl());
        const readingOnePage =
          taskTranscriptTarget(current.pathname, current.search) !== null ||
          htmlPreviewPageTarget(current.pathname, current.search) !== null;
        if (!readingOnePage) {
          prefetchAccountSideRouterHome(dokod, account.id);
          void prefetchAssistantLastScreenPreview(account.id);
        }
        this.accountLifetime = new AbortController();
        const registry = new ServiceRegistry();
        registerAccountProfileServices(
          registry,
          account,
          {
            save: dokod.account.saveAvatar,
            readLoginIdentities: async (identitiesSignal) => {
              const { fetchAccountLoginIdentities } = await import("@dokod/sdk/account-center");
              return fetchAccountLoginIdentities(identitiesSignal);
            },
          },
          (updated) => {
          if (
            !this.accountLifetime?.signal.aborted &&
            this.scope?.account.id === updated.id
          )
            Object.assign(this.scope.account, updated);
        });
        registerSettingsServices(registry, createBrowserPreferences(), createBrowserNotifications(account.id));
        const refreshMinutes = async () => {
          const credits = this.scope?.container.invokeFunction((accessor) => accessor.get(IAccountCredits));
          // A read already on its way may answer from before the choice.
          const pending = credits?.store.refreshing;
          await credits?.refresh();
          if (pending) await credits?.refresh();
        };
        registerBillingPreviewServices(registry, {
          read: dokod.account.settings,
          save: dokod.account.saveBillingPreview,
        }, refreshMinutes);
        registerPromptSuggestionsServices(registry, {
          read: dokod.account.settings,
          save: dokod.account.savePromptSuggestions,
          suggestPrompt: dokod.thread.suggestPrompt,
        });
        registerUnreadRecapServices(registry, {
          readSettings: dokod.account.settings,
          saveEnabled: dokod.account.saveUnreadRecap,
          read: dokod.assistant.unreadRecap,
          dismiss: dokod.assistant.dismissUnreadRecap,
        });
        const computers = registerComputerDirectoryServices(registry, {
          accountId: account.id,
          computer: dokod.computer,
          workRegion: () => workRegions.forNewComputer(),
        });
        const workRegions = registerWorkRegionServices(registry, { read: dokod.computer.workRegions }, computers);
        registerAgentManagementServices(registry, {
          computers,
          port: createWebAgentManagementPort(dokod.agentManage),
        });
        registry.registerInstance(IHandoffsApi, createHandoffsApi(dokod.assistant));
        registerDriveViewer(registry, dokod.drive, dokod.upload);
        registerAutomationSummaryCatalog(registry, dokod.automation);
        registerAssistantDocumentServices(registry, dokod, account.id);
        registerCustomMCPServices(registry, dokod);
        const companionSidebar = registerCompanionSidebarServices(registry);
        registerWebPreviewServices(registry, companionSidebar, account.id);
        registerAccountCreditsServices(registry, {
          accountId: account.id,
          port: { read: dokod.account.credits, readMachineMinutes: async (signal) => {
              const minutes = await dokod.account.machineMinutes(signal);
              return minutes.enforced ? minutes : null;
            }, readMachineMinutesUsage: async (signal) => {
              const { enforced } = await dokod.account.machineMinutes(signal);
              return enforced ? dokod.account.machineMinutesUsage(signal, localTimeZone()) : null;
            }, readTokenUsage: (days, signal) => dokod.account.tokenUsage({ days, timeZone: localTimeZone() }, signal),
            readTokenOverview: signal => dokod.account.getTokenUsageOverview(
              AbortSignal.any([signal, AbortSignal.timeout(20_000)]), { query: { days: 7 } }),
            readPlans: dokod.account.plans, claimLoginReward: claimLoginCredits,
            resumeBlockedInputs: dokod.agentExecute.resumeBlockedInputs },
          computers: {
            memoryMib: () => computers.store.directory.computers
              .filter(computer => isCloudComputer(computer.kind) && computer.status === "ready")
              .map(computer => computer.memoryMib ?? 0),
            subscribe: changed => subscribe(computers.store.directory, changed),
          },
          visibility: createBrowserCreditsVisibility(),
          notices: createBrowserCreditsNotices(),
        });
        this.scope = {
          account, dokod,
          container: this.root.createChild(registry.makeCollection()),
          lifetime: this.accountLifetime.signal,
        };
        const lifetime = this.scope.lifetime;
        watchCloudComputerAccess(dokod.account, lifetime);
        this.scope.container.invokeFunction((accessor) => {
          accessor.get(ISettings);
          if (readingOnePage) return;
          watchDrivePrewarm(dokod, accessor.get(IDriveItemSummaryCatalog), accessor.get(IDriveUploads), lifetime);
          void accessor.get(IAccountCredits).claimLoginReward();
        });
        this.hadAuthenticatedSession = true;
        this.store.phase = "ready";
      } catch (error) {
        if (signal.aborted) return;
        if (hasReason(error, "DESKTOP_UPGRADE_REQUIRED")) return this.requireUpgrade();
        const unauthenticated = isUnauthenticated(error);
        if (unauthenticated) signalTelemetry("identity", null);
        else signalTelemetry("failed", { stage: "start", error });
        if (!unauthenticated && !accountResolved) {
          clearSignedOutDraftKey();
        }
        // Any startup failure (UNAUTHENTICATED, transient 5xx/network error, or
        // config error) invalidates the speculative boot batch so a later retry
        // never pairs a fresh account read with stale pre-failure responses.
        clearBootApiPrefetchPool();
        if (unauthenticated) {
          clearLocalReadCache();
          resetUxGuidanceAccount();
          void invalidateAssistantLastScreenCache("auth");
        }
        this.store.error = unauthenticated
          ? (this.hadAuthenticatedSession ? errorMessage(error) : "")
          : errorMessage(error);
        this.store.phase = unauthenticated ? "signed-out" : "error";
      } finally {
        this.scheduleDesktopRecheck();
      }
    })();
    return this.running;
  }

  refresh(): Promise<void> {
    if (this.lifetime.signal.aborted || this.scope || this.store.signingOut)
      return Promise.resolve();
    if (this.store.phase === "loading" && this.running) return this.running;
    clearBootApiPrefetchPool();
    this.store.signingIn = false;
    this.running = null;
    this.store.phase = "loading";
    this.store.error = "";
    this.store.loginUrl = "";
    return this.start();
  }

  startLogin(): void {
    if (this.scope) return;
    this.beginLogin();
  }

  // An expired capability thread can re-enter login while its in-memory
  // drafts remain owned by the current Account until navigation completes.
  reauthenticate(): void {
    this.beginLogin();
  }

  private beginLogin(): void {
    if (
      this.lifetime.signal.aborted ||
      this.store.phase === "loading" ||
      this.store.signingIn ||
      this.store.signingOut ||
      !this.store.loginUrl
    )
      return;
    this.store.error = "";
    this.store.logoutError = "";
    this.store.signingIn = true;
    try {
      const destination = new URL(this.navigation.currentUrl());
      if (
        destination.origin !== this.store.publicOrigin ||
        destination.username ||
        destination.password
      )
        throw new Error(t("common.auth.originNotSupported", { origin: this.store.publicOrigin }));
      if (!isWorkbenchPathname(destination.pathname))
        throw new Error(t("common.auth.workbenchOnly"));
      let decodedPathname: string;
      try {
        decodedPathname = decodeURIComponent(destination.pathname);
      } catch {
        throw new Error(t("common.auth.invalidReturnPath"));
      }
      if (
        destination.pathname.includes("//") ||
        /%(?:2f|5c)/iu.test(destination.pathname) ||
        /[\p{Cc}\\%]/u.test(decodedPathname)
      )
        throw new Error(t("common.auth.invalidReturnPath"));
      destination.pathname = stripWorkbenchPrefix(destination.pathname);
      let login: string;
      try {
        login = accountSignInUrl(this.store.loginUrl, destination.href, new URL(this.store.loginUrl).origin);
      } catch {
        throw new Error(t("common.auth.invalidLoginEntry"));
      }
      if (this.store.phase === "signed-out") {
        markSignedOutSignInReveal();
      }
      this.navigation.assign(login);
    } catch (error) {
      this.store.error = errorMessage(error);
      this.store.signingIn = false;
    }
  }

  logout(): Promise<void> {
    if (this.lifetime.signal.aborted || !this.scope) return Promise.resolve();
    if (this.logoutOperation) return this.logoutOperation.promise;
    const scope = this.scope;
    scope.container
      .invokeFunction((accessor) => accessor.get(IAccountProfile))
      .cancel();
    const operation = {
      controller: new AbortController(),
      promise: Promise.resolve(),
    };
    this.logoutOperation = operation;
    this.store.signingOut = true;
    this.store.logoutError = "";
    this.store.error = "";
    operation.promise = (async () => {
      try {
        await this.identity.logout(operation.controller.signal);
        if (this.lifetime.signal.aborted || this.scope !== scope) return;
        clearBootApiPrefetchPool();
        clearLocalReadCache();
        resetUxGuidanceAccount();
        clearSignedOutDraftKey();
        this.hadAuthenticatedSession = false;
        signalTelemetry("identity", null);
        this.store.phase = "signed-out";
        this.store.error = "";
        this.retireAccount();
        const current = new URL(this.navigation.currentUrl());
        const isDesktop =
          isDesktopShell() ||
          Boolean(desktopAuthBridge() || desktopWindowChromeBridge());
        const destination = new URL(isDesktop ? workbenchBase : "/", current);
        this.navigation.replace(destination.href);
      } catch (error) {
        if (!this.lifetime.signal.aborted && this.scope === scope)
          this.store.logoutError = errorMessage(error);
      } finally {
        if (this.logoutOperation === operation) {
          this.logoutOperation = null;
          if (!this.lifetime.signal.aborted) this.store.signingOut = false;
        }
      }
    })();
    return operation.promise;
  }

  private retireAccount(): void {
    suspendLocalReadCache();
    resetUxGuidanceAccount();
    clearBootApiPrefetchPool();
    const scope = this.scope;
    this.scope = null;
    this.accountLifetime?.abort();
    this.accountLifetime = null;
    scope?.container.dispose();
  }

  dispose(): void {
    if (this.lifetime.signal.aborted) return;
    this.lifetime.abort();
    this.startup.abort();
    this.logoutOperation?.controller.abort();
    this.stopWatchingReturn();
    clearTimeout(this.desktopRecheck);
    this.retireAccount();
  }
}

function hasReason(error: unknown, reason: string): boolean {
  return !!error && typeof error === "object" && "reason" in error && error.reason === reason;
}

function isUnauthenticated(error: unknown): boolean {
  return hasReason(error, "UNAUTHENTICATED");
}

const SIGNED_OUT_DRAFT_KEY = "dokod.assistant.signed-out-draft";
const SIGNED_OUT_LIGHT_TRIAL_KEY = "dokod.assistant.signed-out-light-trial";
const SIGNED_OUT_SIGN_IN_REVEAL_KEY = "dokod.workbench.signed-out-sign-in-reveal";

function markSignedOutSignInReveal(): void {
  try {
    sessionStorage.setItem(
      SIGNED_OUT_SIGN_IN_REVEAL_KEY,
      JSON.stringify({ savedAt: Date.now() }),
    );
  } catch {
    // Ignore storage restrictions.
  }
}

function clearSignedOutDraftKey(): void {
  try {
    sessionStorage.removeItem(SIGNED_OUT_DRAFT_KEY);
    sessionStorage.removeItem(SIGNED_OUT_LIGHT_TRIAL_KEY);
    sessionStorage.removeItem(SIGNED_OUT_SIGN_IN_REVEAL_KEY);
  } catch {
    // Ignore storage restrictions.
  }
}

function syncSignedOutRecord(
  key: string,
  isValid: (record: Record<string, unknown>) => boolean,
  accountId?: string,
): void {
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return;
    const d = JSON.parse(raw) as Record<string, unknown> | null;
    const age = Date.now() - (typeof d?.savedAt === "number" ? d.savedAt : NaN);
    const cur =
      d?.accountId === undefined
        ? undefined
        : typeof d.accountId === "string" && d.accountId.trim()
          ? d.accountId.trim()
          : null;
    if (!d || !isValid(d) || cur === null || !(age <= 9e5 && age >= -6e4)) {
      sessionStorage.removeItem(key);
      return;
    }
    if (!accountId) {
      if (cur) sessionStorage.removeItem(key);
      return;
    }
    const owner = accountId.trim();
    if (!owner || (cur && cur !== owner)) {
      sessionStorage.removeItem(key);
      return;
    }
    if (!cur) {
      sessionStorage.setItem(key, JSON.stringify({ ...d, accountId: owner }));
    }
  } catch {
    try {
      sessionStorage.removeItem(key);
    } catch {
      // Ignore storage restrictions.
    }
  }
}

function syncSignedOutDraft(accountId?: string): void {
  syncSignedOutRecord(
    SIGNED_OUT_DRAFT_KEY,
    (d) => typeof d.text === "string" && Boolean(d.text.trim()),
    accountId,
  );
  syncSignedOutRecord(
    SIGNED_OUT_LIGHT_TRIAL_KEY,
    (d) => Array.isArray(d.turns) && d.turns.length > 0,
    accountId,
  );
}
