import { createAgentThreadMentionHref } from "../../../shared/chat/mentions";
import type { PromptThreadCatalog, PromptThreadMention } from "../../../shared/chat/PromptEditor";
import type { AgentWorkbenchService } from "../contract";
import { threadLabel, type Thread } from "./models";
import { isHiddenThreadOrigin } from "./threadNavigation";

function toThreadMention(thread: Thread): PromptThreadMention {
  const title = threadLabel(thread);
  return {
    kind: "thread",
    scopeId: "dokod",
    targetId: thread.id,
    href: createAgentThreadMentionHref({ agentThreadId: thread.id, label: title, scopeId: "dokod" }),
    name: title,
    title,
    scope: "my_threads",
    agentName: thread.agentKey,
    status: thread.status,
  };
}

/**
 * Builds the composer's thread catalog with O(1) hot-directory lookup,
 * debounced server cold search via SearchThreads, and HTTP-only single-Thread
 * metadata resolution (never waking any sandbox).
 */
export function composerThreadCatalog(
  workbench: Pick<AgentWorkbenchService, "peekThread" | "refreshThreads" | "searchThreads" | "taskProgress">,
  directory: { readonly loading: boolean; readonly error: string },
  currentThreadId?: string,
): PromptThreadCatalog {
  return {
    loading: directory.loading,
    error: directory.error,
    onRefresh: () => void workbench.refreshThreads(),
    async onSearch(query: string, signal: AbortSignal): Promise<readonly PromptThreadMention[]> {
      const trimmed = query.trim();
      if (!trimmed) return [];
      const page = await workbench.searchThreads(trimmed, signal, {
        includeRouter: false,
        limit: 20,
      });
      if (signal.aborted) return [];
      return page.hits
        .filter(
          (hit) =>
            hit.threadId &&
            hit.threadId !== currentThreadId &&
            !isHiddenThreadOrigin(hit.threadOrigin),
        )
        .map((hit): PromptThreadMention => {
          const hot = workbench.peekThread(hit.threadId);
          if (hot) return toThreadMention(hot);
          const title = hit.title.trim() || hit.initialTitle?.trim() || hit.threadId;
          return {
            kind: "thread",
            scopeId: "dokod",
            targetId: hit.threadId,
            href: createAgentThreadMentionHref({
              agentThreadId: hit.threadId,
              label: title,
              scopeId: "dokod",
            }),
            name: title,
            title,
            scope: "my_threads",
            agentName: "",
            status: "open",
          };
        });
    },
    peekTitle(threadId: string): string | null {
      const id = threadId.trim();
      if (!id) return null;
      const known = workbench.peekThread(id);
      return known ? threadLabel(known) : null;
    },
    async resolveTitle(threadId: string): Promise<string | null> {
      const id = threadId.trim();
      if (!id) return null;
      const known = workbench.peekThread(id);
      if (known) return threadLabel(known);
      const fetched = await workbench.taskProgress.readThreadMetadata(id);
      return fetched ? threadLabel(fetched) : null;
    },
  };
}
