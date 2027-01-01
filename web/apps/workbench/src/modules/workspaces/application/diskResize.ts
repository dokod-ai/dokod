import { DokodClientError, DokodRequestError, DokodServerError, requestTimeoutReason } from "@dokod/sdk";
import { toast } from "@dokod/ui-system/components/sonner";
import { t } from "../../../i18n";
import { errorMessage, planUpgradeRefusalOf } from "../../../shared/errors";
import { accountPlanStore, requestPlanUpgrade } from "../../../shared/planUpgrade";
import { subscribeKey } from "valtio/utils";
import type { IComputerDirectory } from "../../computer-directory/contract";
import type { WorkspaceDiskResizeState, WorkspaceSnapshot } from "../contract";
import { formatBytes } from "../domain/metrics";
import { diskChoices } from "../domain/disk";
import type { WorkspaceDisk } from "../domain/workspace";
import type { WorkspacePort } from "../ports/workspacePort";

const DISK_TERMS_CACHE_MAX_ENTRIES = 64;

/** The owner's disk expansion. Owns `activity.diskResize` and the terms cache. */
export class WorkspaceDiskResize {
  /** Latest disk expansion opened, so a slow terms read cannot fill a later one. */
  private generation = 0;
  /** In-memory SWR cache of disk expansion terms keyed by computer id. */
  private readonly termsCache = new Map<string, WorkspaceDisk>();
  private readonly termsInFlight = new Map<string, Promise<WorkspaceDisk>>();

  constructor(
    private readonly store: WorkspaceSnapshot,
    private readonly port: WorkspacePort,
    private readonly directory: Pick<IComputerDirectory, "find" | "accept" | "refreshComputer">,
    private readonly signal: AbortSignal,
    private readonly resized: (event: { computerId: string; oldDiskMib: number; newDiskMib: number }) => void,
  ) {
    // The sizes follow the plan: the ones read under another plan no longer hold, those on screen included.
    const release = subscribeKey(accountPlanStore, "plan", () => {
      this.clear();
      const { computerId, pendingMib } = this.store.activity.diskResize;
      if (computerId && !pendingMib) void this.open(computerId);
    });
    signal.addEventListener("abort", release, { once: true });
  }

  /** The computer left the directory. */
  forget(id: string): void {
    this.termsCache.delete(id);
    this.termsInFlight.delete(id);
    if (this.store.activity.diskResize.computerId === id && !this.store.activity.diskResize.pendingMib) this.close();
  }

  clear(): void {
    this.termsCache.clear();
    this.termsInFlight.clear();
  }

  private rememberTerms(id: string, terms: WorkspaceDisk): void {
    if (!id || this.signal.aborted) return;
    this.termsCache.delete(id);
    this.termsCache.set(id, { ...terms });
    while (this.termsCache.size > DISK_TERMS_CACHE_MAX_ENTRIES) {
      const oldest = this.termsCache.keys().next().value;
      if (oldest === undefined) break;
      this.termsCache.delete(oldest);
    }
  }

  private fetchTerms(id: string, options?: { force?: boolean }): Promise<WorkspaceDisk> {
    if (!options?.force) {
      const existing = this.termsInFlight.get(id);
      if (existing) return existing;
    }
    const run = this.port
      .disk(id, this.signal)
      .then((terms) => {
        if (!this.signal.aborted) this.rememberTerms(id, terms);
        return terms;
      })
      .finally(() => {
        if (this.termsInFlight.get(id) === run) this.termsInFlight.delete(id);
      });
    this.termsInFlight.set(id, run);
    return run;
  }

  /** Opens the disk expansion of a Workspace and reads its terms (SWR by computerId). */
  async open(id: string): Promise<void> {
    const { activity } = this.store;
    if (this.signal.aborted || activity.diskResize.pendingMib) return;
    const generation = ++this.generation;
    const saved = this.termsCache.get(id);
    const cached = saved && saved.diskMib >= (this.directory.find(id)?.diskMib ?? 0) ? saved : null;
    if (cached) {
      this.rememberTerms(id, cached);
      activity.diskResize = { ...emptyDiskResize(), computerId: id, terms: { ...cached }, loading: false };
    } else {
      activity.diskResize = { ...emptyDiskResize(), computerId: id, loading: true };
    }
    const state = activity.diskResize;
    try {
      const terms = await this.fetchTerms(id, { force: Boolean(cached) });
      if (this.signal.aborted || generation !== this.generation) return;
      state.terms = terms;
      state.error = "";
    } catch (error) {
      if (this.signal.aborted || generation !== this.generation) return;
      if (!cached) {
        state.error = termsMessage(error);
      } else if (
        error instanceof DokodServerError &&
        (error.reason === "NOT_FOUND" || error.reason === "UNIMPLEMENTED")
      ) {
        this.termsCache.delete(id);
        state.terms = null;
        state.error = termsMessage(error);
      }
    } finally {
      if (generation === this.generation) state.loading = false;
    }
  }

  close(): void {
    const { activity } = this.store;
    if (activity.diskResize.pendingMib) return;
    this.generation++;
    activity.diskResize = emptyDiskResize();
  }

  /**
   * Grows the open Workspace's disk to diskMib in one restart. The request
   * names that absolute size, so one repeated after a lost reply finds it
   * reached instead of growing again; an unconfirmed reply is settled by
   * rereading the record once.
   */
  async resize(diskMib: number): Promise<boolean> {
    const state = this.store.activity.diskResize;
    const id = state.computerId;
    const target = diskMib;
    if (!id || !target || state.loading || state.pendingMib) return false;
    const recordDiskMib = this.directory.find(id)?.diskMib ?? 0;
    const termsDiskMib = state.terms?.diskMib ?? 0;
    const oldDiskMib = Math.max(
      Number.isFinite(recordDiskMib) && recordDiskMib > 0 ? recordDiskMib : 0,
      Number.isFinite(termsDiskMib) && termsDiskMib > 0 ? termsDiskMib : 0,
    );
    if (target <= oldDiskMib || !diskChoices(state.terms).includes(target)) return false;
    state.pendingMib = target;
    state.askedMib = target;
    state.error = "";
    let done = false;
    let refused = false;
    let newDiskMib = target;
    try {
      const updated = await this.port.resizeDisk(id, target, this.signal);
      if (this.signal.aborted) return false;
      this.directory.accept(updated);
      newDiskMib = updated.diskMib || target;
      done = true;
    } catch (error) {
      if (this.signal.aborted) return false;
      if (outcomeUnknown(error)) {
        const refreshed = await this.directory.refreshComputer(id, this.signal);
        if (this.signal.aborted) return false;
        done = !!refreshed && refreshed.diskMib >= target;
        if (done && refreshed) newDiskMib = refreshed.diskMib;
      }
      if (!done) {
        const refusal = planUpgradeRefusalOf(error);
        refused = refusal !== "";
        if (refused) {
          // The choice stays on screen, under what lifts the refusal.
          state.error = resizeMessage(error);
          requestPlanUpgrade("disk_resize", refusal);
          // What opens covers the dialog, so the reason is said over it too.
          toast.error(state.error);
        } else {
          toast.error(resizeMessage(error));
        }
      }
    } finally {
      state.pendingMib = 0;
      if (!refused) this.close();
    }
    if (done) {
      this.termsCache.delete(id);
      this.termsInFlight.delete(id);
      toast.success(t("workspaces.metrics.expandDiskSuccess", { size: formatBytes(newDiskMib * 1024 ** 2) }));
      this.resized({ computerId: id, oldDiskMib, newDiskMib });
      // Proactively warm fresh post-resize terms without waking the Workspace.
      void this.fetchTerms(id, { force: true }).catch(() => undefined);
    }
    return done;
  }
}

export function emptyDiskResize(): WorkspaceDiskResizeState {
  return { computerId: "", terms: null, loading: false, pendingMib: 0, askedMib: 0, error: "" };
}

/** The change may or may not have been applied: the reply never arrived or the server failed mid-way. */
function outcomeUnknown(error: unknown): boolean {
  return (
    error instanceof DokodRequestError &&
    (error.uncertain || (error instanceof DokodClientError && error.kind === requestTimeoutReason))
  );
}

function termsMessage(error: unknown): string {
  if (error instanceof DokodServerError) {
    switch (error.reason) {
      case "UNIMPLEMENTED":
        return t("workspaces.errors.resizeDiskUnsupported");
      case "NOT_FOUND":
        return t("workspaces.errors.workspaceNotFound");
    }
  }
  return errorMessage(error);
}

function resizeMessage(error: unknown): string {
  if (error instanceof DokodServerError) {
    switch (error.reason) {
      case "PERMISSION_DENIED":
        return t("workspaces.errors.resizeDiskOwnerOnly");
      case "UNIMPLEMENTED":
        return t("workspaces.errors.resizeDiskUnsupported");
      case "INVALID_ARGUMENT":
      // The provider has no room for the size now; the disk is as it was.
      case "FAILED_PRECONDITION":
        return t("workspaces.errors.resizeDiskRefused");
      case "NOT_FOUND":
        return t("workspaces.errors.workspaceNotFound");
    }
  }
  return errorMessage(error);
}
