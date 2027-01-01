import type { AuthorizationReturnTarget } from "@dokod/sdk";
import { createDecorator } from "@dokod/infra/di";
import type { Preferences } from "./domain/preferences";
export type {
  ComposerTrigger,
  NavigationPreferences,
  NavigationSidebarRegion,
  NavigationSurface,
  Preferences,
} from "./domain/preferences";
export {
  GENERAL_PREFERENCES_STORAGE_KEY,
  agentNavigationSurfaces,
  allNavigationSurfaces,
  composerTriggers,
  defaultNavigationPreferences,
  isHomeOutputsTabVisible,
  isSidebarLockedNavigationSurface,
  mergeVisibleSidebarOrder,
  navigationSurfaceRegion,
  partitionSidebarSurfaces,
  placeNavigationSurface,
  reorderNavigationList,
  sidebarLockedNavigationSurfaces,
} from "./domain/preferences";

export type SettingsSection =
  | "general"
  | "features"
  | "appearance"
  | "shortcuts"
  | "faq"
  | "developer";

export function resolveSettingsSection(raw: string | null | undefined): SettingsSection {
  const normalized = raw?.trim().toLowerCase();
  if (normalized === "features") return "features";
  if (normalized === "appearance") return "appearance";
  if (normalized === "shortcuts") return "shortcuts";
  if (normalized === "faq") return "faq";
  if (normalized === "developer") return "developer";
  return "general";
}

export interface NotificationReceipts {
  /** Record a visible event without raising a desktop notification. */
  muted?: boolean;
  /** Skip if the other representation of this event has already been delivered. */
  relatedTags?: readonly string[];
  recordTags?: readonly string[];
}

export interface DesktopNotifications {
  readonly store: {
    readonly permission: NotificationPermission | "unsupported";
    readonly enabled: boolean;
    readonly preferred: boolean;
    readonly requesting: boolean;
    readonly error: "saveFailed" | "readFailed" | "permissionFailed" | "";
  };
  readonly settingsUrl: string | null;
  setEnabled(enabled: boolean): Promise<void>;
  show(tag: string, title: string, body: string, open: () => void, signal: AbortSignal, receipts?: NotificationReceipts): void;
}

export interface SettingsService {
  readonly notifications: DesktopNotifications;
  readonly _serviceBrand: undefined;
  readonly store: {
    readonly open: boolean;
    readonly section: SettingsSection;
    readonly developerUnlocked: boolean;
    readonly ready: boolean;
    readonly error: string;
    readonly preferences: Preferences;
  };
  setOpen(open: boolean, target?: SettingsSection): void;
  setSection(section: SettingsSection): void;
  tapTitle(): boolean;
  load(): void;
  update<Key extends keyof Preferences>(key: Key, value: Preferences[Key]): void;
  clearAssistantLastScreenCache(): Promise<boolean>;
  /** Clears the page files the Mac app stores; only offered where `desktopCacheClear` is available. */
  clearDesktopCache(): Promise<boolean>;
}
export const ISettings = createDecorator<SettingsService>("dokod-settings");

export type GitHubCallbackStatus = "running" | "ok" | "error" | "info";

export interface SettingsGitHubCallback {
  readonly _serviceBrand: undefined;
  readonly store: {
    readonly status: GitHubCallbackStatus;
    readonly message: string;
    /** Where the authorization started, known once it completes. */
    readonly returnTarget: AuthorizationReturnTarget;
  };
  start(): void;
}
export const ISettingsGitHubCallback = createDecorator<SettingsGitHubCallback>("settings-github-callback");
