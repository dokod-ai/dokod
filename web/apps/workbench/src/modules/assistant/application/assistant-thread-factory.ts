import type { DokodClient } from "@dokod/sdk";
import type { AgentWorkbenchService, ThreadService } from "../../agent/contract";
import { createThreadSettingsService } from "../../threads/composition";
import type { ThreadFactory } from "../ports/assistant";

export function createAssistantThreadFactory(input: {
  readonly dokod: DokodClient;
  readonly workbench?: AgentWorkbenchService;
  readonly onConfirmedRouterSettings: (
    value: NonNullable<ReturnType<typeof createThreadSettingsService>["store"]["thread"]>,
  ) => void;
  readonly createSettings?: typeof createThreadSettingsService;
}): ThreadFactory {
  const createSettings = input.createSettings ?? createThreadSettingsService;
  // Router settings prepare writes for the same account-owned Thread even
  // when its view is detached. Only the observation follows the selected tab.
  // Entries are keyed by each active Router's current Thread and retired
  // automatically if the backing ThreadService is reclaimed/disposed.
  type SettingsEntry = {
    thread: ThreadService;
    settings: ReturnType<typeof createThreadSettingsService>;
    retained: boolean;
    observers: number;
    retiring: boolean;
    dispose(): void;
  };
  const threadSettings = new Map<string, SettingsEntry>();
  const disposeWhenIdle = (id: string, entry: SettingsEntry): void => {
    if (entry.retained || entry.observers > 0 || threadSettings.get(id) !== entry) return;
    if (!entry.settings.hasPendingSave?.()) {
      threadSettings.delete(id);
      entry.dispose();
      return;
    }
    if (entry.retiring) return;
    entry.retiring = true;
    void (async () => {
      try {
        while (entry.settings.hasPendingSave?.()) {
          await entry.settings.prepareSend();
        }
      } catch {
        // Best-effort settle before disposal.
      } finally {
        entry.retiring = false;
        if (
          !entry.retained &&
          entry.observers === 0 &&
          !entry.settings.hasPendingSave?.() &&
          threadSettings.get(id) === entry
        ) {
          threadSettings.delete(id);
          entry.dispose();
        }
      }
    })();
  };
  return {
    async observe(threadId, routerConversationId, signal, initialSnapshot, viewMode, conversationReader) {
      const observation = await input.workbench!.observeThread(
        threadId,
        signal,
        initialSnapshot,
        routerConversationId
          ? { viewMode: "dialogue", ...(conversationReader ? { conversationReader } : {}) }
          : viewMode
            ? { viewMode, ...(conversationReader ? { conversationReader } : {}) }
            : conversationReader
              ? { conversationReader }
              : undefined,
      );
      const thread = observation.thread;
      const router = thread.store.thread.origin === "router";
      if (router && routerConversationId) thread.configureRouterConversation(routerConversationId);
      let entry = threadSettings.get(threadId);
      if (entry && entry.thread !== thread) {
        threadSettings.delete(threadId);
        entry.dispose();
        entry = undefined;
      }
      if (!entry) {
        const settings = createSettings(threadId, {
          thread,
          dokod: input.dokod,
          management: input.workbench?.management,
          ...(router ? {
            onConfirmed: value => input.onConfirmedRouterSettings(value),
          } : {}),
        });
        let disposedEntry = false;
        let releaseSettings = () => {};
        const created: SettingsEntry = {
          thread,
          settings,
          retained: false,
          observers: 0,
          retiring: false,
          dispose() {
            if (disposedEntry) return;
            disposedEntry = true;
            settings.dispose();
            releaseSettings();
          },
        };
        releaseSettings = thread.configureComposerSettings(settings, () => {
          if (threadSettings.get(threadId) === created) {
            threadSettings.delete(threadId);
          }
          created.dispose();
        });
        entry = created;
        threadSettings.set(threadId, entry);
      }
      const owned = entry;
      if (router && routerConversationId) owned.retained = true;
      owned.observers++;
      let disposed = false;
      return {
        thread,
        settings: owned.settings,
        initialRead: () => observation.opened,
        dispose() {
          if (disposed) return;
          disposed = true;
          observation.release();
          owned.observers--;
          disposeWhenIdle(threadId, owned);
        },
      };
    },
    prefetchDialogue(threadId) {
      input.workbench?.prefetchThread(threadId, { viewMode: "dialogue" });
    },
    hasPrefetchedDialogue(threadId) {
      return input.workbench?.hasPrefetchedSnapshot(threadId, "dialogue") ?? false;
    },
    pendingDialogue(threadId) {
      return input.workbench?.pendingThreadPrefetch(threadId, "dialogue");
    },
    reconcileRouters(threadIds) {
      const active = new Set(threadIds);
      for (const [id, entry] of threadSettings) {
        if (!entry.retained || active.has(id)) continue;
        entry.retained = false;
        disposeWhenIdle(id, entry);
      }
    },
    dispose() {
      for (const entry of threadSettings.values()) entry.dispose();
      threadSettings.clear();
    },
  };
}
