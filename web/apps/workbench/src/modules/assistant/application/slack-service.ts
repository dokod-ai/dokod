import { proxy } from "valtio/vanilla";
import { DokodServerError, type SlackClient, type SlackRegistration } from "@dokod/sdk";
import { t } from "../../../i18n";
import { errorMessage } from "../../../shared/errors";
import { isTransientReadError } from "../../../shared/transientError";
import { MAX_CONSECUTIVE_POLL_FAILURES } from "./pollError";

import {
  DEFAULT_SLACK_BOT_NAME,
  SLACK_TOKEN_MAX_LENGTH,
  validateSlackConfigurationToken,
  type SlackAppUpdateController,
  type SlackAppUpdateResult,
  type SlackAppUpdateState,
  type SlackController,
  type SlackState,
} from "../domain/slack";

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

const inFlightSlackWrites = new WeakMap<SlackClient, Promise<{ error?: unknown }>>();

/** Bounded registration observation only; no computer API, directory or runtime dependency. */
export class SlackService implements SlackController {
  private readonly state = proxy<Mutable<SlackState>>({
    open: false,
    busy: false,
    connectionId: "",
    configurationToken: "",
    registration: null,
    installUrl: "",
    error: "",
    remainingSeconds: 0,
  });
  readonly store: SlackState = this.state;
  private request: AbortController | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private deadline: ReturnType<typeof setTimeout> | null = null;
  private deadlineAt = "";
  private generation = 0;
  private pollFailures = 0;
  private disposed = false;
  constructor(
    private readonly api: SlackClient,
    private readonly refresh: (connectedId?: string) => Promise<void>,
    /** Name of a newly created App. */
    private readonly appName = DEFAULT_SLACK_BOT_NAME,
  ) {}
  open(id?: string, options?: {
    read?: (id: string, signal: AbortSignal) => SlackRegistration | Promise<SlackRegistration>;
  }): void {
    if (this.disposed) return;
    this.stop();
    const connectionId = id?.trim() ?? "";
    this.state.open = true;
    this.state.connectionId = connectionId;
    this.state.error = "";
    // Install links are short-lived; reopening asks for a fresh one.
    this.state.installUrl = "";
    if (connectionId) {
      if (this.state.registration?.connection.connectionId !== connectionId) {
        this.state.registration = null;
      }
      void this.run(signal => options?.read?.(connectionId, signal) ?? this.api.get(connectionId, signal), "read");
    } else {
      this.state.registration = null;
    }
    this.syncSharedWrite();
  }
  private syncSharedWrite(): void {
    const active = inFlightSlackWrites.get(this.api);
    if (!active || this.disposed || !this.state.open) return;
    this.state.busy = true;
    void active.then(({ error }) => {
      if (this.disposed || !this.state.open || this.request) return;
      if (inFlightSlackWrites.get(this.api) !== active) {
        this.state.busy = false;
        if (error !== undefined) {
          this.state.error = message(error, "write");
        }
      }
    });
  }
  close(): void {
    this.stop();
    this.state.open = false;
    this.state.configurationToken = "";
  }
  changeToken(value: string): void {
    this.state.configurationToken = value;
    this.state.error = "";
  }
  async submit(): Promise<void> {
    const token = this.state.configurationToken.trim();
    if (this.state.busy || inFlightSlackWrites.has(this.api) || !token) return;
    const formatError = configurationTokenFormatMessage(token);
    if (formatError) {
      this.state.error = formatError;
      return;
    }
    // Slack spends the token on use, so it cannot be submitted twice.
    const spent = () => {
      if (this.state.configurationToken.trim() === token) this.state.configurationToken = "";
    };
    const ok = await this.run(
      () => this.api.start({ configurationToken: token, name: this.appName }, new AbortController().signal)
        .catch((error: unknown) => {
          if (error instanceof DokodServerError && error.reason === "SLACK_CONFIGURATION_TOKEN_SPENT") spent();
          throw error;
        }),
      "write",
    );
    if (ok) spent();
  }
  async retry(): Promise<void> {
    const id = this.state.registration?.connection.connectionId;
    if (id && !this.state.busy && !inFlightSlackWrites.has(this.api)) {
      await this.run(() => this.api.restart(id, new AbortController().signal), "write");
    }
  }
  async reload(): Promise<void> {
    const id = this.state.connectionId;
    if (id && !this.state.busy) {
      this.state.error = "";
      await this.run((signal) => this.api.get(id, signal), "read");
    }
  }
  dispose(): void {
    this.close();
    this.disposed = true;
    this.state.installUrl = "";
  }
  private stop(keepDeadline = false): void {
    ++this.generation;
    if (!keepDeadline) this.pollFailures = 0;
    this.request?.abort();
    this.request = null;
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    this.state.busy = false;
    if (!keepDeadline && this.deadline !== null) {
      clearTimeout(this.deadline);
      this.deadline = null;
      this.deadlineAt = "";
    }
  }
  private current(generation: number): boolean {
    return !this.disposed && this.state.open && generation === this.generation;
  }
  private async run(
    action: (signal: AbortSignal) => SlackRegistration | Promise<SlackRegistration>,
    mode: "read" | "write",
    keepDeadline = false,
  ): Promise<boolean> {
    const polling = keepDeadline;
    this.stop(keepDeadline);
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
      inFlightSlackWrites.set(this.api, promise);
    }
    try {
      const result = action(request.signal);
      const registration = result instanceof Promise ? await result : result;
      if (!this.current(generation)) {
        if (mode === "write" && !this.disposed) {
          void this.refresh(
            registration.status === "connected" ? registration.connection.connectionId : undefined,
          ).catch(() => {});
        }
        return false;
      }
      this.pollFailures = 0;
      this.state.registration = registration;
      // Only a write returns an install link; a poll keeps the one already shown.
      if (registration.installUrl) this.state.installUrl = registration.installUrl;
      this.state.error = "";
      if (registration.status === "connected") {
        this.clearDeadline();
        // The install finished; a reinstall link from a write stays for the owner to open.
        if (polling) this.state.installUrl = "";
        if (mode === "read" && !polling) this.state.busy = false;
        await this.refresh(registration.connection.connectionId);
        if (!this.current(generation)) return false;
      } else if (registration.status === "expired") {
        this.clearDeadline();
        this.state.installUrl = "";
      } else if (registration.status === "pending") this.schedule();
      return true;
    } catch (error) {
      if (mode === "write") {
        writeError = error;
      }
      if (this.current(generation)) {
        if (
          polling &&
          isTransientReadError(error) &&
          this.state.registration?.status === "pending" &&
          ++this.pollFailures < MAX_CONSECUTIVE_POLL_FAILURES
        ) {
          this.schedule();
          return false;
        }
        this.state.error = message(error, mode);
        await this.refresh().catch(() => {});
      } else if (mode === "write" && !this.disposed) {
        void this.refresh().catch(() => {});
      }
      return false;
    } finally {
      if (writeTracker && inFlightSlackWrites.get(this.api) === writeTracker.promise) {
        inFlightSlackWrites.delete(this.api);
      }
      writeTracker?.resolve(writeError !== undefined ? { error: writeError } : {});
      if (this.current(generation)) {
        this.state.busy = inFlightSlackWrites.has(this.api);
        this.request = null;
      }
    }
  }
  private clearDeadline(): void {
    if (this.deadline !== null) clearTimeout(this.deadline);
    this.deadline = null;
    this.deadlineAt = "";
  }
  private schedule(): void {
    const registration = this.state.registration;
    if (!registration || registration.status !== "pending") return;
    const remaining = Math.max(
      0,
      Date.parse(registration.expiresAt) - Date.now(),
    );
    this.state.remainingSeconds = Math.ceil(remaining / 1000);
    if (!remaining) {
      this.state.registration = { ...registration, status: "expired" };
      this.state.installUrl = "";
      return;
    }
    if (this.deadlineAt !== registration.expiresAt) this.clearDeadline();
    if (this.deadline === null) {
      const id = registration.connection.connectionId,
        expires = registration.expiresAt;
      this.deadlineAt = expires;
      this.deadline = setTimeout(() => {
        this.deadline = null;
        const current = this.state.registration;
        if (
          this.state.open &&
          current?.status === "pending" &&
          current.connection.connectionId === id &&
          current.expiresAt === expires
        ) {
          this.stop();
          this.state.registration = { ...current, status: "expired" };
          this.state.installUrl = "";
        }
      }, remaining);
    }
    this.timer = setTimeout(
      () => {
        this.timer = null;
        if (this.state.open && !this.disposed)
          void this.run(
            (signal) =>
              this.api.get(registration.connection.connectionId, signal),
            "read",
            true,
          );
      },
      Math.min(2000, remaining),
    );
  }
}

/**
 * Applies dokod's current settings to a personal Slack App with the saved
 * configuration token. Only when Slack refuses that token does the owner enter
 * a new one; when Slack asks for the App to be installed again, the install link
 * is kept for the owner to open.
 */
export class SlackAppUpdateService implements SlackAppUpdateController {
  private readonly state = proxy<Mutable<SlackAppUpdateState>>({
    connectionId: "",
    busy: false,
    tokenRequired: false,
    configurationToken: "",
    installUrl: "",
    error: "",
  });
  readonly store: SlackAppUpdateState = this.state;
  private generation = 0;
  constructor(private readonly api: SlackClient) {}
  open(connectionId: string): void {
    ++this.generation;
    Object.assign(this.state, {
      connectionId,
      busy: false,
      tokenRequired: false,
      configurationToken: "",
      installUrl: "",
      error: "",
    });
  }
  close(): void {
    this.open("");
  }
  changeToken(value: string): void {
    this.state.configurationToken = value;
    this.state.error = "";
  }
  async update(): Promise<SlackAppUpdateResult> {
    const id = this.state.connectionId;
    if (!id || this.state.busy) return "failed";
    const token = this.state.configurationToken.trim();
    if (this.state.tokenRequired) {
      const formatError = token ? configurationTokenFormatMessage(token) : t(`${SLACK_ERR}configurationTokenFormat`);
      if (formatError) {
        this.state.error = formatError;
        return "failed";
      }
    }
    const generation = ++this.generation;
    this.state.busy = true;
    this.state.error = "";
    try {
      // The update is not cancelled by closing the dialog: Slack may already
      // have rotated the saved token, and the Server must record the new one.
      const registration = await this.api.updateApp(id, token || undefined, new AbortController().signal);
      if (generation !== this.generation) return "failed";
      this.state.tokenRequired = false;
      this.state.configurationToken = "";
      this.state.installUrl = registration.installUrl;
      return registration.installUrl ? "install" : "updated";
    } catch (error) {
      if (generation !== this.generation) return "failed";
      if (error instanceof DokodServerError && error.reason === "SLACK_CONFIGURATION_TOKEN_INVALID") {
        this.state.tokenRequired = true;
        this.state.error = this.state.configurationToken.trim()
          ? t(`${SLACK_ERR}configurationTokenInvalid`)
          : "";
        return "failed";
      }
      // Slack may already have spent the entered token and the Server saved its
      // replacement, so the next attempt uses the saved one.
      this.state.tokenRequired = false;
      this.state.configurationToken = "";
      this.state.error = message(error, "write", "updateFailed");
      return "failed";
    } finally {
      if (generation === this.generation) this.state.busy = false;
    }
  }
}

const SLACK_ERR = "assistant.channels.slack.errors.";

function configurationTokenFormatMessage(token: string): string {
  switch (validateSlackConfigurationToken(token)) {
    case "access_token":
      return t(`${SLACK_ERR}configurationAccessToken`);
    case "too_long":
      return t(`${SLACK_ERR}configurationTokenTooLong`, { max: SLACK_TOKEN_MAX_LENGTH });
    case "format":
      return t(`${SLACK_ERR}configurationTokenFormat`);
    case null:
      return "";
  }
}

/** Page text by stable code; the Server's errmsg is a developer explanation. */
const slackCommonMessageKeys: Readonly<Record<string, string>> = {
  UNAUTHENTICATED: "unauthenticated",
  CHANNEL_CONNECTION_BOUND: "alreadyBound",
  NOT_FOUND: "notFound",
  ABORTED: "aborted",
  UNAVAILABLE: "unavailable",
  INTERNAL: "unavailable",
};
const slackWriteMessageKeys: Readonly<Record<string, string>> = {
  ...slackCommonMessageKeys,
  SLACK_CONFIGURATION_TOKEN_INVALID: "configurationTokenInvalid",
  SLACK_CONFIGURATION_TOKEN_SPENT: "configurationTokenSpent",
  SLACK_APP_RECONNECT_REQUIRED: "reconnectRequired",
  PERMISSION_DENIED: "permissionDenied",
  INVALID_ARGUMENT: "invalidArgument",
};
function message(error: unknown, mode: "read" | "write", fallbackKey = "connectFailed"): string {
  const fallback = mode === "write"
    ? t(`${SLACK_ERR}${fallbackKey}`)
    : t("common.requestErrors.defaultFallback");
  if (error instanceof DokodServerError) {
    const key = (mode === "write" ? slackWriteMessageKeys : slackCommonMessageKeys)[error.reason];
    return key ? t(`${SLACK_ERR}${key}`) : errorMessage(error, fallback);
  }
  return errorMessage(error, fallback);
}
