import { proxy } from "valtio/vanilla";
import { DokodServerError, type AutomationClient } from "@dokod/sdk";
import { t } from "../../../i18n";
import { errorMessage } from "../../../shared/errors";
import type {
  Automation,
  AutomationSummaryCatalog as Contract,
  AutomationSummaryCatalogSnapshot,
} from "../contract";

const STALE_MS = 5_000;

export class AutomationSummaryCatalogService implements Contract {
  readonly _serviceBrand = undefined;
  readonly store = proxy<AutomationSummaryCatalogSnapshot>({ entries: {} });
  private readonly lifetime = new AbortController();
  private readonly inflight = new Map<string, AbortController>();

  constructor(private readonly definitions: Pick<AutomationClient, "get">) {}

  ensure(id: string): void {
    const key = id.trim();
    if (!key || this.lifetime.signal.aborted) return;
    if (this.inflight.has(key)) return;
    const existing = this.store.entries[key];
    if (
      existing &&
      existing.status !== "loading" &&
      Date.now() - existing.fetchedAt < STALE_MS
    ) {
      return;
    }
    const controller = new AbortController();
    const onAbort = () => controller.abort();
    this.lifetime.signal.addEventListener("abort", onAbort, { once: true });
    this.inflight.set(key, controller);
    if (existing && existing.status !== "loading") {
      existing.refreshing = true;
    } else {
      this.store.entries[key] = {
        status: "loading",
        item: null,
        refreshing: false,
        error: "",
        fetchedAt: 0,
      };
    }
    void this.definitions
      .get(key, controller.signal)
      .then((item) => {
        if (controller.signal.aborted || this.lifetime.signal.aborted) return;
        if (item.state === "deleted") {
          this.markDeleted(key);
          return;
        }
        this.upsert(item);
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || this.lifetime.signal.aborted) return;
        if (
          error instanceof DokodServerError &&
          error.reason === "NOT_FOUND"
        ) {
          this.markDeleted(key);
          return;
        }
        const current = this.store.entries[key];
        if (current && current.status === "ready" && current.item) {
          current.refreshing = false;
          current.fetchedAt = Date.now();
          return;
        }
        this.store.entries[key] = {
          status: "error",
          item: null,
          refreshing: false,
          error: errorMessage(error, t("automations.service.summaryReadFailed")),
          fetchedAt: Date.now(),
        };
      })
      .finally(() => {
        this.lifetime.signal.removeEventListener("abort", onAbort);
        if (this.inflight.get(key) === controller) {
          this.inflight.delete(key);
        }
      });
  }

  upsert(item: Automation): void {
    if (this.lifetime.signal.aborted || !item.id) return;
    this.store.entries[item.id] = {
      status: item.state === "deleted" ? "not-found" : "ready",
      item: item.state === "deleted" ? null : item,
      refreshing: false,
      error: "",
      fetchedAt: Date.now(),
    };
  }

  markDeleted(id: string): void {
    const key = id.trim();
    if (this.lifetime.signal.aborted || !key) return;
    this.store.entries[key] = {
      status: "not-found",
      item: null,
      refreshing: false,
      error: "",
      fetchedAt: Date.now(),
    };
  }

  dispose(): void {
    if (this.lifetime.signal.aborted) return;
    this.lifetime.abort();
    for (const controller of this.inflight.values()) {
      controller.abort();
    }
    this.inflight.clear();
  }
}
