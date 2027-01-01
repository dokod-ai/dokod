import { createTelegramClient } from "./telegram.js";
import { createSlackClient } from "./slack.js";
import { createDiscordClient } from "./discord.js";
import { createFeishuClient } from "./feishu.js";
import { createChannelGroupsClient } from "./groups.js";
import type { DokodTransport } from "../transport/client.js";
import type { Schemas } from "../transport/http.generated.js";

export type TelegramWebhookStatus =
  | "configured"
  | "unset"
  | "other_connection"
  | "external"
  | "unknown";

export interface TelegramBotDiagnostics {
  canReadAllGroupMessages: boolean;
  canJoinGroups: boolean;
  hasTopicsEnabled: boolean;
  webhookStatus: TelegramWebhookStatus;
  pendingUpdateCount: number;
  deliveryFailing: boolean;
}

export interface DiscordBotDiagnostics {
  /** Without the Message Content Intent the bot reads no message text; updateUrl opens the bot settings. */
  messageContentIntent: boolean;
  /** A gateway replica holds a live connection for this bot. */
  gatewayConnected: boolean;
  /** Servers the bot is in; zero means the owner still needs to invite it before they can DM it. */
  guildCount: number;
  inviteUrl: string;
}

export interface ChannelConnectionPermissions {
  connectionId: string;
  channel: string;
  missingScopes: string[];
  /** Platform events the app is not subscribed to; updateUrl adds them once the owner confirms. */
  missingEvents?: string[];
  updateUrl: string;
  /** A personal Slack App whose Home tab is off; its current manifest turns it on. */
  slackHomeTabDisabled?: boolean;
  telegram?: TelegramBotDiagnostics;
  discord?: DiscordBotDiagnostics;
}

export interface TelegramBotSettings {
  /** True turns privacy mode off: the bot then receives every message of its groups. */
  readonly canReadAllGroupMessages?: boolean;
  readonly canJoinGroups?: boolean;
  readonly hasTopicsEnabled?: boolean;
}

function decodeTelegramWebhookStatus(raw: string | undefined): TelegramWebhookStatus {
  if (raw === "configured" || raw === "unset" || raw === "other_connection" || raw === "external") {
    return raw;
  }
  return "unknown";
}

function decodePermissions(
  data: Schemas["dokod.v1.ChannelConnectionPermissions"],
  id: string,
): ChannelConnectionPermissions {
  const telegram: TelegramBotDiagnostics | undefined = data.telegram
    ? {
        canReadAllGroupMessages: Boolean(data.telegram.canReadAllGroupMessages),
        canJoinGroups: Boolean(data.telegram.canJoinGroups),
        hasTopicsEnabled: Boolean(data.telegram.hasTopicsEnabled),
        webhookStatus: decodeTelegramWebhookStatus(data.telegram.webhookStatus),
        pendingUpdateCount: Math.max(0, data.telegram.pendingUpdateCount ?? 0),
        deliveryFailing: Boolean(data.telegram.deliveryFailing),
      }
    : undefined;
  const discord: DiscordBotDiagnostics | undefined = data.discord
    ? {
        messageContentIntent: Boolean(data.discord.messageContentIntent),
        gatewayConnected: Boolean(data.discord.gatewayConnected),
        guildCount: data.discord.guildCount ?? 0,
        inviteUrl: data.discord.inviteUrl ?? "",
      }
    : undefined;
  return {
    connectionId: data.connectionId ?? id,
    channel: data.channel ?? "",
    missingScopes: [...(data.missingScopes ?? [])],
    ...(data.missingEvents?.length ? { missingEvents: [...data.missingEvents] } : {}),
    updateUrl: data.updateUrl ?? "",
    ...(data.slackHomeTabDisabled ? { slackHomeTabDisabled: true } : {}),
    ...(telegram ? { telegram } : {}),
    ...(discord ? { discord } : {}),
  };
}

export function createChannelClient(transport: DokodTransport<"channel">) {
  const { api } = transport;
  return {
    groups: createChannelGroupsClient(transport),
    feishu: createFeishuClient(transport),
    slack: createSlackClient(transport),
    telegram: createTelegramClient(transport),
    discord: createDiscordClient(transport),
    async disconnect(id: string, signal: AbortSignal) {
      await api.deleteChannelConnection(signal, { path: { connectionId: id }, timeoutMs: 15_000 });
    },
    async permissions(
      id: string,
      signal: AbortSignal,
      options?: { refresh?: boolean },
    ): Promise<ChannelConnectionPermissions> {
      const data = await api.getChannelConnectionPermissions(signal, {
        path: { connectionId: id },
        query: options?.refresh ? { refresh: true } : undefined,
      });
      return decodePermissions(data, id);
    },
    /** Changes the given Telegram bot settings and returns a fresh check; the others stay as they are. */
    async updateTelegramSettings(
      id: string,
      settings: TelegramBotSettings,
      signal: AbortSignal,
    ): Promise<ChannelConnectionPermissions> {
      const data = await api.updateTelegramBotSettings(signal, {
        path: { connectionId: id },
        body: settings,
      });
      return decodePermissions(data, id);
    },
  };
}
