import { DokodServerError, dokodRequestTimeoutMs } from "@dokod/sdk";
import { proxy } from "valtio/vanilla";
import type { Snapshot } from "valtio";
import type {
  DriveItemIconHint,
  DriveItemSummaryCatalogSnapshot,
  IDriveItemSummaryCatalog,
} from "../contract";
import { failure, isAborted, type DriveItem } from "../domain/models";
import type { DriveApi } from "../ports/drive";

const STALE_MS = 15_000;

export class DriveItemSummaryCatalogService implements IDriveItemSummaryCatalog {
  declare readonly _serviceBrand: undefined;
  readonly store: Snapshot<DriveItemSummaryCatalogSnapshot>;
  private readonly state = proxy<DriveItemSummaryCatalogSnapshot>({ entries: {}, hints: {} });
  private readonly lifetime = new AbortController();
  private readonly inflight = new Map<string, AbortController>();
  private readonly savedListeners = new Set<(item: DriveItem) => void>();

  constructor(private readonly api: Pick<DriveApi, "item">) {
    this.store = this.state;
  }

  ensure(id: string): void {
    const key = id.trim();
    if (!key || this.lifetime.signal.aborted) return;
    if (this.inflight.has(key)) return;
    const existing = this.state.entries[key];
    if (
      existing &&
      existing.status !== "loading" &&
      Date.now() - existing.fetchedAt < STALE_MS
    ) {
      return;
    }
    const controller = new AbortController();
    const signal = AbortSignal.any([
      controller.signal,
      this.lifetime.signal,
      AbortSignal.timeout(dokodRequestTimeoutMs),
    ]);
    this.inflight.set(key, controller);
    if (!existing) {
      this.state.entries[key] = {
        status: "loading",
        item: null,
        error: "",
        fetchedAt: 0,
      };
    }
    void this.api
      .item(key, signal)
      .then((item) => {
        if (controller.signal.aborted || this.lifetime.signal.aborted) return;
        this.upsert(item);
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || this.lifetime.signal.aborted || isAborted(error)) {
          return;
        }
        if (error instanceof DokodServerError && error.reason === "DRIVE_ITEM_NOT_FOUND") {
          this.state.entries[key] = {
            status: "not-found",
            item: null,
            error: "",
            fetchedAt: Date.now(),
          };
          return;
        }
        const current = this.state.entries[key];
        if (current?.status === "ready" && current.item) {
          current.fetchedAt = Date.now();
          return;
        }
        this.state.entries[key] = {
          status: "error",
          item: null,
          error: failure(error),
          fetchedAt: Date.now(),
        };
      })
      .finally(() => {
        if (this.inflight.get(key) === controller) {
          this.inflight.delete(key);
        }
      });
  }

  upsert(item: DriveItem): void {
    if (this.lifetime.signal.aborted || !item.id) return;
    this.state.entries[item.id] = {
      status: "ready",
      item,
      error: "",
      fetchedAt: Date.now(),
    };
  }

  seed(items: readonly DriveItemIconHint[]): void {
    if (this.lifetime.signal.aborted) return;
    for (const item of items) {
      if (!item.id) continue;
      this.state.hints[item.id] = {
        id: item.id,
        name: item.name,
        kind: item.kind,
        contentSourceType: item.contentSourceType,
        contentType: item.contentType,
      };
    }
  }

  notifyItemSaved(item: DriveItem): void {
    if (this.lifetime.signal.aborted || !item.id) return;
    this.upsert(item);
    for (const listener of [...this.savedListeners]) {
      listener(item);
    }
  }

  onItemSaved(listener: (item: DriveItem) => void): () => void {
    if (this.lifetime.signal.aborted) return () => {};
    this.savedListeners.add(listener);
    return () => {
      this.savedListeners.delete(listener);
    };
  }

  dispose(): void {
    if (this.lifetime.signal.aborted) return;
    this.lifetime.abort();
    for (const controller of this.inflight.values()) {
      controller.abort();
    }
    this.inflight.clear();
    this.savedListeners.clear();
  }
}
