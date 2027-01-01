import { preloadUsagePage } from "../modules/account-credits/presentation";
import type { WorkbenchSurface } from "../modules/agent/contract";
import { preloadableLazy, retryDynamicImport } from "../shared/preloadableLazy";
import { preloadComputersPage, preloadConnectorsPage } from "../modules/computers/presentation";
import { preloadAssistantChannelsPage, preloadAssistantPage } from "../modules/assistant/pageEntries";
import { preloadAutomationsPage } from "../modules/automations/presentation";
import type { registerAutomationServices } from "../modules/automations/pageComposition";
import { preloadDrivePage } from "../modules/drive/presentation";
import type { registerDrivePage } from "../modules/drive/pageComposition";
import { preloadWorkspacesPage } from "../modules/workspaces/presentation";

const workbenchLazy = preloadableLazy(() =>
  import("../Workbench").then(({ Workbench }) => ({ default: Workbench })),
  "workbench",
);

export const LazyWorkbench = workbenchLazy.Component;

export function preloadWorkbench(): Promise<void> {
  return workbenchLazy.preload();
}

type DriveCompositionModule = { readonly registerDrivePage: typeof registerDrivePage };
type AutomationsCompositionModule = {
  readonly registerAutomationServices: typeof registerAutomationServices;
};

let resolvedDriveComposition: DriveCompositionModule | null = null;
let pendingDriveComposition: Promise<DriveCompositionModule> | null = null;

let resolvedAutomationsComposition: AutomationsCompositionModule | null = null;
let pendingAutomationsComposition: Promise<AutomationsCompositionModule> | null = null;

export function getPreloadedDriveComposition(): DriveCompositionModule | null {
  return resolvedDriveComposition;
}

export function loadDriveComposition(): Promise<DriveCompositionModule> {
  if (resolvedDriveComposition) return Promise.resolve(resolvedDriveComposition);
  if (!pendingDriveComposition) {
    pendingDriveComposition = retryDynamicImport(() => import("../modules/drive/pageComposition")).then(
      (mod) => {
        resolvedDriveComposition = mod;
        return mod;
      },
      (error) => {
        pendingDriveComposition = null;
        throw error;
      },
    );
  }
  return pendingDriveComposition;
}

export function getPreloadedAutomationsComposition(): AutomationsCompositionModule | null {
  return resolvedAutomationsComposition;
}

export function loadAutomationsComposition(): Promise<AutomationsCompositionModule> {
  if (resolvedAutomationsComposition) return Promise.resolve(resolvedAutomationsComposition);
  if (!pendingAutomationsComposition) {
    pendingAutomationsComposition = retryDynamicImport(() =>
      import("../modules/automations/pageComposition"),
    ).then(
      (mod) => {
        resolvedAutomationsComposition = mod;
        return mod;
      },
      (error) => {
        pendingAutomationsComposition = null;
        throw error;
      },
    );
  }
  return pendingAutomationsComposition;
}

/**
 * Preloads strictly JS/CSS chunks for a target surface (never opens DI scopes,
 * never runs business APIs, and never wakes sandboxes). Returns a Promise that
 * rejects on load failure so callers can release deduplication markers.
 */
export function preloadSurfaceChunk(surface: WorkbenchSurface): Promise<void> {
  switch (surface) {
    case "home":
      return preloadAssistantPage();
    case "usage":
      return preloadUsagePage();
    case "assets":
      return Promise.all([
        preloadDrivePage(),
        loadDriveComposition(),
      ]).then(() => undefined);
    case "automations":
      return Promise.all([
        preloadAutomationsPage(),
        loadAutomationsComposition(),
      ]).then(() => undefined);
    case "connectors":
      return preloadConnectorsPage();
    case "computers":
      return preloadComputersPage();
    case "workspaces":
      return preloadWorkspacesPage();
    case "channels":
      return preloadAssistantChannelsPage();
  }
}
