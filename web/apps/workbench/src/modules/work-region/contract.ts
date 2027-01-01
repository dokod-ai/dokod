import { createDecorator } from "@dokod/infra/di";
import type { WorkRegion } from "@dokod/sdk";

export type { WorkRegion } from "@dokod/sdk";

export interface WorkRegionState {
  /** idle until the first read; a deployment without choices stays "ready" with no regions. */
  readonly status: "idle" | "loading" | "ready" | "error";
  /** Where a new Cloud Computer goes unless another region is picked; "" until read, or when there is no choice. */
  readonly workRegion: WorkRegion | "";
  /** Regions a Cloud Computer can be created in, the default first; empty means the choice is off. */
  readonly workRegions: readonly WorkRegion[];
  readonly error: string;
}

/** The 工作地域 of new Cloud Computers: that of the account's most recently used one, else the default region. */
export interface WorkRegionService {
  readonly _serviceBrand: undefined;
  readonly store: WorkRegionState;
  load(): Promise<void>;
}

export const IWorkRegion = createDecorator<WorkRegionService>("dokod-work-region");
