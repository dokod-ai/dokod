import type { DesktopNotificationsPort } from "../ports/desktopNotificationsPort";
import { proxy } from "valtio/vanilla";
import {
  invalidateAssistantLastScreenCache,
} from "../../../shared/assistantLastScreenCache";
import { desktopCacheClear } from "../../../shared/desktopShell";
import {
  resolveSettingsSection,
  type Preferences,
  type SettingsSection,
  type SettingsService as SettingsContract,
} from "../contract";
import {
  CURRENT_NAVIGATION_VERSION,
  GENERAL_PREFERENCES_STORAGE_KEY,
  defaultPreferences,
  normalizeNavigationPreferences,
} from "../domain/preferences";
import type { PreferencesPort } from "../ports/preferencesPort";

const LAST_SETTINGS_SECTION_KEY = "dokod.settings.lastSection";
const GENERAL_SETTINGS_STORAGE_KEY = GENERAL_PREFERENCES_STORAGE_KEY;
/** Kept on this device for every account, across sign-outs and updates. */
const DEVELOPER_UNLOCKED_KEY = "dokod.settings.developerUnlocked";
const DEVELOPER_UNLOCK_TAPS = 5;
const DEVELOPER_UNLOCK_INTERVAL_MS = 1200;

function initialSettingsSection(current: SettingsSection): SettingsSection {
  try {
    const saved = window.localStorage.getItem(LAST_SETTINGS_SECTION_KEY);
    if (saved === null) return "general";
    const resolved = resolveSettingsSection(saved);
    return isRememberedSection(resolved) ? resolved : "general";
  } catch {
    return isRememberedSection(current) ? current : "general";
  }
}

/** Settings reopens at the last section, except the hidden one. */
const isRememberedSection = (section: SettingsSection) => section !== "developer";

function readDeveloperUnlocked(): boolean {
  try {
    return window.localStorage.getItem(DEVELOPER_UNLOCKED_KEY) === "1";
  } catch {
    return false;
  }
}

function writeLastSettingsSection(section: SettingsSection): void {
  if (!isRememberedSection(section)) return;
  try {
    window.localStorage.setItem(LAST_SETTINGS_SECTION_KEY, section);
  } catch {
    // Ignore storage failures.
  }
}

export class SettingsService implements SettingsContract {
  declare readonly _serviceBrand: undefined;
  private readonly state = proxy<{
    open: boolean;
    section: SettingsSection;
    developerUnlocked: boolean;
    ready: boolean;
    error: string;
    preferences: Preferences;
  }>({
    open: false,
    section: "general",
    developerUnlocked: false,
    ready: false,
    error: "",
    preferences: {
      ...defaultPreferences,
      navigation: {
        sidebar: [...defaultPreferences.navigation.sidebar],
        accountMenu: [...defaultPreferences.navigation.accountMenu],
      },
    },
  });
  readonly store: SettingsContract["store"] = this.state;
  private disposed = false;
  private titleTapCount = 0;
  private lastTitleTapAt = 0;
  private readonly handleStorage = (event: StorageEvent) => {
    if (this.disposed || event.key !== GENERAL_SETTINGS_STORAGE_KEY) return;
    try {
      const latest = this.port.read();
      this.port.apply(latest);
      this.state.preferences = latest;
    } catch {
      // Ignore malformed cross-tab storage payloads.
    }
  };
  readonly notifications: DesktopNotificationsPort;
  private readonly port: PreferencesPort;
  constructor(port: PreferencesPort, notifications: DesktopNotificationsPort) {
    this.port = port;
    this.notifications = notifications;
    this.load();
    if (typeof window !== "undefined") {
      window.addEventListener("storage", this.handleStorage);
    }
  }
  private resetTitleTap(): void {
    this.titleTapCount = 0;
    this.lastTitleTapAt = 0;
  }
  setOpen(open: boolean, target?: SettingsSection): void {
    if (this.disposed) return;
    if (open && this.state.open && target === undefined) return;
    this.state.open = open;
    this.resetTitleTap();
    if (!open) {
      // Keep the active tab stable during the dialog exit animation so closing
      // Developer settings does not swap tabs or mount/fetch other sections mid-close.
      return;
    }
    if (target !== undefined) {
      const resolved = resolveSettingsSection(target);
      this.state.developerUnlocked = resolved === "developer" || readDeveloperUnlocked();
      this.setSection(resolved);
      return;
    }
    this.state.developerUnlocked = readDeveloperUnlocked();
    this.state.section = initialSettingsSection(this.state.section);
  }
  setSection(section: SettingsSection): void {
    if (this.disposed) return;
    const resolved = resolveSettingsSection(section);
    const next = resolved === "developer" && (!this.state.open || !this.state.developerUnlocked) ? "general" : resolved;
    this.state.section = next;
    writeLastSettingsSection(next);
  }
  tapTitle(): boolean {
    if (this.disposed || !this.state.open || this.state.developerUnlocked) return false;
    const now = Date.now();
    if (this.titleTapCount > 0 && now - this.lastTitleTapAt > DEVELOPER_UNLOCK_INTERVAL_MS) {
      this.titleTapCount = 0;
    }
    this.titleTapCount += 1;
    this.lastTitleTapAt = now;
    if (this.titleTapCount >= DEVELOPER_UNLOCK_TAPS) {
      this.state.developerUnlocked = true;
      try {
        window.localStorage.setItem(DEVELOPER_UNLOCKED_KEY, "1");
      } catch {
        // Ignore storage failures.
      }
      this.resetTitleTap();
      this.state.section = "developer";
      return true;
    }
    return false;
  }
  load(): void {
    if (this.disposed) return;
    try {
      const preferences = this.port.read();
      this.port.apply(preferences);
      this.state.preferences = preferences;
      this.state.ready = true;
      this.state.error = "";
    } catch {
      this.state.error = "settings.errors.readFailed";
    }
  }
  update<Key extends keyof Preferences>(key: Key, value: Preferences[Key]): void {
    if (this.disposed || !this.state.ready) return;
    // Merge onto the latest persisted preferences so an older tab changing another setting
    // (e.g. theme) can never overwrite a setting changed in another tab.
    let base: Preferences = this.state.preferences;
    try {
      base = this.port.read();
    } catch {
      base = this.state.preferences;
    }
    const draft = {
      ...base,
      [key]: value,
      ...(key === "navigation"
        ? { navigationCustomized: true, navigationVersion: CURRENT_NAVIGATION_VERSION }
        : {}),
    };
    const preferences: Preferences =
      key === "navigation"
        ? {
            ...draft,
            navigation: normalizeNavigationPreferences(draft.navigation),
          }
        : draft;
    try {
      this.port.save(preferences);
      this.port.apply(preferences);
      this.state.preferences = preferences;
      this.state.error = "";
    } catch {
      this.state.error = "settings.errors.saveFailed";
    }
  }
  clearAssistantLastScreenCache(): Promise<boolean> {
    if (this.disposed) return Promise.resolve(false);
    return invalidateAssistantLastScreenCache("clear");
  }
  async clearDesktopCache(): Promise<boolean> {
    if (this.disposed) return false;
    return (await desktopCacheClear()?.()) === true;
  }
  dispose(): void {
    this.disposed = true;
    this.notifications.dispose();
    if (typeof window !== "undefined") {
      window.removeEventListener("storage", this.handleStorage);
    }
    this.state.open = false;
    this.state.developerUnlocked = false;
    this.resetTitleTap();
  }
}
