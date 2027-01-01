import type { Computer, ComputerPage, DeleteComputerOptions, WorkRegion } from "@dokod/sdk";

/** A Cloud Computer size the account plans publish. */
export interface CloudComputerSize {
  readonly cpuCount: number;
  readonly memoryMib: number;
}

/**
 * The account's computer directory (`/v1/computer`, both kinds). Reads are
 * dokod metadata only: they never wake, renew or probe a computer. Every
 * request ends: a reply that does not arrive in time fails with
 * REQUEST_TIMEOUT (uncertain for changes).
 */
export interface ComputerDirectoryPort {
  /** One page in creation order, with each record's retained card metrics. */
  list(offset: number, signal: AbortSignal): Promise<ComputerPage>;
  /** One record, without metrics. */
  get(id: string, signal: AbortSignal): Promise<Computer>;
  /** Records a Cloud Computer of size in workRegion (each the default when omitted) and answers before it starts. */
  create(name: string, signal: AbortSignal, size?: CloudComputerSize, workRegion?: WorkRegion): Promise<Computer>;
  /** Owner display name. Does not start, renew or inspect the computer. */
  rename(id: string, name: string, signal: AbortSignal): Promise<Computer>;
  /** Chooses the Cloud Computers the plan keeps while it suspends others. Starts none. */
  keep(ids: readonly string[], signal: AbortSignal): Promise<void>;
  /**
   * Deletes a computer: destroys a Cloud Computer, unbinds a local one.
   * `options.clearRouterProfile` explicitly clears the account's RouterProfile
   * when it still targets this computer (without archiving conversations).
   */
  remove(id: string, signal: AbortSignal, options?: DeleteComputerOptions): Promise<void>;
}
