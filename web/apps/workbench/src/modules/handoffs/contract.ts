import { createDecorator } from "@dokod/infra/di";
import type { HandoffScope } from "./domain/handoffScope";
import type { HandoffsApiPort } from "./ports/handoffs";
import type { AssistantWork as AgentHandoff, MatterRef, RouterRunTaskLink } from "@dokod/sdk";
export type {
  AssistantWork as AgentHandoff,
  AssistantWorkSnapshot,
  HandoffMessageLocation,
  HandoffQuestion,
  HandoffQuestionOption,
  HandoffRunReport,
  RouterRunTaskLink,
} from "@dokod/sdk";
export type { HandoffScope } from "./domain/handoffScope";
export interface HandoffListSnapshot {
  readonly handoffs: readonly AgentHandoff[];
  readonly runLinks: readonly RouterRunTaskLink[];
  /** Router Runs read after they completed; any other Run may still have links missing here. */
  readonly readRunIds?: readonly string[];
  readonly matters?: readonly MatterRef[];
  readonly taskMatterByThreadId?: Readonly<Record<string, string>>;
  readonly mattersResolved?: boolean;
}
export interface HandoffBatchReadObserver {
  readonly beforeRead?: () => number;
  readonly afterRead?: (scope: HandoffScope, read: HandoffListSnapshot, token: number) => void;
}
/** Handoffs of the selected Router conversation. */
export interface HandoffListState extends HandoffListSnapshot {}
export interface HandoffListController {
  readonly store: HandoffListState;
  /** Shows one Router conversation's handoffs in `store`. */
  select(routerConversationId: string): void;
  snapshot(routerConversationId: string): HandoffListSnapshot;
  /** Applies handoffs another read already returned for `scope`; `completedRunIds` had completed when it was read. */
  merge(
    routerConversationId: string,
    scope: HandoffScope,
    read: HandoffListSnapshot,
    completedRunIds?: readonly string[],
  ): void;
  /** Queues a changed scope for the next `refresh`. */
  invalidate(routerConversationId: string, scope: HandoffScope): void;
  /** Queues only what was never read; false when everything is already here. */
  request(routerConversationId: string, scope: HandoffScope): boolean;
  /** Whether part of the conversation's handoffs still waits for a read. */
  stale(routerConversationId: string): boolean;
  /** Reads the queued scope, and nothing when the queue is empty. `completedRunIds` is asked as each read starts. */
  refresh(
    routerConversationId: string,
    completedRunIds?: () => readonly string[],
    observer?: HandoffBatchReadObserver,
  ): Promise<void>;
  forget(routerConversationId: string): void;
}

export const IHandoffsApi = createDecorator<HandoffsApiPort & { readonly _serviceBrand: undefined }>("dokod-handoffs-api");
