import type { CreateRouterInput } from "@dokod/sdk";
import type { PendingInitialDraftAttachment } from "../contract";

export type RouterConversationActivity = "idle" | "running" | "waiting" | "failed";

/**
 * Tab id of the first slot while the account has no main conversation. The slot
 * holds the setup composer, not a conversation; it is never stored, and
 * selecting it leaves the active tab id empty.
 */
export const setupTabId = "main-setup";

export interface RouterConversationRecord {
  readonly id: string;
  readonly threadId?: string;
  readonly title: string;
  readonly local: boolean;
  /** The account's main conversation as the server reports it: pinned first, reset instead of closed. */
  readonly main: boolean;
  /** The main's place while the account has none: pinned first, no conversation to rename, reset or close. */
  readonly setup: boolean;
}

export interface RouterDraft {
  readonly profile: CreateRouterInput;
  readonly pending?: {
    readonly inputId: string;
    readonly text: string;
    readonly attachments?: readonly PendingInitialDraftAttachment[];
  };
}

export interface RouterConversationsSnapshot {
  readonly openTabOrder: readonly string[];
  readonly activeTabId: string;
  readonly drafts: Readonly<Record<string, RouterDraft>>;
  readonly replyUnreadCounts: Readonly<Record<string, number>>;
  readonly unreadCounts: Readonly<Record<string, number>>;
  readonly unreadFailures: Readonly<Partial<Record<string, "send" | "run">>>;
  readonly pendingQuestions: Readonly<Record<string, boolean>>;
  readonly runActivity: Readonly<Partial<Record<string, RouterConversationActivity>>>;
}
