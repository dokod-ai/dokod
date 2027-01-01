import { waitFor } from "./wait.js";
import type { DokodTransport, FromUser } from "../transport/client.js";
import { decodeAttachment } from "./threads.js";
import { DokodClientError } from "../transport/errors.js";
import type { AgentExecuteClient } from "./execute-contract.js";
import type { ReplyTarget, CancelRunResult, InputBlock, InputMentions, QueuedInput, Interaction, Receipt, RunResult, Run } from "./models.js";

export const mentionPayload = (mentions?: InputMentions) => ({
  ...(mentions?.messageQuotes?.length ? { messageQuotes: mentions.messageQuotes } : {}),
  ...(mentions?.websiteComments?.length ? { websiteComments: mentions.websiteComments } : {}),
});

export const readQueuedInput = (wire: QueuedInput): QueuedInput => ({
  ...wire,
  content: wire.content ?? [],
});

export function createAgentExecuteClient({ api }: DokodTransport<"agentExecute">, fromUser: FromUser): AgentExecuteClient {
  const runInput = (
    inputId: string,
    content: InputBlock[],
    replyTo?: ReplyTarget,
    mentions?: InputMentions,
  ) => ({
    inputId, content, replyTo,
    ...mentionPayload(mentions),
  });
  const run = async (id: string, signal: AbortSignal): Promise<RunResult> => {
    const result = await api.getRun<RunResult>(signal, { path: { id } });
    if (
      !result.run ||
      result.run.id !== id ||
      typeof result.run.state !== "string"
    )
      throw new DokodClientError(
        "Invalid Run response",
        200,
        "INVALID_RESPONSE",
      );
    return {
      ...result,
      interactions: result.interactions ?? [],
      guidance: result.guidance ?? [],
    };
  };
  const queuedInput = (id: string, signal: AbortSignal) =>
    api.getQueuedInput<QueuedInput>(signal, { path: { id } }).then(readQueuedInput);
  return {
    run,
    async runs(id, afterOrder, pageSize, signal) {
      const page = await api.listRuns<{ runs?: Run[]; nextAfterOrder?: string }>(signal, {
        path: { id },
        query: { pageSize, afterOrder: afterOrder || undefined },
      });
      return { runs: page.runs ?? [], nextAfterOrder: page.nextAfterOrder ?? "0" };
    },
    waitForRun: (id, waitMs, signal) =>
      waitFor(
        (signal) => run(id, signal),
        (result) =>
          ["completed", "failed", "canceled", "interrupted"].includes(
            result.run.state,
          ) ||
          result.interactions.some((item) => item.status === "pending"),
        waitMs,
        signal,
      ),
    waitForInput: (id, waitMs, signal) =>
      waitFor(
        (signal) => queuedInput(id, signal),
        // A blocked queued input waits for the user to retry.
        (result) =>
          result.state !== "queued" ||
          (!!result.errorClass &&
            result.errorClass !== "FAILURE_CLASS_UNSPECIFIED"),
        waitMs,
        signal,
      ),
    runOutputs: async (threadId, runId, signal) => {
      const out = await api.listRunOutputs(signal, { path: { id: threadId, runId } });
      const unpublished = out.unpublished
        ? Object.fromEntries(
            Object.entries(out.unpublished).map(([path, entry]) => [
              path,
              { reason: entry.reason ?? "", retrying: entry.retrying ?? false },
            ]),
          )
        : undefined;
      return {
        files: (out.files ?? [])
          .filter((f): f is typeof f & { attachment: NonNullable<typeof f.attachment> } => Boolean(f.attachment))
          .map(f => ({
            attachment: decodeAttachment(f.attachment),
            ...(f.workspacePath !== undefined ? { workspacePath: f.workspacePath } : {}),
            ...(f.outputKind === "deliverable" || f.outputKind === "normal" ? { outputKind: f.outputKind } : {}),
          })),
        delivered: out.delivered ?? false,
        ...(unpublished !== undefined ? { unpublished } : {}),
      };
    },
    submit: async (id, inputId, content, signal, replyTo, mentions) =>
      readQueuedInput(await api.submitRun<QueuedInput>(signal, {
        path: { id }, body: await fromUser(runInput(inputId, content, replyTo, mentions)),
      })),
    acceptInput: async (id, inputId, content, signal, replyTo, deliveryMode, mentions, steerTargetRunId, inputOrigin) =>
      readQueuedInput(await api.acceptQueuedInput<QueuedInput>(signal, {
        path: { id },
        body: await fromUser({
          ...runInput(inputId, content, replyTo, mentions),
          deliveryMode,
          ...(steerTargetRunId ? { steerTargetRunId } : {}),
          ...(inputOrigin ? { inputOrigin } : {}),
        }),
      })),
    queuedInputs: async (id, after, signal, recoveryInputIds) => {
      const page = await api.listQueuedInputs<{
        queuedInputs?: QueuedInput[];
        nextAfter?: string;
      }>(signal, {
        path: { id },
        query: {
          limit: 100,
          after: after || undefined,
          recoverableOnly: recoveryInputIds ? true : undefined,
          inputIds: recoveryInputIds,
        },
      });
      return {
        queuedInputs: (page.queuedInputs ?? []).map(readQueuedInput),
        nextAfter:
          page.nextAfter && page.nextAfter !== "0" ? page.nextAfter : "",
      };
    },
    queuedInput,
    cancelQueuedInput: (id, expectedVersion, signal) =>
      api.cancelQueuedInput<QueuedInput>(signal, { path: { id }, body: { expectedVersion } }).then(readQueuedInput),
    retryQueuedInput: (id, expectedVersion, signal) =>
      api.retryQueuedInput<QueuedInput>(signal, { path: { id }, body: { expectedVersion } }).then(readQueuedInput),
    resumeBlockedInputs: async (signal) => {
      await api.resumeBlockedInputs(signal, { body: {} });
    },
    steerQueuedInput: (id, expectedVersion, targetRunId, signal) =>
      api
        .steerQueuedInput<QueuedInput>(signal, { path: { id }, body: { expectedVersion, targetRunId } })
        .then(readQueuedInput),
    steer: async (id, inputId, content, signal, replyTo, mentions) =>
      api.steerRun<Receipt>(signal, {
        path: { id }, body: await fromUser(runInput(inputId, content, replyTo, mentions)),
      }),
    cancel: (id, signal) =>
      api.cancelRun<CancelRunResult>(signal, { path: { id }, body: {} }),
    stopBackgroundTask: async (threadId, taskId, signal) => {
      await api.stopBackgroundTask(signal, { path: { id: threadId, taskId }, body: {} });
    },
    answer: (runId, id, answer, signal) =>
      api.answerInteraction<Interaction>(signal, { path: { id: runId, interactionId: id }, body: { answer } }),
  };
}
