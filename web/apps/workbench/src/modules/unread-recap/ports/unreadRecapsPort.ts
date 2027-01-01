import type { AccountSettings, UnreadRecap } from "@dokod/sdk";

export type UnreadRecapSettings = Pick<AccountSettings, "unreadRecapEnabled">;

export interface UnreadRecapsPort {
  readSettings(signal: AbortSignal): Promise<UnreadRecapSettings>;
  saveEnabled(enabled: boolean, signal: AbortSignal): Promise<UnreadRecapSettings>;
  read(routerConversationId: string, signal: AbortSignal): Promise<UnreadRecap | null>;
  dismiss(routerConversationId: string, throughOrdinal: number, signal: AbortSignal): Promise<void>;
}
