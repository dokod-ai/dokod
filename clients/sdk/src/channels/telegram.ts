import { DokodClientError } from "../transport/errors.js";
import type { DokodTransport } from "../transport/client.js";

export interface TelegramManagedConfig {
  readonly enabled: boolean;
}

export type TelegramManagedPairingStatus =
  | "waiting"
  | "awaiting_bot"
  | "connected"
  | "expired"
  | "failed";

export interface TelegramManagedPairing {
  readonly pairingId: string;
  readonly startUrl: string;
  readonly status: TelegramManagedPairingStatus;
  readonly expiresAt: string;
  readonly connectionId: string;
  readonly botUsername: string;
  readonly lastError: string;
}

export interface TelegramRegistration {
  readonly connection: {
    readonly connectionId: string;
  };
  readonly username: string;
  readonly startUrl: string;
  readonly status: "pending" | "connected" | "expired";
  readonly expiresAt: string;
}

function isValidManagedStartUrl(raw: string): boolean {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  if (
    u.protocol !== "https:" ||
    u.hostname !== "t.me" ||
    u.username !== "" ||
    u.password !== "" ||
    u.port !== "" ||
    u.hash !== "" ||
    !/^\/[A-Za-z][A-Za-z0-9_]{3,31}$/.test(u.pathname)
  ) {
    return false;
  }
  const keys = Array.from(u.searchParams.keys());
  if (keys.length !== 1 || keys[0] !== "start") return false;
  const start = u.searchParams.get("start") ?? "";
  return /^[A-Za-z0-9_-]{16,64}$/.test(start);
}

function decodeManaged(value: unknown, write = false): TelegramManagedPairing {
  const invalid = (): never => {
    throw new DokodClientError(
      "Invalid Telegram managed pairing response",
      200,
      "INVALID_RESPONSE",
      write,
    );
  };
  const r = value as Record<string, unknown> | null;
  if (!r || typeof r !== "object" || Array.isArray(r)) return invalid();
  const pairingId = r.pairingId;
  const startUrl = r.startUrl ?? "";
  const status = r.status;
  const expiresAt = r.expiresAt ?? "";
  const connectionId = r.connectionId ?? "";
  const botUsername = r.botUsername ?? "";
  const lastError = r.lastError ?? "";
  if (
    typeof pairingId !== "string" || !pairingId ||
    typeof startUrl !== "string" ||
    (startUrl !== "" && !isValidManagedStartUrl(startUrl)) ||
    (status !== "waiting" && status !== "awaiting_bot" && status !== "connected" && status !== "expired" && status !== "failed") ||
    typeof expiresAt !== "string" || (expiresAt !== "" && !Number.isFinite(Date.parse(expiresAt))) ||
    typeof connectionId !== "string" ||
    typeof botUsername !== "string" || (botUsername !== "" && !/^[A-Za-z0-9_]{1,64}$/.test(botUsername)) ||
    typeof lastError !== "string"
  ) {
    return invalid();
  }
  return {
    pairingId,
    startUrl,
    status,
    expiresAt,
    connectionId,
    botUsername,
    lastError,
  };
}

function decode(value: unknown): TelegramRegistration {
  const r = value as Partial<TelegramRegistration> | null;
  if (
    !r || typeof r.connection?.connectionId !== "string" ||
    typeof r.username !== "string" || !/^[A-Za-z0-9_]{1,64}$/.test(r.username) ||
    typeof r.startUrl !== "string" ||
    (r.startUrl !== "" && !new RegExp(`^https://t\\.me/${r.username}\\?start=[0-9a-f]{32}$`).test(r.startUrl)) ||
    (r.status !== "pending" && r.status !== "connected" && r.status !== "expired") ||
    typeof r.expiresAt !== "string" || !Number.isFinite(Date.parse(r.expiresAt))
  ) {
    throw new DokodClientError("Invalid Telegram registration response", 200, "INVALID_RESPONSE");
  }
  return r as TelegramRegistration;
}

export function createTelegramClient({ api }: DokodTransport<"channel">) {
  return {
    async managedConfig(signal: AbortSignal): Promise<TelegramManagedConfig> {
      const value = await api.getTelegramManagedConfig(signal, {});
      if (typeof value.enabled !== "boolean") {
        throw new DokodClientError("Invalid Telegram managed config response", 200, "INVALID_RESPONSE");
      }
      return { enabled: value.enabled };
    },
    async startManaged(signal: AbortSignal): Promise<TelegramManagedPairing> {
      return decodeManaged(await api.startTelegramManagedPairing(signal, { body: {} }), true);
    },
    async getManaged(pairingId: string, signal: AbortSignal): Promise<TelegramManagedPairing> {
      return decodeManaged(await api.getTelegramManagedPairing(signal, { path: { pairingId } }), false);
    },
    async start(botToken: string, signal: AbortSignal) {
      return decode(await api.startTelegramRegistration(signal, { body: { botToken } }));
    },
    async get(id: string, signal: AbortSignal) {
      return decode(await api.getTelegramRegistration(signal, { path: { connectionId: id } }));
    },
    async restart(id: string, signal: AbortSignal, options?: { takeOver?: boolean }) {
      return decode(
        await api.restartTelegramRegistration(signal, {
          path: { connectionId: id },
          body: options?.takeOver ? { takeOver: true } : {},
        }),
      );
    },
  };
}

export type TelegramClient = ReturnType<typeof createTelegramClient>;
