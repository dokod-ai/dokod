import { proxy } from "valtio/vanilla";
import { toast } from "@dokod/ui-system/components/sonner";
import { t } from "../../../i18n";
import { errorMessage } from "../../../shared/errors";
import { desktopReturnTarget, isDesktopShell } from "../../../shared/desktopShell";
import {
  DokodRequestError, DokodServerError,
  type ApproveCustomMCPRequestInput,
  type AuthorizationReturnTarget,
  type CreateCustomMCPServerInput,
  type CustomMCPAuthorization,
  type CustomMCPClient,
  type CustomMCPTransport,
  type CustomMCPRequest,
  type CustomMCPServer,
  type UpdateCustomMCPServerInput,
} from "@dokod/sdk";
import {
  customMCPServerErrorMessage,
  type CustomMCPConnectOptions,
  type CustomMCPService as Contract,
  type CustomMCPStore,
} from "../contract";

const maxOAuthWatchMs = 10 * 60_000;
const oauthReadRetryDelaysMs = [250, 750] as const;

/** `{ returnTarget }` when OAuth started here returns to the Mac app; nothing on the web. */
function returnTargetOption(): { returnTarget?: AuthorizationReturnTarget } {
  const returnTarget = desktopReturnTarget();
  return returnTarget ? { returnTarget } : {};
}

export function customMCPOAuthChannelName(state: string): string {
  return `dokod.custom-mcp.callback.${state}`;
}

function extractStateFromAuthorizeUrl(authorizeUrl: string): string {
  try {
    return new URL(authorizeUrl).searchParams.get("state") ?? "";
  } catch {
    return "";
  }
}

export class CustomMCPService implements Contract {
  readonly _serviceBrand = undefined;
  readonly store = proxy<CustomMCPStore>({
    servers: [],
    phase: "idle",
    loadError: "",
    busyIds: {},
    probingIds: {},
    creating: false,
    actionError: "",
    actionNote: "",
    forms: {},
    loadingRequestIds: {},
    dismissingRequestIds: {},
    requestErrors: {},
  });

  private readonly lifetime = new AbortController();
  private serversRead: Promise<CustomMCPServer[] | undefined> | null = null;
  private readonly serverGenerations = new Map<string, number>();
  private readonly serverUpdateChains = new Map<string, Promise<unknown>>();
  private readonly pendingDeleteIds = new Set<string>();
  private readonly requestGenerations = new Map<string, number>();
  private readonly readingRequests = new Map<string, Promise<void>>();
  private readonly rereadRequests = new Set<string>();
  private readonly oauthWatchers = new Map<string, { controller: AbortController; requestId?: string }>();

  constructor(private readonly client: CustomMCPClient) {}

  async loadServers(options?: { force?: boolean }): Promise<void> {
    if (!this.serversRead && !options?.force && this.store.phase === "ready") return;
    await this.readServers();
  }

  private readServers(): Promise<CustomMCPServer[] | undefined> {
    if (this.lifetime.signal.aborted) return Promise.resolve(undefined);
    if (this.serversRead) return this.serversRead;
    if (this.store.phase === "idle") this.store.phase = "loading";
    this.store.loadError = "";
    const read = (async () => {
      try {
        const rows = await this.client.listServers(this.lifetime.signal);
        if (this.lifetime.signal.aborted) return;
        const inFlightById = new Map<string, CustomMCPServer>();
        for (const id of this.serverUpdateChains.keys()) {
          if (this.pendingDeleteIds.has(id)) continue;
          const current = this.store.servers.find((s) => s.id === id);
          if (current) inFlightById.set(id, cloneServer(current));
        }
        this.store.servers = rows
          .filter((row) => !this.pendingDeleteIds.has(row.id))
          .map((row) => inFlightById.get(row.id) ?? row);
        this.store.phase = "ready";
        return rows;
      } catch (error) {
        if (this.lifetime.signal.aborted) return;
        this.store.loadError = formatError(error, t("computers.customMcp.errors.loadFailed"));
        if (this.store.phase === "loading") this.store.phase = "error";
      } finally {
        this.serversRead = null;
      }
    })();
    this.serversRead = read;
    return read;
  }

  clearActionError(): void {
    this.store.actionError = "";
  }

  async createServer(input: CreateCustomMCPServerInput, options?: CustomMCPConnectOptions): Promise<boolean> {
    if (this.store.creating || this.lifetime.signal.aborted) return false;
    this.store.creating = true;
    this.store.actionError = "";
    this.store.actionNote = "";
    try {
      const reply = await this.client.createServer({ ...input, ...returnTargetOption() }, this.lifetime.signal);
      if (this.lifetime.signal.aborted) return false;
      this.upsertServer(reply.server);
      if (reply.authorization) {
        this.openOAuthWindow(reply.server.id, reply.authorization, { onAuthorized: options?.onAuthorized });
        this.store.actionNote = t("computers.customMcp.notes.oauthOpened", {
          name: reply.server.displayName,
        });
      } else if (reply.server.status === "connected") {
        this.store.actionNote = t("computers.customMcp.notes.connectedDiscovered", {
          name: reply.server.displayName,
          count: reply.server.toolCount,
        });
      } else if (reply.server.errorCode || reply.server.errorMessage) {
        this.store.actionError = customMCPServerErrorMessage(
          reply.server.errorCode,
          t("computers.customMcp.errors.connectFailed"),
        );
      }
      return true;
    } catch (error) {
      if (this.lifetime.signal.aborted) return false;
      this.store.actionError = formatError(error, t("computers.customMcp.errors.addFailed"));
      if (needsRefreshAfterError(error)) {
        void this.loadServers({ force: true });
      }
      return false;
    } finally {
      if (!this.lifetime.signal.aborted) this.store.creating = false;
    }
  }

  updateServer(id: string, input: UpdateCustomMCPServerInput, options?: CustomMCPConnectOptions): Promise<boolean> {
    if (this.store.busyIds[id] || this.lifetime.signal.aborted) return Promise.resolve(false);
    const generation = this.bumpServerGeneration(id);
    const prevIdx = this.store.servers.findIndex((s) => s.id === id);
    const prev = prevIdx >= 0 ? cloneServer(this.store.servers[prevIdx]) : null;
    this.store.actionError = "";
    this.store.actionNote = "";
    if (prev) {
      this.upsertServer(applyServerPatch(prev, input));
    }
    return this.enqueueServerUpdate(id, async () => {
      if (this.lifetime.signal.aborted) return false;
      try {
        const updated = await this.client.updateServer(id, input, this.lifetime.signal);
        if (this.lifetime.signal.aborted || generation !== this.serverGeneration(id)) return false;
        this.upsertServer(updated);
        if (input.authMode) {
          this.oauthWatchers.get(id)?.controller.abort();
          return this.connectServer(id, options);
        }
        return true;
      } catch (error) {
        if (this.lifetime.signal.aborted || generation !== this.serverGeneration(id)) return false;
        if (needsRefreshAfterError(error)) {
          try {
            const rows = await this.client.listServers(this.lifetime.signal);
            if (this.lifetime.signal.aborted || generation !== this.serverGeneration(id)) return false;
            const latest = rows.find((s) => s.id === id);
            if (latest) {
              this.upsertServer(latest);
              if (matchesServerUpdate(latest, input)) {
                return true;
              }
            } else {
              this.store.servers = this.store.servers.filter((s) => s.id !== id);
            }
          } catch {
            if (this.lifetime.signal.aborted || generation !== this.serverGeneration(id)) return false;
            if (prev) this.upsertServer(prev);
          }
        } else if (prev) {
          this.upsertServer(prev);
        }
        const reason = formatError(error, t("computers.customMcp.errors.updateFailed"));
        this.store.actionError = reason;
        toast.error(reason);
        return false;
      }
    });
  }

  async connectServer(id: string, options?: CustomMCPConnectOptions): Promise<boolean> {
    if (this.store.busyIds[id] || this.lifetime.signal.aborted) return false;
    this.bumpServerGeneration(id);
    this.store.busyIds[id] = true;
    this.store.probingIds[id] = true;
    this.store.actionError = "";
    this.store.actionNote = "";
    try {
      const reply = await this.client.connectServer(id, this.lifetime.signal, returnTargetOption());
      if (this.lifetime.signal.aborted) return false;
      this.upsertServer(reply.server);
      if (reply.authorization) {
        this.openOAuthWindow(reply.server.id, reply.authorization, { onAuthorized: options?.onAuthorized });
        this.store.actionNote = t("computers.customMcp.notes.oauthOpenedReconnect", {
          name: reply.server.displayName,
        });
      } else if (reply.server.status === "connected") {
        this.store.actionNote = t("computers.customMcp.notes.connectedWithCount", {
          name: reply.server.displayName,
          count: reply.server.toolCount,
        });
      } else {
        this.store.actionError = customMCPServerErrorMessage(
          reply.server.errorCode,
          t("computers.customMcp.errors.connectFailed"),
        );
        return false;
      }
      return true;
    } catch (error) {
      if (this.lifetime.signal.aborted) return false;
      this.store.actionError = formatError(error, t("computers.customMcp.errors.connectFailed"));
      if (needsRefreshAfterError(error)) void this.loadServers({ force: true });
      return false;
    } finally {
      if (!this.lifetime.signal.aborted) {
        delete this.store.busyIds[id];
        delete this.store.probingIds[id];
      }
    }
  }

  async disconnectServer(id: string): Promise<void> {
    if (this.store.busyIds[id] || this.lifetime.signal.aborted) return;
    this.oauthWatchers.get(id)?.controller.abort();
    this.bumpServerGeneration(id);
    this.store.busyIds[id] = true;
    this.store.probingIds[id] = true;
    this.store.actionError = "";
    this.store.actionNote = "";
    try {
      const updated = await this.client.disconnectServer(id, this.lifetime.signal);
      if (this.lifetime.signal.aborted) return;
      this.upsertServer(updated);
      this.store.actionNote = t("computers.customMcp.notes.disconnected", {
        name: updated.displayName,
      });
    } catch (error) {
      if (this.lifetime.signal.aborted) return;
      this.store.actionError = formatError(error, t("computers.customMcp.errors.disconnectFailed"));
      if (needsRefreshAfterError(error)) void this.loadServers({ force: true });
    } finally {
      if (!this.lifetime.signal.aborted) {
        delete this.store.busyIds[id];
        delete this.store.probingIds[id];
      }
    }
  }

  deleteServer(id: string): Promise<void> {
    if (this.store.busyIds[id] || this.pendingDeleteIds.has(id) || this.lifetime.signal.aborted) {
      return Promise.resolve();
    }
    this.oauthWatchers.get(id)?.controller.abort();
    const prevIdx = this.store.servers.findIndex((s) => s.id === id);
    const prev = prevIdx >= 0 ? cloneServer(this.store.servers[prevIdx]!) : null;
    const generation = this.bumpServerGeneration(id);
    this.pendingDeleteIds.add(id);
    this.store.actionError = "";
    this.store.actionNote = "";
    this.store.servers = this.store.servers.filter((s) => s.id !== id);

    return this.enqueueServerUpdate(id, async () => {
      if (this.lifetime.signal.aborted) {
        if (generation === this.serverGeneration(id)) this.pendingDeleteIds.delete(id);
        return;
      }
      try {
        await this.client.deleteServer(id, this.lifetime.signal);
        if (generation === this.serverGeneration(id)) this.pendingDeleteIds.delete(id);
      } catch (error) {
        if (generation === this.serverGeneration(id)) this.pendingDeleteIds.delete(id);
        if (this.lifetime.signal.aborted || generation !== this.serverGeneration(id)) return;
        if (error instanceof DokodServerError && error.reason === "NOT_FOUND") {
          return;
        }
        let restored: CustomMCPServer | null = prev;
        if (needsRefreshAfterError(error)) {
          try {
            const rows = await this.client.listServers(this.lifetime.signal);
            if (this.lifetime.signal.aborted || generation !== this.serverGeneration(id)) return;
            const latest = rows.find((s) => s.id === id);
            if (!latest) return;
            restored = latest;
          } catch {
            if (this.lifetime.signal.aborted || generation !== this.serverGeneration(id)) return;
          }
        }
        if (restored && !this.store.servers.some((s) => s.id === id)) {
          const next = [...this.store.servers];
          const insertAt = prevIdx >= 0 ? Math.min(prevIdx, next.length) : next.length;
          next.splice(insertAt, 0, restored);
          this.store.servers = next;
        }
        const reason = formatError(error, t("computers.customMcp.errors.deleteFailed"));
        this.store.actionError = reason;
        toast.error(reason);
      } finally {
        if (generation === this.serverGeneration(id)) this.pendingDeleteIds.delete(id);
      }
    });
  }

  async completeAuthorization(
    state: string,
    code: string,
    error: string,
  ): Promise<{ ok: boolean; message: string; server?: CustomMCPServer; returnTarget: AuthorizationReturnTarget }> {
    try {
      const reply = await this.client.completeAuthorization({ state, code, error }, this.lifetime.signal);
      this.upsertServer(reply.server);
      return {
        ok: true,
        server: reply.server,
        returnTarget: reply.returnTarget,
        message: t("computers.customMcp.notes.callbackConnected", {
          name: reply.server.displayName,
          count: reply.server.toolCount,
        }),
      };
    } catch (err) {
      return {
        ok: false,
        message: formatError(err, t("computers.customMcp.errors.oauthIncomplete")),
        returnTarget: "",
      };
    }
  }

  ensureRequest(id: string): void {
    if (!id || this.lifetime.signal.aborted) return;
    if (this.store.forms[id] || this.readingRequests.has(id)) return;
    void this.refreshRequest(id);
  }

  async refreshRequest(id: string): Promise<void> {
    if (!id || this.lifetime.signal.aborted) return;
    const existing = this.readingRequests.get(id);
    if (existing) {
      this.rereadRequests.add(id);
      return existing;
    }
    const task = (async () => {
      do {
        this.rereadRequests.delete(id);
        const generation = this.requestGeneration(id);
        this.store.loadingRequestIds[id] = true;
        try {
          const req = await this.client.getRequest(id, this.lifetime.signal);
          if (this.lifetime.signal.aborted || generation !== this.requestGeneration(id)) return;
          this.acceptRequest(req);
          this.store.requestErrors[id] = "";
        } catch (error) {
          if (!this.lifetime.signal.aborted && generation === this.requestGeneration(id)) {
            this.store.requestErrors[id] = formatError(
              error,
              t("computers.customMcp.errors.readRequestFailed"),
            );
          }
        } finally {
          if (!this.lifetime.signal.aborted) {
            delete this.store.loadingRequestIds[id];
          }
        }
      } while (!this.lifetime.signal.aborted && this.rereadRequests.has(id));
    })().finally(() => this.readingRequests.delete(id));
    this.readingRequests.set(id, task);
    return task;
  }

  async probeServer(url: string, transport: CustomMCPTransport, signal: AbortSignal) {
    try {
      return await this.client.probeServer(url, transport, AbortSignal.any([signal, this.lifetime.signal]));
    } catch (error) {
      const message = formatError(error, t("computers.customMcp.errors.connectFailed"));
      if (error instanceof DokodServerError && (error.reason === "MCP_PROTOCOL_ERROR" || error.reason === "MCP_UNREACHABLE")) {
        return { error: message };
      }
      throw new Error(message);
    }
  }

  async approveRequest(
    id: string,
    continueThread: boolean,
    extra?: Partial<ApproveCustomMCPRequestInput>,
  ): Promise<void> {
    const form = this.store.forms[id];
    if (!form || form.pending || this.store.dismissingRequestIds[id] || this.lifetime.signal.aborted) return;
    const generation = this.bumpRequestGeneration(id);
    form.continueThread = continueThread;
    form.pending = true;
    form.error = "";
    form.note = "";
    try {
      const reply = await this.client.approveRequest(
        id,
        {
          continueThread,
          ...returnTargetOption(),
          ...extra,
        },
        this.lifetime.signal,
      );
      if (this.lifetime.signal.aborted || generation !== this.requestGeneration(id)) return;
      this.acceptRequest(reply.request);
      this.upsertServer(reply.server);
      form.serverStatus = reply.server.status;
      form.toolCount = reply.server.toolCount;
      if (reply.authorization) {
        form.waitingAuth = true;
        form.authorizeUrl = reply.authorization.authorizeUrl;
        form.authorizeExpiresAtMs = parseExpiresAtMs(reply.authorization.expiresAtUnixMs);
        form.note = t("computers.customMcp.notes.requestOauthOpened");
        this.openOAuthWindow(reply.server.id, reply.authorization, {
          requestId: id,
          stepUp: reply.request.requiredScopes.length > 0,
        });
      } else if (reply.server.status === "connected") {
        form.waitingAuth = false;
        form.authorizeUrl = "";
        form.authorizeExpiresAtMs = 0;
        form.note = t("computers.customMcp.notes.connectedDiscovered", {
          name: reply.server.displayName,
          count: reply.server.toolCount,
        });
      } else if (reply.server.errorCode || reply.server.errorMessage) {
        form.error = customMCPServerErrorMessage(
          reply.server.errorCode,
          t("computers.customMcp.errors.connectFailed"),
        );
      }
    } catch (error) {
      if (this.lifetime.signal.aborted || generation !== this.requestGeneration(id)) return;
      if (needsRefreshAfterError(error) || (error instanceof DokodServerError && error.reason === "FAILED_PRECONDITION")) {
        try {
          const latest = await this.client.getRequest(id, this.lifetime.signal);
          if (this.lifetime.signal.aborted || generation !== this.requestGeneration(id)) return;
          this.acceptRequest(latest);
          const settled = continueThread
            ? latest.state === "approved" && Boolean(latest.acceptedInputId)
            : latest.state === "approved" && latest.serverStatus === "connected" && latest.serverEnabled;
          if (settled) return;
        } catch {
          // Keep original error visible.
        }
      }
      form.error = formatError(error, t("computers.customMcp.errors.addRequestFailed"));
    } finally {
      if (!this.lifetime.signal.aborted && generation === this.requestGeneration(id)) form.pending = false;
    }
  }

  async openRequestAuthorization(id: string): Promise<void> {
    const form = this.store.forms[id];
    if (!form || form.pending || this.store.dismissingRequestIds[id] || this.lifetime.signal.aborted) return;
    const stillValid =
      Boolean(form.authorizeUrl) &&
      form.authorizeExpiresAtMs > Date.now() + 30_000;
    if (stillValid && typeof window !== "undefined") {
      window.open(form.authorizeUrl, "_blank", "noopener,noreferrer");
      return;
    }
    await this.approveRequest(id, form.continueThread);
  }

  async dismissRequest(id: string): Promise<boolean> {
    if (!id || this.store.dismissingRequestIds[id] || this.lifetime.signal.aborted) return false;
    const form = this.store.forms[id];
    if (form?.pending) return false;
    if (form?.request.state === "dismissed") return true;
    const generation = this.bumpRequestGeneration(id);
    this.store.dismissingRequestIds[id] = true;
    if (form) form.error = "";
    try {
      const updated = await this.client.dismissRequest(id, this.lifetime.signal);
      if (this.lifetime.signal.aborted || generation !== this.requestGeneration(id)) return false;
      this.bumpRequestGeneration(id);
      this.acceptRequest(updated);
      return updated.state === "dismissed";
    } catch (error) {
      if (this.lifetime.signal.aborted || generation !== this.requestGeneration(id)) return false;
      if (
        needsRefreshAfterError(error) ||
        (error instanceof DokodServerError && ["ABORTED", "FAILED_PRECONDITION"].includes(error.reason))
      ) {
        try {
          const latest = await this.client.getRequest(id, this.lifetime.signal);
          if (this.lifetime.signal.aborted || generation !== this.requestGeneration(id)) return false;
          this.bumpRequestGeneration(id);
          this.acceptRequest(latest);
          if (latest.state === "dismissed") return true;
        } catch {
          // Keep original error visible below.
        }
      }
      const reason = formatError(error, t("computers.customMcp.errors.dismissRequestFailed"));
      if (form && this.store.forms[id] === form) form.error = reason;
      toast.error(reason);
      return false;
    } finally {
      if (!this.lifetime.signal.aborted) {
        delete this.store.dismissingRequestIds[id];
      }
    }
  }

  async continueRequest(id: string): Promise<void> {
    const form = this.store.forms[id];
    if (!form || form.pending || this.store.dismissingRequestIds[id] || this.lifetime.signal.aborted) return;
    const generation = this.bumpRequestGeneration(id);
    form.pending = true;
    form.error = "";
    try {
      const updated = await this.client.continueRequest(id, this.lifetime.signal);
      if (this.lifetime.signal.aborted || generation !== this.requestGeneration(id)) return;
      this.acceptRequest(updated);
    } catch (error) {
      if (this.lifetime.signal.aborted || generation !== this.requestGeneration(id)) return;
      if (needsRefreshAfterError(error) || (error instanceof DokodServerError && error.reason === "FAILED_PRECONDITION")) {
        try {
          const latest = await this.client.getRequest(id, this.lifetime.signal);
          if (this.lifetime.signal.aborted || generation !== this.requestGeneration(id)) return;
          this.acceptRequest(latest);
          if (latest.acceptedInputId) return;
        } catch {
          // Keep original error visible.
        }
      }
      form.error = formatError(error, t("computers.customMcp.errors.continueRequestFailed"));
    } finally {
      if (!this.lifetime.signal.aborted && generation === this.requestGeneration(id)) form.pending = false;
    }
  }

  dispose(): void {
    this.lifetime.abort();
    for (const watcher of this.oauthWatchers.values()) watcher.controller.abort();
    this.oauthWatchers.clear();
    this.serverUpdateChains.clear();
    this.pendingDeleteIds.clear();
    this.store.servers = [];
    this.store.busyIds = {};
    this.store.probingIds = {};
    this.store.forms = {};
    this.store.loadingRequestIds = {};
    this.store.dismissingRequestIds = {};
    this.store.requestErrors = {};
  }

  private serverGeneration(id: string): number {
    return this.serverGenerations.get(id) ?? 0;
  }

  private bumpServerGeneration(id: string): number {
    const next = this.serverGeneration(id) + 1;
    this.serverGenerations.set(id, next);
    return next;
  }

  private requestGeneration(id: string): number {
    return this.requestGenerations.get(id) ?? 0;
  }

  private bumpRequestGeneration(id: string): number {
    const next = this.requestGeneration(id) + 1;
    this.requestGenerations.set(id, next);
    return next;
  }

  private enqueueServerUpdate<T>(id: string, run: () => Promise<T>): Promise<T> {
    const prev = this.serverUpdateChains.get(id) ?? Promise.resolve();
    const next = prev.catch(() => undefined).then(run);
    const tail = next.finally(() => {
      if (this.serverUpdateChains.get(id) === tail) {
        this.serverUpdateChains.delete(id);
      }
    });
    this.serverUpdateChains.set(id, tail);
    return next;
  }

  private upsertServer(server: CustomMCPServer): void {
    const idx = this.store.servers.findIndex((s) => s.id === server.id);
    if (idx >= 0) {
      this.store.servers[idx] = server;
    } else {
      this.store.servers.push(server);
    }
  }

  private acceptRequest(request: CustomMCPRequest): void {
    const existing = this.store.forms[request.id];
    const isDismissed = request.state === "dismissed";
    if (isDismissed && request.serverId) {
      const watcher = this.oauthWatchers.get(request.serverId);
      if (watcher?.requestId === request.id) watcher.controller.abort();
    }
    const connected = request.serverStatus === "connected" && request.serverEnabled;
    const isNeedsAuth = request.serverStatus === "needs_authorization";
    const isStepUp = request.requiredScopes.length > 0;
    if (existing) {
      existing.request = request;
      if (request.serverStatus) {
        existing.serverStatus = request.serverStatus;
        existing.toolCount = request.serverToolCount;
      }
      const clearWaiting =
        isDismissed ||
        (isStepUp
          ? request.state !== "pending" || Boolean(request.acceptedInputId || request.continuationError)
          : Boolean(request.acceptedInputId || request.continuationError || connected || !isNeedsAuth));
      if (clearWaiting) {
        existing.waitingAuth = false;
        existing.authorizeUrl = "";
        existing.authorizeExpiresAtMs = 0;
      }
      // A continuation with a recorded outcome shows that outcome, not the
      // failure of an attempt the server finished after all.
      if (isDismissed || request.acceptedInputId || request.continuationError) {
        existing.error = "";
      }
    } else {
      this.store.forms[request.id] = {
        request,
        pending: false,
        continueThread: false,
        waitingAuth: false,
        authorizeUrl: "",
        authorizeExpiresAtMs: 0,
        serverStatus: request.serverStatus,
        toolCount: request.serverToolCount,
        error: "",
        note: "",
      };
    }
  }

  private openOAuthWindow(
    serverId: string,
    auth: CustomMCPAuthorization,
    options?: { requestId?: string; stepUp?: boolean; onAuthorized?: () => void },
  ): void {
    if (typeof window !== "undefined") {
      window.open(auth.authorizeUrl, "_blank", "noopener,noreferrer");
    }
    const state = extractStateFromAuthorizeUrl(auth.authorizeUrl);
    this.oauthWatchers.get(serverId)?.controller.abort();
    if (!state) return;
    const expiresAt = parseExpiresAtMs(auth.expiresAtUnixMs);
    const remaining = expiresAt ? expiresAt - Date.now() : maxOAuthWatchMs;
    if (remaining <= 0) return;
    const watcher = new AbortController();
    const entry = { controller: watcher, requestId: options?.requestId };
    const timeout = setTimeout(() => watcher.abort(), Math.min(remaining, maxOAuthWatchMs));
    this.oauthWatchers.set(serverId, entry);
    const channel = typeof BroadcastChannel === "undefined"
      ? null : new BroadcastChannel(customMCPOAuthChannelName(state));
    let retries = 0;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    watcher.signal.addEventListener("abort", () => {
      clearTimeout(retryTimer);
      clearTimeout(timeout);
      channel?.close();
      if (this.oauthWatchers.get(serverId) === entry) {
        this.oauthWatchers.delete(serverId);
      }
    }, { once: true });

    let callbackReceived = false;
    let checking = false;
    let checkAgain = false;
    const verify = async () => {
      if (watcher.signal.aborted || checking) return;
      clearTimeout(retryTimer);
      checking = true;
      try {
        do {
          checkAgain = false;
          if (options?.stepUp && options.requestId) {
            let latest: CustomMCPRequest;
            try {
              latest = await this.client.getRequest(options.requestId, watcher.signal);
            } catch {
              const delay = oauthReadRetryDelaysMs[retries];
              if (callbackReceived && !checkAgain && delay !== undefined) {
                retries++;
                retryTimer = setTimeout(verify, delay);
              }
              continue;
            }
            if (watcher.signal.aborted) return;
            this.acceptRequest(latest);
            if (latest.state !== "approved") {
              if (callbackReceived) {
                channel?.postMessage("received");
                const form = this.store.forms[options.requestId];
                if (form?.authorizeUrl === auth.authorizeUrl) {
                  form.waitingAuth = false;
                  form.authorizeUrl = "";
                  form.authorizeExpiresAtMs = 0;
                }
                watcher.abort();
                return;
              }
              continue;
            }
            if (callbackReceived) channel?.postMessage("received");
            watcher.abort();
            const form = this.store.forms[options.requestId];
            if (form) {
              form.waitingAuth = false;
              form.authorizeUrl = "";
              form.authorizeExpiresAtMs = 0;
              form.note = t("computers.customMcp.notes.authSynced");
            }
            void this.loadServers({ force: true });
            options.onAuthorized?.();
            return;
          }
          const joinedRead = this.serversRead !== null;
          let rows = await this.readServers();
          if (watcher.signal.aborted) return;
          let server = rows?.find(row => row.id === serverId);
          if (joinedRead && server?.status !== "connected") {
            rows = await this.readServers();
            if (watcher.signal.aborted) return;
            server = rows?.find(row => row.id === serverId);
          }
          if (!rows) {
            const delay = oauthReadRetryDelaysMs[retries];
            if (callbackReceived && !checkAgain && delay !== undefined) {
              retries++;
              retryTimer = setTimeout(verify, delay);
            }
            continue;
          }
          if (!server) {
            watcher.abort();
            return;
          }
          if (server.status !== "connected") continue;
          if (callbackReceived) channel?.postMessage("received");
          watcher.abort();
          const requestId = options?.requestId;
          if (requestId) {
            const form = this.store.forms[requestId];
            if (form?.authorizeUrl === auth.authorizeUrl) {
              form.waitingAuth = false;
              form.authorizeUrl = "";
              form.authorizeExpiresAtMs = 0;
              form.note = t("computers.customMcp.notes.authSynced");
              void this.refreshRequest(requestId);
            }
          }
          options?.onAuthorized?.();
          return;
        } while (checkAgain);
      } finally {
        checking = false;
      }
    };
    if (typeof window !== "undefined" && isDesktopShell()) {
      window.addEventListener("focus", verify, { signal: watcher.signal });
    }
    if (!channel) return;
    channel.onmessage = ({ data }) => {
      if (data !== "completed" || watcher.signal.aborted) return;
      callbackReceived = true;
      if (checking) checkAgain = true;
      else void verify();
    };
  }
}

function parseExpiresAtMs(raw: string | number | undefined): number {
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? value : 0;
}

function cloneServer(server: CustomMCPServer): CustomMCPServer {
  return {
    ...server,
    headerNames: [...server.headerNames],
    tools: server.tools.map((tool) => ({ ...tool })),
  };
}

function applyServerPatch(
  server: CustomMCPServer,
  input: UpdateCustomMCPServerInput,
): CustomMCPServer {
  const next = cloneServer(server);
  if (input.displayName !== undefined) next.displayName = input.displayName;
  if (input.url !== undefined) next.url = input.url;
  if (input.transport !== undefined) next.transport = input.transport;
  if (input.enabled !== undefined) next.enabled = input.enabled;
  return next;
}

function matchesServerUpdate(
  server: CustomMCPServer,
  input: UpdateCustomMCPServerInput,
): boolean {
  // A re-read cannot confirm the contents of write-only credentials.
  if (input.authMode || input.headers || input.oauthClient) return false;
  let checked = false;
  if (input.displayName !== undefined) {
    checked = true;
    if (server.displayName !== input.displayName) return false;
  }
  if (input.url !== undefined) {
    checked = true;
    if (server.url !== input.url) return false;
  }
  if (input.transport !== undefined) {
    checked = true;
    if (server.transport !== input.transport) return false;
  }
  if (input.enabled !== undefined) {
    checked = true;
    if (server.enabled !== input.enabled) return false;
  }
  return checked;
}

function needsRefreshAfterError(error: unknown): boolean {
  return (
    !(error instanceof DokodRequestError) ||
    error.uncertain ||
    (error instanceof DokodServerError && error.reason === "ABORTED")
  );
}

function formatError(error: unknown, fallback: string): string {
  if (error instanceof DokodServerError) {
    switch (error.reason) {
      case "ABORTED":
        return t("computers.customMcp.errors.ABORTED");
      case "FAILED_PRECONDITION":
        return t("computers.customMcp.errors.FAILED_PRECONDITION");
      case "MCP_URL_NOT_ALLOWED":
        return t("computers.customMcp.errors.MCP_URL_NOT_ALLOWED");
      case "MCP_ALREADY_EXISTS":
        return t("computers.customMcp.errors.MCP_ALREADY_EXISTS");
      case "MCP_LIMIT_EXCEEDED":
        return t("computers.customMcp.errors.MCP_LIMIT_EXCEEDED");
      case "MCP_OAUTH_CLIENT_REQUIRED":
        return t("computers.customMcp.errors.MCP_OAUTH_CLIENT_REQUIRED");
      case "MCP_OAUTH_REGISTRATION_REJECTED":
        return t("computers.customMcp.errors.MCP_OAUTH_REGISTRATION_REJECTED");
      case "MCP_OAUTH_DENIED":
        return t("computers.customMcp.errors.MCP_OAUTH_DENIED");
      case "MCP_UNREACHABLE":
        return t("computers.customMcp.errors.MCP_UNREACHABLE");
      case "MCP_PROTOCOL_ERROR":
        return t("computers.customMcp.errors.MCP_PROTOCOL_ERROR");
      case "MCP_AUTH_REQUIRED":
        return t("computers.customMcp.errors.MCP_AUTH_REQUIRED");
      default:
        return errorMessage(error, fallback);
    }
  }
  return errorMessage(error, fallback);
}
