import type { OutputSearchResult } from "@dokod/sdk";
import type {
  HomeOutputItem,
  HomeOutputLocateTarget,
} from "../domain/homeOutputs";

/**
 * Read-only port for Home right-rail outputs (`GET /v1/search/outputs`).
 * Reads dokod database snapshots only; never wakes a sandbox or renews a lease.
 */
export interface HomeOutputsApiPort {
  outputs(
    query: string,
    signal: AbortSignal,
    options?: {
      readonly cursor?: string;
    },
  ): Promise<OutputSearchResult>;
}

/** Host-provided openers so the Outputs service handles activation without UI coupling. */
export interface HomeOutputsActionsPort {
  openDriveItem(driveItemId: string): void;
  openAttachment(item: HomeOutputItem): void;
  openWebPreview(url: string): boolean;
  openExternalUrl(url: string): void;
  locateConversation(target: HomeOutputLocateTarget): void;
}

/**
 * Host-provided read-only thumbnail resolver for Home Outputs rows.
 * Only resolves existing preview thumbnails / screenshots / cached video posters;
 * never downloads original files or substitutes full original images.
 */
export interface HomeOutputsThumbnailsPort {
  canResolveThumbnail(item: HomeOutputItem): boolean;
  peekThumbnailUrl(item: HomeOutputItem): string | null;
  resolveThumbnailUrl(item: HomeOutputItem, signal: AbortSignal): Promise<string | null>;
  markThumbnailFailed?(item: HomeOutputItem): void;
}
