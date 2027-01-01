import { DokodClientError } from "../transport/errors.js";
import type { DokodTransport } from "../transport/client.js";

export interface DiscordRegistration {
  readonly connection: {
    readonly connectionId: string;
    readonly displayName: string;
    readonly status: string;
  };
  readonly applicationId: string;
  readonly botUserId: string;
  readonly botUsername: string;
  /** The application's personal owner; the bot answers only this Discord account. */
  readonly ownerUserId: string;
  readonly ownerUsername: string;
  readonly lastError: string;
  readonly lastConnectedAt: string;
  /** Adds the bot to a server; the owner can DM the bot only once they share a server with it. */
  readonly inviteUrl: string;
}

function decode(value: unknown, write: boolean): DiscordRegistration {
  const invalid = (): never => {
    throw new DokodClientError(
      "Invalid Discord registration response",
      200,
      "INVALID_RESPONSE",
      write,
    );
  };
  const r = value as Record<string, unknown>;
  if (!r.connection || typeof r.connection !== "object" || Array.isArray(r.connection))
    return invalid();
  const c = r.connection as Record<string, unknown>;
  if (
    typeof c.connectionId !== "string" ||
    !c.connectionId ||
    typeof c.displayName !== "string" ||
    typeof c.status !== "string" ||
    typeof r.applicationId !== "string" ||
    !r.applicationId ||
    typeof r.botUserId !== "string" ||
    !r.botUserId ||
    typeof r.botUsername !== "string" ||
    typeof r.ownerUserId !== "string" ||
    !r.ownerUserId ||
    typeof r.ownerUsername !== "string" ||
    typeof r.lastError !== "string" ||
    typeof r.lastConnectedAt !== "string" ||
    typeof r.inviteUrl !== "string"
  )
    return invalid();
  return {
    connection: {
      connectionId: c.connectionId,
      displayName: c.displayName,
      status: c.status,
    },
    applicationId: r.applicationId,
    botUserId: r.botUserId,
    botUsername: r.botUsername,
    ownerUserId: r.ownerUserId,
    ownerUsername: r.ownerUsername,
    lastError: r.lastError,
    lastConnectedAt: r.lastConnectedAt,
    inviteUrl: r.inviteUrl,
  };
}

/**
 * Personal Discord bot registration: a valid token connects at once, bound to the
 * application's personal owner. Reads never activate an Agent environment.
 */
export function createDiscordClient({ api }: DokodTransport<"channel">) {
  return {
    async start(botToken: string, signal: AbortSignal) {
      return decode(await api.startDiscordRegistration(signal, { body: { botToken } }), true);
    },
    async get(id: string, signal: AbortSignal) {
      return decode(await api.getDiscordRegistration(signal, { path: { connectionId: id } }), false);
    },
    /** Replaces the bot token in place; the token must belong to the connection's application. */
    async replaceCredentials(id: string, botToken: string, signal: AbortSignal) {
      return decode(
        await api.replaceDiscordCredentials(signal, {
          path: { connectionId: id },
          body: { botToken },
        }),
        true,
      );
    },
  };
}
export type DiscordClient = ReturnType<typeof createDiscordClient>;
