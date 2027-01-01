export type { MoveExecutionRequest, MoveExecutionResult, SettingsReasoningChoice } from "./domain/thread-settings";
export { settingsFailureMessage } from "./domain/thread-settings";
import type { MoveExecutionRequest, MoveExecutionResult, ThreadSettingsValues, SettingsThread, SettingsModelGroup, ThreadSettingsFailure } from "./domain/thread-settings";

export interface ThreadSettingsSnapshot {
  readonly threadId: string;
  readonly phase: "idle" | "loading" | "ready" | "failed";
  readonly thread: SettingsThread | null;
  /** Derived from authoritative Thread reads or an explicit archived refusal. */
  readonly readOnly: boolean;
  readonly draft: ThreadSettingsValues;
  readonly modelGroups: readonly SettingsModelGroup[];
  readonly modelSourcesLoading: boolean;
  readonly modelsLoading: boolean;
  readonly switchingExecution: boolean;
  readonly catalogError: ThreadSettingsFailure | null;
  readonly error: ThreadSettingsFailure | null;
}

export type ThreadSettingsOptimisticResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly failure: ThreadSettingsFailure };

/** Thread is the sole settings authority for per-Thread model selection. */
export interface ThreadSettingsService {
  readonly _serviceBrand: undefined;
  readonly store: ThreadSettingsSnapshot;
  /** Idempotent while loaded; retries a failed initial read. No runtime activation. */
  load(): Promise<void>;
  /**
   * Optimistically applies model and reasoning effort immediately without
   * locking controls, serializes rapid picks latest-wins, and rolls back to
   * the last confirmed thread on failure.
   */
  applyOptimistic(
    values: Partial<ThreadSettingsValues>,
  ): Promise<ThreadSettingsOptimisticResult>;
  moveExecution(target: MoveExecutionRequest): Promise<MoveExecutionResult>;
  /** Reads only dokod model/source metadata; never queries Composer capabilities. */
  refreshCatalog(modelSourceId?: string, forceRefresh?: boolean): Promise<void>;
  /** Invalidates unsent inputs, including those still queued or uploading, on a failed switch. */
  readonly executionSignal: AbortSignal;
  /** Awaits in-flight settings and execution writes before sending a Run. */
  prepareSend(): Promise<MoveExecutionResult>;
  /** True while an optimistic settings or execution write is still in flight. */
  hasPendingSave?(): boolean;
  retryComposer(): Promise<void>;
}
