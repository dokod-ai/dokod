import type { DokodTransport } from "../transport/client.js";
import { DokodClientError } from "../transport/errors.js";

export interface ChannelGroup {
  groupId: string;
  name: string;
  allowSend: boolean;
  available: boolean;
}
export interface ChannelGroups {
  groups: ChannelGroup[];
  discoveryCommand: string;
}

function invalid(): never {
  throw new DokodClientError("Invalid group configuration response", 200, "INVALID_RESPONSE");
}

function decode(value: unknown): ChannelGroup {
  const group = value as Partial<ChannelGroup> | null;
  if (!group || typeof group.groupId !== "string" || !group.groupId ||
    typeof group.name !== "string" || typeof group.allowSend !== "boolean" ||
    typeof group.available !== "boolean") invalid();
  return group as ChannelGroup;
}

export function createChannelGroupsClient({ api }: DokodTransport<"channel">) {
  return {
    async list(connection: string, signal: AbortSignal): Promise<ChannelGroups> {
      const result = await api.listChannelGroups<Partial<ChannelGroups>>(signal, {
        path: { connectionId: connection },
      });
      if (!result || !Array.isArray(result.groups) ||
        typeof result.discoveryCommand !== "string") invalid();
      return { ...result, groups: result.groups.map(decode) } as ChannelGroups;
    },
    async set(connection: string, group: string, allowSend: boolean, signal: AbortSignal) {
      return decode(
        await api.setChannelGroup(signal, { path: { connectionId: connection, groupId: group }, body: { allowSend } }),
      );
    },
    async send(connection: string, group: string, text: string, signal: AbortSignal) {
      const result = await api.sendChannelGroupMessage<{ accepted: boolean }>(signal, {
        path: { connectionId: connection, groupId: group },
        body: { text },
      });
      if (!result?.accepted) invalid();
    },
  };
}

export type ChannelGroupsClient = ReturnType<typeof createChannelGroupsClient>;
