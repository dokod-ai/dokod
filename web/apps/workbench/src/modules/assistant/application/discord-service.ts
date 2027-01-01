import { proxy } from "valtio/vanilla";
import { DokodServerError, type DiscordClient, type DiscordRegistration } from "@dokod/sdk";
import { t } from "../../../i18n";
import { errorMessage } from "../../../shared/errors";
import {
  DISCORD_BOT_TOKEN_MAX_LENGTH,
  validateDiscordBotToken,
  type DiscordController,
  type DiscordState,
} from "../domain/discord";

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

const DISCORD_ERR = "assistant.channels.discord.errors.";
const inFlightDiscordWrites = new WeakMap<DiscordClient, Promise<{ error?: unknown }>>();

/**
 * A valid token connects at once, bound to the application's personal owner,
 * so there is nothing to wait for. No computer API, directory or runtime dependency.
 */
export class DiscordService implements DiscordController {
  private readonly state = proxy<Mutable<DiscordState>>({
    open: false,
    busy: false,
    connectionId: "",
    replacing: false,
    botToken: "",
    registration: null,
    error: "",
    intentDisabled: false,
  });
  readonly store: DiscordState = this.state;
  private request: AbortController | null = null;
  private generation = 0;
  private disposed = false;
  constructor(
    private readonly api: DiscordClient,
    private readonly refresh: (connectedId?: string) => Promise<void>,
    private readonly onCredentialsReplaced?: (connectionId: string) => void,
  ) {}
  open(id?: string, options?: {
    replacing?: boolean;
    read?: (id: string, signal: AbortSignal) => DiscordRegistration | Promise<DiscordRegistration>;
  }): void {
    if (this.disposed) return;
    this.stop();
    const connectionId = id?.trim() ?? "";
    this.state.open = true;
    this.state.connectionId = connectionId;
    this.state.replacing = Boolean(connectionId && options?.replacing);
    this.state.error = "";
    this.state.intentDisabled = false;
    if (connectionId) {
      if (this.state.registration?.connection.connectionId !== connectionId) this.state.registration = null;
      void this.run(signal => options?.read?.(connectionId, signal) ?? this.api.get(connectionId, signal), "read");
    } else {
      this.state.registration = null;
    }
    this.syncSharedWrite();
  }
  private syncSharedWrite(): void {
    const active = inFlightDiscordWrites.get(this.api);
    if (!active || this.disposed || !this.state.open) return;
    this.state.busy = true;
    void active.then(({ error }) => {
      if (this.disposed || !this.state.open || this.request) return;
      if (inFlightDiscordWrites.get(this.api) !== active) {
        this.state.busy = false;
        if (error !== undefined) this.showError(error, "write");
      }
    });
  }
  close(): void {
    this.stop();
    this.state.open = false;
    this.state.replacing = false;
    this.state.botToken = "";
    this.state.intentDisabled = false;
  }
  changeToken(value: string): void {
    this.state.botToken = value;
    this.state.error = "";
    this.state.intentDisabled = false;
  }
  async submit(): Promise<void> {
    const token = this.state.botToken.trim();
    if (this.state.busy || inFlightDiscordWrites.has(this.api) || !token) return;
    if (!this.validateToken(token)) return;
    const ok = await this.run(() => this.api.start(token, new AbortController().signal), "write");
    if (ok) this.state.botToken = "";
  }
  startReplacing(): void {
    if (!this.state.registration) return;
    this.stop();
    this.state.error = "";
    this.state.intentDisabled = false;
    this.state.botToken = "";
    this.state.replacing = true;
  }
  async replaceCredentials(): Promise<void> {
    const id = this.state.registration?.connection.connectionId;
    const token = this.state.botToken.trim();
    if (this.state.busy || inFlightDiscordWrites.has(this.api) || !this.state.replacing || !id || !token) return;
    if (!this.validateToken(token)) return;
    const ok = await this.run(
      () => this.api.replaceCredentials(id, token, new AbortController().signal),
      "write",
      () => this.onCredentialsReplaced?.(id),
    );
    if (ok) this.close();
  }
  async reload(): Promise<void> {
    const id = this.state.connectionId;
    if (id && !this.state.busy) {
      this.state.error = "";
      await this.run(signal => this.api.get(id, signal), "read");
    }
  }
  dispose(): void {
    this.close();
    this.disposed = true;
  }
  private validateToken(token: string): boolean {
    const kind = validateDiscordBotToken(token);
    if (!kind) return true;
    this.state.intentDisabled = false;
    this.state.error =
      kind === "too_long"
        ? t(`${DISCORD_ERR}tokenTooLong`, { max: DISCORD_BOT_TOKEN_MAX_LENGTH })
        : t(`${DISCORD_ERR}tokenFormat`);
    return false;
  }
  private showError(error: unknown, mode: "read" | "write"): void {
    this.state.intentDisabled =
      error instanceof DokodServerError && error.reason === "DISCORD_MESSAGE_CONTENT_INTENT_DISABLED";
    this.state.error = discordError(error, mode);
  }
  private stop(): void {
    ++this.generation;
    this.request?.abort();
    this.request = null;
    this.state.busy = false;
  }
  private current(generation: number): boolean {
    return !this.disposed && this.state.open && generation === this.generation;
  }
  private async run(
    action: (signal: AbortSignal) => DiscordRegistration | Promise<DiscordRegistration>,
    mode: "read" | "write",
    onWriteCommitted?: () => void,
  ): Promise<boolean> {
    this.stop();
    const generation = this.generation,
      request = new AbortController();
    this.request = request;
    this.state.busy = true;
    let writeTracker: { promise: Promise<{ error?: unknown }>; resolve: (outcome: { error?: unknown }) => void } | null = null;
    let writeError: unknown;
    if (mode === "write") {
      let resolve!: (outcome: { error?: unknown }) => void;
      const promise = new Promise<{ error?: unknown }>((res) => {
        resolve = res;
      });
      writeTracker = { promise, resolve };
      inFlightDiscordWrites.set(this.api, promise);
    }
    try {
      const result = action(request.signal);
      const registration = result instanceof Promise ? await result : result;
      if (mode === "write" && !this.disposed) onWriteCommitted?.();
      if (!this.current(generation)) {
        if (mode === "write" && !this.disposed) {
          void this.refresh(registration.connection.connectionId).catch(() => {});
        }
        return false;
      }
      this.state.registration = registration;
      this.state.error = "";
      this.state.intentDisabled = false;
      if (mode === "read") this.state.busy = false;
      await this.refresh(registration.connection.connectionId);
      return this.current(generation);
    } catch (error) {
      if (mode === "write") writeError = error;
      if (this.current(generation)) {
        this.showError(error, mode);
        await this.refresh().catch(() => {});
      } else if (mode === "write" && !this.disposed) {
        void this.refresh().catch(() => {});
      }
      return false;
    } finally {
      if (writeTracker && inFlightDiscordWrites.get(this.api) === writeTracker.promise) {
        inFlightDiscordWrites.delete(this.api);
      }
      writeTracker?.resolve(writeError !== undefined ? { error: writeError } : {});
      if (this.current(generation)) {
        this.state.busy = inFlightDiscordWrites.has(this.api);
        this.request = null;
      }
    }
  }
}

/** Page text by stable code; the Server's errmsg is a developer explanation. */
const discordCommonMessageKeys: Readonly<Record<string, string>> = {
  UNAUTHENTICATED: "unauthenticated",
  CHANNEL_CONNECTION_BOUND: "alreadyBound",
  NOT_FOUND: "notFound",
  ABORTED: "aborted",
  UNAVAILABLE: "unavailable",
  INTERNAL: "unavailable",
};
const discordWriteMessageKeys: Readonly<Record<string, string>> = {
  ...discordCommonMessageKeys,
  DISCORD_BOT_TOKEN_INVALID: "botTokenInvalid",
  DISCORD_MESSAGE_CONTENT_INTENT_DISABLED: "intentDisabled",
  DISCORD_TEAM_APPLICATION_UNSUPPORTED: "teamApplication",
  DISCORD_CREDENTIALS_CONNECTION_MISMATCH: "credentialsConnectionMismatch",
  PERMISSION_DENIED: "permissionDenied",
  INVALID_ARGUMENT: "invalidArgument",
};
function discordError(error: unknown, mode: "read" | "write"): string {
  const fallback = mode === "write"
    ? t(`${DISCORD_ERR}connectFailed`)
    : t("common.requestErrors.defaultFallback");
  if (error instanceof DokodServerError) {
    const key = (mode === "write" ? discordWriteMessageKeys : discordCommonMessageKeys)[error.reason];
    return key ? t(`${DISCORD_ERR}${key}`) : errorMessage(error, fallback);
  }
  return errorMessage(error, fallback);
}
