import type { IComputerDirectory } from "../../computer-directory/contract";
import { isLocalComputer } from "../../computer-directory/contract";
import type { ComputerViewSnapshot, IComputerView } from "../contract";
import type { WorkspaceMetrics } from "../domain/metrics";
import { workspaceDetailTabs, workspaceDirectory, type WorkspaceTab } from "../domain/workspace";
import type { WorkspacePort } from "../ports/workspacePort";
import { emptyDetail, WorkspaceDetails } from "./details";
import { WorkspaceFileView } from "./files";
import type { RuntimeDirectory } from "./terminal";

export function emptyComputerView(): ComputerViewSnapshot {
  return {
    view: { computerId: "", tab: "tasks" },
    detail: emptyDetail(""),
    files: { computerId: "", path: "", phase: "idle", error: "", refusal: "", entries: [], waking: false },
  };
}

/**
 * One place that shows a computer: which computer and tab it is on, and what
 * was read for them. Each place has its own, so opening a computer in one never
 * moves another. Owns `view`, `detail` and `files` of the store it is given.
 */
export class ComputerView implements IComputerView {
  readonly details: WorkspaceDetails;
  private readonly files: WorkspaceFileView;

  constructor(
    readonly store: ComputerViewSnapshot,
    private readonly directory: IComputerDirectory,
    port: WorkspacePort,
    runtime: RuntimeDirectory,
    private readonly signal: AbortSignal,
    onMetrics: (computerId: string, metrics: WorkspaceMetrics) => void,
    acceptMetrics: (computerId: string, metrics: WorkspaceMetrics) => boolean,
  ) {
    this.details = new WorkspaceDetails(store, port, signal, onMetrics, acceptMetrics);
    this.files = new WorkspaceFileView(store, port, runtime, signal);
  }

  /** Drops a computer that left the directory, with everything shown for it. */
  forget(id: string): void {
    if (this.store.view.computerId === id) this.store.view.computerId = "";
    if (this.store.detail.computerId === id) this.details.show("");
    this.details.forget(id);
    this.files.forget(id);
  }

  select(id: string): void {
    if (this.signal.aborted || this.store.view.computerId === id) return;
    this.details.show("");
    this.store.view.computerId = id;
    const kind = this.directory.find(id)?.kind ?? "";
    const tabs = workspaceDetailTabs(kind);
    if (isLocalComputer(kind) || !tabs.includes(this.store.view.tab)) {
      this.store.view.tab = tabs[0];
    }
  }

  inspect(computerId: string): void {
    if (this.signal.aborted || !computerId) return;
    this.details.show(computerId);
    this.loadTab(computerId, this.store.view.tab);
  }

  showTab(tab: WorkspaceTab, directory?: string): void {
    if (this.signal.aborted) return;
    const computerId = this.store.view.computerId;
    const kind = this.directory.find(computerId)?.kind ?? "";
    if (!workspaceDetailTabs(kind).includes(tab)) return;
    if (tab !== "status") this.details.cancelMetrics();
    if (tab !== "usage") this.details.cancelUsage();
    this.store.view.tab = tab;
    if (computerId && computerId === this.store.detail.computerId) {
      this.loadTab(computerId, tab, directory);
    }
  }

  showFiles(id: string, directory = "."): void {
    if (!this.signal.aborted) this.files.show(id, workspaceDirectory(directory, this.directory.find(id)) ?? "");
  }

  wakeFiles(id: string, directory = "."): Promise<void> {
    const path = workspaceDirectory(directory, this.directory.find(id));
    if (this.signal.aborted || !path) return Promise.resolve();
    return this.files.wake(id, path);
  }

  refreshFiles(): void {
    if (!this.signal.aborted) this.files.refresh();
  }

  loadOlderUsage(): void {
    const { computerId, usage } = this.store.detail;
    if (!this.signal.aborted && usage.cursor && !usage.refreshing) void this.details.loadUsage(computerId, true);
  }

  loadOlderTasks(): void {
    const { computerId, tasks } = this.store.detail;
    if (!this.signal.aborted && tasks.cursor && !tasks.refreshing) this.details.loadTasks(computerId, true);
  }

  /** Showing a tab reads observations only. The terminal needs the user's connect. */
  private loadTab(computerId: string, tab: WorkspaceTab, directory?: string): void {
    if (tab === "usage") void this.details.loadUsage(computerId);
    if (tab === "tasks") this.details.loadTasks(computerId);
    if (tab === "status") {
      void this.directory.refreshComputer(computerId);
      void this.details.loadMetrics(computerId);
    }
    if (tab === "files") this.showFiles(computerId, directory);
  }
}
