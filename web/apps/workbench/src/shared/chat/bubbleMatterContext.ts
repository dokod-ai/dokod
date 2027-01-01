import { createContext, useContext, type ReactNode } from "react";

export interface BubbleMatterRef {
  readonly id: string;
  readonly title: string;
}

/** What was clicked to open a Matter: the message to land on, and what tells its progress entry. */
export interface MatterLocateSource {
  /** The message or published reply that was clicked, as the conversation draws it. */
  readonly messageId: string;
  readonly inputId?: string;
  /** The Router Run the message belongs to. */
  readonly runId?: string;
  readonly replyId?: string;
  /** Set when a Task row under the message was clicked. */
  readonly taskThreadId?: string;
  /** The Task Run that row started or reports. */
  readonly taskRunId?: string;
  /** The row gives work to the Task rather than reporting it. */
  readonly dispatched?: boolean;
}

export interface TaskMatterSlots {
  readonly matterId?: string;
  readonly leading?: ReactNode;
}

export interface BubbleMatterAttributionValue {
  readonly renderInputMatters: (message: {
    readonly id: string;
    readonly inputId?: string;
    readonly runId?: string;
  }) => ReactNode;
  readonly renderRunMatters: (
    runId: string,
    source: Pick<MatterLocateSource, "messageId" | "replyId">,
  ) => ReactNode;
  readonly renderTaskMatter: (
    taskThreadId: string,
    taskTitle: string,
    onDismissPeek: () => void,
    source?: Omit<MatterLocateSource, "taskThreadId">,
  ) => TaskMatterSlots | null;
}

export const BubbleMatterAttributionContext =
  createContext<BubbleMatterAttributionValue | null>(null);

export function useBubbleMatterAttribution(): BubbleMatterAttributionValue | null {
  return useContext(BubbleMatterAttributionContext);
}
