import type { DokodClient } from "@dokod/sdk";
import type { AgentManagementService } from "../agent-management/contract";
import type { ThreadService as AgentThreadService } from "../agent/contract";
import type { ThreadSettingsService, ThreadSettingsSnapshot } from "./contract";
import { ThreadSettingsServiceImpl } from "./application/thread-settings-service";
import { createWebThreadSettingsApi } from "./infrastructure/web/thread-settings-api";
import type { ThreadSettingsPort } from "./ports/thread-settings";

/** The creating scope owns disposal; presentation only borrows the semantic service. */
export function createThreadSettingsService(
  threadId: string,
  input: {
    readonly api?: ThreadSettingsPort;
    readonly dokod: DokodClient;
    readonly management?: Pick<AgentManagementService, "agents">;
    readonly thread?: Pick<AgentThreadService, "store" | "refresh">;
    readonly onConfirmed?: (thread: NonNullable<ThreadSettingsSnapshot["thread"]>) => void;
  },
): ThreadSettingsService & { dispose(): void } {
  const api = input.api ?? createWebThreadSettingsApi(input.dokod, input.management);
  return new ThreadSettingsServiceImpl(
    threadId,
    api,
    input.thread,
    input.onConfirmed,
  );
}
