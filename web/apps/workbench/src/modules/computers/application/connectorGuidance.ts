import { DokodRequestError, DokodServerError } from "@dokod/sdk";
import { toast } from "@dokod/ui-system/components/sonner";
import { proxy } from "valtio";
import { t } from "../../../i18n";
import { errorMessage } from "../../../shared/errors";
import type {
  ConnectorGuidance,
  ConnectorGuidanceState,
  ConnectorRequestSelectResult,
} from "../contract";
import {
  isConnectorRequestContinued,
} from "../domain/connector";
import type { ComputerPort } from "../ports/computerPort";
import type { ConnectorReference } from "../domain/connectorGuidance";

export class ConnectorGuidanceService implements ConnectorGuidance {
  readonly _serviceBrand = undefined;
  readonly store = proxy<ConnectorGuidanceState>({
    reference: null,
    setupError: "",
    selecting: false,
    requests: {},
    loadingRequestIds: {},
    dismissingRequestIds: {},
    requestErrors: {},
  });
  private readonly lifetime = new AbortController();
  private lookup: AbortController | null = null;
  private readonly readingRequests = new Map<string, Promise<void>>();
  private readonly rereadRequests = new Set<string>();
  private readonly requestGenerations = new Map<string, number>();

  constructor(
    private readonly requests: Pick<ComputerPort, "selectForRequest" | "connectorRequest" | "dismissRequest">,
  ) {}

  open(reference: ConnectorReference): void {
    this.lookup?.abort();
    this.lookup = new AbortController();
    this.store.reference = reference;
    this.store.setupError = "";
    this.store.selecting = false;
  }

  async prepareSetup(key: string): Promise<boolean> {
    const reference = this.store.reference;
    if (!reference?.requestId) return true;
    const lookup = this.lookup;
    if (!lookup || this.store.selecting) return false;
    this.store.selecting = true;
    this.store.setupError = "";
    try {
      const result = await this.selectRequestWithSignal(
        reference.requestId,
        reference.threadId,
        key,
        lookup.signal,
      );
      if (lookup.signal.aborted) return false;
      if (result.status === "selected") return true;
      if (result.status === "already_continued") {
        if (this.store.reference?.requestId === reference.requestId) {
          this.store.reference = { ...reference, requestId: undefined };
        }
        return true;
      }
      if (result.error) this.store.setupError = result.error;
      return false;
    } finally {
      if (!lookup.signal.aborted) this.store.selecting = false;
    }
  }

  async selectRequest(
    requestId: string,
    threadId: string,
    key: string,
  ): Promise<ConnectorRequestSelectResult> {
    return this.selectRequestWithSignal(requestId, threadId, key, this.lifetime.signal);
  }

  private async selectRequestWithSignal(
    requestId: string,
    threadId: string,
    key: string,
    signal: AbortSignal,
  ): Promise<ConnectorRequestSelectResult> {
    if (signal.aborted || this.lifetime.signal.aborted) {
      return { status: "failed", error: "" };
    }
    const cached = this.store.requests[requestId];
    if (cached && isConnectorRequestContinued(cached)) {
      return { status: "already_continued" };
    }
    try {
      await this.requests.selectForRequest(requestId, threadId, key, signal);
      return signal.aborted || this.lifetime.signal.aborted
        ? { status: "failed", error: "" }
        : { status: "selected" };
    } catch (error) {
      if (signal.aborted || this.lifetime.signal.aborted) {
        return { status: "failed", error: "" };
      }
      if (error instanceof DokodServerError && error.reason === "FAILED_PRECONDITION") {
        await this.refreshRequest(requestId);
        if (signal.aborted || this.lifetime.signal.aborted) {
          return { status: "failed", error: "" };
        }
        const refreshed = !this.store.requestErrors[requestId];
        const latest = this.store.requests[requestId];
        if (refreshed && latest && isConnectorRequestContinued(latest)) {
          return { status: "already_continued" };
        }
      }
      return {
        status: "failed",
        error: errorMessage(error, t("computers.connectors.errors.linkTaskFailed")),
      };
    }
  }

  async dismissRequest(requestId: string): Promise<boolean> {
    if (!requestId || this.store.dismissingRequestIds[requestId] || this.lifetime.signal.aborted) {
      return false;
    }
    if (this.store.requests[requestId]?.state === "dismissed") return true;
    const generation = this.bumpRequestGeneration(requestId);
    this.store.dismissingRequestIds[requestId] = true;
    try {
      const detail = await this.requests.dismissRequest(requestId, this.lifetime.signal);
      if (this.lifetime.signal.aborted || generation !== this.requestGeneration(requestId)) return false;
      this.bumpRequestGeneration(requestId);
      this.store.requests[requestId] = detail;
      delete this.store.requestErrors[requestId];
      return detail.state === "dismissed";
    } catch (error) {
      if (this.lifetime.signal.aborted || generation !== this.requestGeneration(requestId)) return false;
      if (
        !(error instanceof DokodRequestError) ||
        error.uncertain ||
        (error instanceof DokodServerError && ["ABORTED", "FAILED_PRECONDITION"].includes(error.reason))
      ) {
        try {
          const latest = await this.requests.connectorRequest(requestId, this.lifetime.signal);
          if (this.lifetime.signal.aborted || generation !== this.requestGeneration(requestId)) return false;
          this.bumpRequestGeneration(requestId);
          this.store.requests[requestId] = latest;
          if (latest.state === "dismissed") return true;
        } catch {
          // Keep original error visible below.
        }
      }
      toast.error(errorMessage(error, t("computers.connectors.requestCard.dismissFailed")));
      return false;
    } finally {
      if (!this.lifetime.signal.aborted) {
        delete this.store.dismissingRequestIds[requestId];
      }
    }
  }

  ensureRequest(requestId: string): void {
    if (!requestId || this.lifetime.signal.aborted) return;
    if (this.store.requests[requestId] || this.readingRequests.has(requestId)) return;
    void this.refreshRequest(requestId);
  }

  async refreshRequest(requestId: string): Promise<void> {
    if (!requestId || this.lifetime.signal.aborted) return;
    const existing = this.readingRequests.get(requestId);
    if (existing) {
      this.rereadRequests.add(requestId);
      return existing;
    }
    const task = (async () => {
      do {
        this.rereadRequests.delete(requestId);
        const generation = this.requestGeneration(requestId);
        this.store.loadingRequestIds[requestId] = true;
        this.store.requestErrors[requestId] = "";
        try {
          const detail = await this.requests.connectorRequest(requestId, this.lifetime.signal);
          if (this.lifetime.signal.aborted || generation !== this.requestGeneration(requestId)) return;
          if (!(this.store.dismissingRequestIds[requestId] && detail.state === "pending")) {
            this.store.requests[requestId] = detail;
          }
          delete this.store.requestErrors[requestId];
        } catch (error) {
          if (this.lifetime.signal.aborted || generation !== this.requestGeneration(requestId)) return;
          this.store.requestErrors[requestId] =
            errorMessage(error, t("computers.connectors.errors.readRequestFailed"));
        } finally {
          if (!this.lifetime.signal.aborted) {
            delete this.store.loadingRequestIds[requestId];
          }
        }
      } while (!this.lifetime.signal.aborted && this.rereadRequests.has(requestId));
    })().finally(() => {
      this.readingRequests.delete(requestId);
    });
    this.readingRequests.set(requestId, task);
    return task;
  }

  private requestGeneration(id: string): number {
    return this.requestGenerations.get(id) ?? 0;
  }

  private bumpRequestGeneration(id: string): number {
    const next = this.requestGeneration(id) + 1;
    this.requestGenerations.set(id, next);
    return next;
  }

  close(): void {
    this.lookup?.abort();
    this.store.reference = null;
  }

  dispose(): void {
    this.lifetime.abort();
    this.readingRequests.clear();
    this.rereadRequests.clear();
    this.requestGenerations.clear();
    this.store.dismissingRequestIds = {};
    this.close();
  }
}
