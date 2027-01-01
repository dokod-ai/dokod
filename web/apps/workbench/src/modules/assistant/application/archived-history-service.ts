import type { ArchivedTaskLifecycle } from "../ports/archived-history";

/**
 * Restores archived tasks. A task is archived by closing its Thread (which also
 * stops its running Run and delegated children).
 */
export class ArchivedHistoryService {
  declare readonly _serviceBrand: undefined;

  constructor(private readonly lifecycle: ArchivedTaskLifecycle) {}

  /** Restores an archived task by reopening its Thread; never wakes its Cloud Computer. The Workbench reports failures. */
  async unarchiveTask(threadId: string): Promise<boolean> {
    try {
      await this.lifecycle.reopenThread(threadId);
    } catch {
      return false;
    }
    return true;
  }
}
