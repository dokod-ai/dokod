import type { Thread } from "@dokod/sdk";

/** Task restore goes through the Workbench's Thread lifecycle, which also reports failures. */
export interface ArchivedTaskLifecycle {
  reopenThread(id: string): Promise<Thread>;
}
