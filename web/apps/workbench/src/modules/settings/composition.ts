import { SyncDescriptor, type ServiceRegistry } from "@dokod/infra/di";
import { ISettings } from "./contract";
import { SettingsService } from "./application/settingsService";
import type { PreferencesPort } from "./ports/preferencesPort";
import type { DesktopNotificationsPort } from "./ports/desktopNotificationsPort";
import { createBrowserPreferences } from "./infrastructure/web/browserPreferences";
import { BrowserNotifications } from "./infrastructure/web/browserNotifications";

export function createBrowserNotifications(accountId: string): DesktopNotificationsPort {
  return new BrowserNotifications(accountId);
}

export { createBrowserPreferences };

export function createSignedOutSettings() {
  return new SettingsService(createBrowserPreferences(), createBrowserNotifications(""));
}

export function registerSettingsServices(registry: ServiceRegistry, port: PreferencesPort, notifications: DesktopNotificationsPort): void {
  registry.register(ISettings, new SyncDescriptor(SettingsService, [port, notifications]));
}
