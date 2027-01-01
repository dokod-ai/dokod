import type { DesktopNotifications } from "../contract";

export interface DesktopNotificationsPort extends DesktopNotifications {
  dispose(): void;
}
