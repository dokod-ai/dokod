import { proxy } from "valtio/vanilla";
import type { WorkspaceMetrics } from "../domain/metrics";
import type { WorkspacePort } from "../ports/workspacePort";
import { emptyDetail, WorkspaceDetails } from "./details";

/** A second copy of each computer's last metrics, read when its disk is resized. */
export class WorkspaceResourceStatus {
  private readonly store = proxy(emptyDetail(""));
  private readonly details: WorkspaceDetails;

  constructor(
    port: WorkspacePort,
    signal: AbortSignal,
    acceptMetrics?: (computerId: string, metrics: WorkspaceMetrics) => boolean,
  ) {
    this.details = new WorkspaceDetails({ detail: this.store }, port, signal, undefined, acceptMetrics);
  }

  cachedMetrics(computerId: string): WorkspaceMetrics | null {
    return this.details.cachedMetrics(computerId);
  }

  applyMetrics(computerId: string, metrics: WorkspaceMetrics): void {
    this.details.applyMetrics(computerId, metrics);
  }

  supersedeMetrics(computerId: string): void {
    this.details.supersedeMetrics(computerId);
  }

  forget(computerId: string): void {
    this.details.forget(computerId);
  }

  close(): void {
    this.details.cancelMetrics();
  }
}
