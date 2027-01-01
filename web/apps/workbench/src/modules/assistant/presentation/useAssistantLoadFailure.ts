import { useCallback, useEffect, useRef, useState } from "react";
import type { AgentWorkbenchService } from "../../agent/contract";
import { ASSISTANT_SYNC_INDICATOR_MIN_DWELL_MS } from "../../../shared/assistantLastScreenCacheSchema";
import type { AssistantService } from "../application/assistant-service";

/** What the main conversation could not read, most important first. */
export type AssistantLoadFailure =
  | "signedOut"
  | "conversation"
  | "conversationStale"
  | "computers"
  | "agents"
  | "tasks";

type Stores = {
  readonly assistant: Pick<AssistantService["store"], "phase" | "error" | "homeReady">;
  readonly computers: { readonly error: string };
  readonly agents: { readonly error: string };
  readonly tasks: { readonly error: string; readonly signedOut: boolean };
};

export function assistantLoadFailure({ assistant, computers, agents, tasks }: Stores): AssistantLoadFailure | null {
  if (assistant.phase === "signed_out" || tasks.signedOut) return "signedOut";
  if (assistant.error) return assistant.homeReady ? "conversationStale" : "conversation";
  // The Agent directory reads computers and Agents together and keeps one error for both.
  if (agents.error) return computers.error ? "computers" : "agents";
  if (tasks.error) return "tasks";
  return null;
}

/** Retries whatever is failing, on request and once each time the browser comes back online. */
export function useAssistantLoadRetry(
  service: Pick<AssistantService, "store" | "refresh">,
  workbench: Pick<AgentWorkbenchService, "store" | "computers" | "management" | "refreshThreads">,
): { readonly retrying: boolean; retry(): Promise<void> } {
  const [retrying, setRetrying] = useState(false);
  const running = useRef(false);
  const retry = useCallback(async () => {
    if (running.current) return;
    running.current = true;
    setRetrying(true);
    const reads: Promise<void>[] = [];
    if (service.store.error) reads.push(service.refresh());
    if (workbench.management.store.directory.error) reads.push(workbench.management.refresh());
    if (workbench.store.error) reads.push(workbench.refreshThreads());
    // An offline read fails at once; hold the retrying state long enough to be seen.
    const dwell = new Promise<void>((resolve) => setTimeout(resolve, ASSISTANT_SYNC_INDICATOR_MIN_DWELL_MS));
    await Promise.allSettled([...reads, dwell]);
    running.current = false;
    setRetrying(false);
  }, [service, workbench]);
  useEffect(() => {
    const online = () => {
      const failure = assistantLoadFailure({
        assistant: service.store,
        computers: workbench.computers.store.directory,
        agents: workbench.management.store.directory,
        tasks: workbench.store,
      });
      if (failure && failure !== "signedOut") void retry();
    };
    window.addEventListener("online", online);
    return () => window.removeEventListener("online", online);
  }, [retry, service, workbench]);
  return { retrying, retry };
}
