import type { IpcMainInvokeEvent, Session, WebContents } from "electron";

type CacheSession = Pick<Session, "clearCache" | "clearCodeCaches" | "clearStorageData">;

/**
 * Deletes what the workbench can download or compile again: the HTTP cache, compiled scripts and
 * shaders, and the Service Worker with the build assets and offline page it stores. The storages
 * are named because leaving them out would also delete the login, settings and local data.
 */
export async function clearAppCache(partition: CacheSession): Promise<void> {
  await Promise.all([
    partition.clearCache(),
    partition.clearCodeCaches({ urls: [] }),
    partition.clearStorageData({ storages: ["serviceworkers", "cachestorage", "shadercache"] }),
  ]);
}

/** Lets the workbench clear its own partition. The browser panel's partition is never touched. */
export function attachAppCache(
  contents: WebContents,
  fromWorkbench: (event: Pick<IpcMainInvokeEvent, "senderFrame">) => boolean,
): void {
  contents.ipc.handle("app-cache:clear", async event => {
    if (!fromWorkbench(event)) return false;
    try {
      await clearAppCache(contents.session);
      return true;
    } catch (error) {
      console.warn("Could not clear the workbench cache:", error);
      return false;
    }
  });
}
