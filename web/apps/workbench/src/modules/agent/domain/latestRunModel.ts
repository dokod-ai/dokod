import type { Thread } from "@dokod/sdk";

type RunModel = Thread["latestRunModel"];

export function newestRunModel(current: RunModel, incoming: RunModel): RunModel {
  if (!incoming) return current;
  if (!current || BigInt(incoming.runSequence) > BigInt(current.runSequence)) return incoming;
  // The Agent names the model it runs only after the Run started.
  if (
    incoming.runSequence === current.runSequence &&
    incoming.reportedModel &&
    incoming.reportedModel !== current.reportedModel
  ) return incoming;
  return current;
}

export function withLatestRunModel(thread: Thread, model: RunModel): Thread {
  const latestRunModel = newestRunModel(thread.latestRunModel, model);
  return latestRunModel === thread.latestRunModel ? thread : { ...thread, latestRunModel };
}
