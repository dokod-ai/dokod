import type { WorkRegion } from "@dokod/sdk";

export interface WorkRegionPort {
  /** The regions a Cloud Computer can be created in, the default first. */
  read(signal: AbortSignal): Promise<readonly WorkRegion[]>;
}
