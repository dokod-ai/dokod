import type { DokodClient } from "@dokod/sdk";
import { ServiceOwnership, type ServiceRegistry } from "@dokod/infra/di";
import { ITaskTranscript, TaskTranscript } from "./application/taskTranscript";

export function registerTaskTranscript(registry: ServiceRegistry, dokod: DokodClient, threadId: string) {
  registry.registerInstance(ITaskTranscript, new TaskTranscript(dokod.thread, threadId), {
    ownership: ServiceOwnership.Owned,
  });
}
