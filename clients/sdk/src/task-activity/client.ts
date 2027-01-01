import type { DokodTransport } from "../transport/client.js";

export interface TaskActivitySnapshot {
  revision: number;
  running: number;
  /** Working and waiting Tasks, the denominator for task.position. */
  active: number;
  pending: number;
  /** One-based position, or zero for an empty list. */
  position: number;
  /** Active Task selected independently of the pending item. */
  task: {
    ref: string;
    position: number;
    startedAt: number;
    state: "working" | "pending" | "running" | "waiting";
    threadId: string;
    title: string;
    model: string;
    computer: string;
  } | null;
  first: {
    /** Stable across answer-key rotation. Compare with a fresh snapshot after unlock. */
    ref: string;
    locator: string;
    key: string;
    kind: "question" | "approval";
    conversationId: string;
    replyId?: string;
    threadId?: string;
    requestId?: string;
    prompt?: string;
    requiresConfirmation: boolean;
    confirmation: { optionId: string; token: string } | null;
    options: ReadonlyArray<{
      id: string;
      label: string;
      effect: "" | "allow_once" | "allow_always" | "reject_once" | "reject_always";
    }>;
  } | null;
}

/** ActivityKit tokens use a dedicated topic and are separate from alert pushes. */
export type TaskActivityRegistration = {
  deviceId: string;
  environment: "sandbox" | "production";
  token: string;
  locale: string;
} & (
  | { kind: "start"; activityId?: never }
  | { kind: "update"; activityId: string }
);

export function createTaskActivityClient({ api }: DokodTransport<"taskActivity">) {
  return {
    snapshot: (signal: AbortSignal, selection?:
      | { ref: string; locator?: string; offset?: -1 | 0 | 1; includeTask?: never; taskRef?: never }
      | { includeTask: true; taskRef?: never; offset?: 0; ref?: never; locator?: never }
      | { includeTask: true; taskRef: string; offset?: -1 | 0 | 1; ref?: never; locator?: never }) =>
      api.getTaskActivity<TaskActivitySnapshot>(signal, { query: selection ?? {} }),
    /** Approvals return a 90s challenge. Send its token only after explicit confirmation. */
    answer: (body: { ref?: string; locator?: string; key: string; optionId: string; confirmationToken?: string }, signal: AbortSignal) =>
      api.answerTaskActivity<TaskActivitySnapshot>(signal, { body }),
    async registerDevice(device: TaskActivityRegistration, signal: AbortSignal): Promise<void> {
      await api.registerTaskActivity(signal, { body: device });
    },
    /** Omit activityId when disabling activity updates for this installation. */
    async unregisterDevice(target: { deviceId: string; activityId?: string }, signal: AbortSignal): Promise<void> {
      await api.unregisterTaskActivity(signal, { body: target });
    },
  };
}

export type TaskActivityClient = ReturnType<typeof createTaskActivityClient>;
