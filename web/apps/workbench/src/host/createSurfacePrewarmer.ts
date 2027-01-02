import type { AccountScope } from "../app/runtime";
import type { createAgentWorkbenchScope } from "../modules/agent/composition";
import type { WorkbenchSurface } from "../modules/agent/contract";
import { loadTaskDetailDrawers } from "../modules/assistant/presentation";
import { IAssistantRouterProfile, IAssistantService } from "../modules/assistant/contract";
import { preloadCommandPaletteModal } from "../modules/command-palette/presentation";
import { IComputers } from "../modules/computers/contract";
import { ICustomMCP } from "../modules/custom-mcp/contract";
import { loadSettingsDialog } from "../modules/settings/presentation";
import { preloadI18nNamespaces } from "../i18n";
import { prefetchAssistantLastScreenPreview } from "../shared/assistantLastScreenCache";
import {
  hasValidSubpageAssistantHomePrefetch,
  hasValidSubpageAutomationsListPrefetch,
  hasValidSubpageDriveRootPrefetch,
  invalidateSubpagePrewarm,
  prefetchSubpageAssistantHome,
  prefetchSubpageAutomationsList,
  prefetchSubpageDriveRoot,
} from "../shared/bootPrefetch";
import { preloadInlineCards } from "../shared/chat/lazyInlineCard";
import { observeUserTypingActivity } from "../shared/idlePreloadQueue";
import { WorkbenchSurfacePrewarmer } from "../shared/workbenchSurfacePrewarm";
import type { AssistantScope } from "./assistant-scope";
import { preloadSurfaceChunk } from "./surfacePreload";

/**
 * Describes how each surface warms up while idle or on intent. Loaded after the first screen, so none of it weighs on
 * the shell.
 */
export function createSurfacePrewarmer({
  accountScope,
  workbenchScope,
  assistant,
  initialSurface,
}: {
  accountScope: AccountScope;
  workbenchScope: ReturnType<typeof createAgentWorkbenchScope>;
  assistant: AssistantScope;
  initialSurface: WorkbenchSurface;
}): WorkbenchSurfacePrewarmer {
  const accountId = accountScope.account.id;
  const dokod = accountScope.dokod;
  const computers = workbenchScope.container.invokeFunction((accessor) => accessor.get(IComputers));
  const computerDirectory = workbenchScope.service.computers;
  const directoryReady = () =>
    computerDirectory.store.directory.phase === "ready" &&
    !computerDirectory.store.directory.refreshing &&
    !computerDirectory.store.directory.error;
  const customMCP = workbenchScope.container.invokeFunction((accessor) => accessor.get(ICustomMCP));
  const management = workbenchScope.service.management;
  const routerProfile = accountScope.container.invokeFunction((accessor) =>
    accessor.get(IAssistantRouterProfile),
  );
  const routerProfileReady = () =>
    routerProfile.store.phase === "ready" && !routerProfile.store.error;
  const chunkLoadedSurfaces = new Set<WorkbenchSurface>();
  let workspacesPrewarmed = false;
  let agentSourceCatalogReady = false;
  let homeLocalDraftSkipped = false;
  const preloadChunk = async (surface: WorkbenchSurface): Promise<boolean> => {
    if (chunkLoadedSurfaces.has(surface)) return true;
    try {
      await preloadSurfaceChunk(surface);
      if (!accountScope.lifetime.aborted) {
        chunkLoadedSurfaces.add(surface);
        return true;
      }
      return false;
    } catch {
      return false;
    }
  };
  const typingActivity = observeUserTypingActivity({ quietWindowMs: 800 });
  return new WorkbenchSurfacePrewarmer({
    accountId,
    initialSurface,
    preloadOverlays: () => Promise.all([
      loadTaskDetailDrawers(),
      preloadCommandPaletteModal(),
      preloadInlineCards(),
      loadSettingsDialog(),
      // A toast keeps the text it was shown with, so its dictionary has to load before it.
      preloadI18nNamespaces(),
    ]),
    signal: accountScope.lifetime,
    getDeferDelayMs: () => typingActivity.getDeferDelayMs(),
    isSurfaceWarm: (surface) => {
      if (!chunkLoadedSurfaces.has(surface)) return false;
      switch (surface) {
        case "home": {
          const assistantSvc = assistant.current?.invokeFunction((accessor) =>
            accessor.get(IAssistantService),
          );
          return Boolean(
            assistantSvc?.store.homeReady ||
              homeLocalDraftSkipped ||
              hasValidSubpageAssistantHomePrefetch(dokod, accountId),
          );
        }
        case "workspaces":
          return workspacesPrewarmed && directoryReady();
        case "computers":
          return (
            agentSourceCatalogReady &&
            management.store.directory.phase === "ready" &&
            !management.store.directory.error &&
            routerProfileReady()
          );
        case "connectors":
          return (
            computers.store.accountConnectors.phase === "ready" &&
            computers.store.directory.phase === "ready" &&
            customMCP.store.phase === "ready"
          );
        case "channels": {
          const assistantSvc = assistant.current?.invokeFunction((accessor) =>
            accessor.get(IAssistantService),
          );
          return Boolean(assistantSvc?.store.agent);
        }
        case "usage":
          return true;
        case "assets":
          return hasValidSubpageDriveRootPrefetch(dokod, accountId);
        case "automations":
          return hasValidSubpageAutomationsListPrefetch(dokod, accountId);
      }
    },
    prewarmSurface: async (surface) => {
      if (accountScope.lifetime.aborted) return false;
      const chunkPromise = preloadChunk(surface);
      switch (surface) {
        case "home": {
          const assistantSvc = assistant.current?.invokeFunction((accessor) =>
            accessor.get(IAssistantService),
          );
          if (assistantSvc?.store.homeReady) {
            return chunkPromise;
          }
          const homePrefetch = prefetchSubpageAssistantHome(dokod, accountId, {
            signal: accountScope.lifetime,
          });
          if (homePrefetch.skippedReason === "local_draft") {
            homeLocalDraftSkipped = true;
          }
          const previewPrefetch = prefetchAssistantLastScreenPreview(accountId).catch(
            () => undefined,
          );
          const [chunkOk] = await Promise.all([
            chunkPromise,
            homePrefetch.promise,
            previewPrefetch,
          ]);
          return (
            chunkOk &&
            !accountScope.lifetime.aborted &&
            Boolean(
              homeLocalDraftSkipped ||
                hasValidSubpageAssistantHomePrefetch(dokod, accountId),
            )
          );
        }
        case "workspaces": {
          const [chunkOk] = await Promise.all([
            chunkPromise,
            computerDirectory.load(),
          ]);
          const dataOk = !accountScope.lifetime.aborted && directoryReady();
          if (dataOk) {
            workspacesPrewarmed = true;
          }
          return chunkOk && dataOk;
        }
        case "computers": {
          const routerProfileWarm = routerProfileReady()
            ? Promise.resolve(true)
            : routerProfile.refresh({ silent: true }).then(
                () => !accountScope.lifetime.aborted && routerProfileReady(),
                () => false,
              );
          const [chunkOk, directoryOk, sourcesOk, routerProfileOk] = await Promise.all([
            chunkPromise,
            management.start().then(
              () =>
                !accountScope.lifetime.aborted &&
                management.store.directory.phase === "ready" &&
                !management.store.directory.error,
              () => false,
            ),
            management.refreshSourceCatalog({ force: false }).then(
              () => !accountScope.lifetime.aborted,
              () => false,
            ),
            routerProfileWarm,
          ]);
          if (!accountScope.lifetime.aborted && directoryReady()) {
            workspacesPrewarmed = true;
          }
          if (sourcesOk) {
            agentSourceCatalogReady = true;
          }
          return chunkOk && directoryOk && sourcesOk && routerProfileOk;
        }
        case "connectors": {
          const [chunkOk] = await Promise.all([
            chunkPromise,
            computers.openConnectors().catch(() => undefined),
            customMCP.loadServers().catch(() => undefined),
          ]);
          return (
            chunkOk &&
            !accountScope.lifetime.aborted &&
            computers.store.accountConnectors.phase === "ready" &&
            computers.store.directory.phase === "ready" &&
            customMCP.store.phase === "ready"
          );
        }
        case "channels": {
          const assistantSvc = assistant
            .open()
            .invokeFunction((accessor) => accessor.get(IAssistantService));
          const bindings = assistantSvc.store.agent
            ? Promise.resolve()
            : assistantSvc.refreshBindings().catch(() => undefined);
          const [chunkOk] = await Promise.all([chunkPromise, bindings]);
          return (
            chunkOk &&
            !accountScope.lifetime.aborted &&
            Boolean(assistantSvc.store.agent)
          );
        }
        case "usage":
          return chunkPromise;
        case "assets": {
          const drivePrefetch = prefetchSubpageDriveRoot(dokod, accountId, {
            signal: accountScope.lifetime,
          });
          const [chunkOk] = await Promise.all([chunkPromise, drivePrefetch.promise]);
          return (
            chunkOk &&
            !accountScope.lifetime.aborted &&
            hasValidSubpageDriveRootPrefetch(dokod, accountId)
          );
        }
        case "automations": {
          const automationsPrefetch = prefetchSubpageAutomationsList(dokod, accountId, {
            signal: accountScope.lifetime,
          });
          const [chunkOk] = await Promise.all([
            chunkPromise,
            automationsPrefetch.promise,
          ]);
          return (
            chunkOk &&
            !accountScope.lifetime.aborted &&
            hasValidSubpageAutomationsListPrefetch(dokod, accountId)
          );
        }
      }
    },
    onDispose: () => {
      typingActivity.dispose();
      invalidateSubpagePrewarm(dokod);
    },
  });
}
