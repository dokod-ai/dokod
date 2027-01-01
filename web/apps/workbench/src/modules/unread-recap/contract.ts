import type { UnreadRecap } from "@dokod/sdk";
import { createDecorator } from "@dokod/infra/di";

export type { UnreadRecap, UnreadRecapItem, UnreadRecapKind } from "@dokod/sdk";

export interface UnreadRecapsState {
  readonly loaded: boolean;
  readonly enabled: boolean;
  readonly saving: boolean;
  readonly error: string;
  /** The latest recap of each Router conversation, by conversation ID. */
  readonly recaps: Readonly<Record<string, UnreadRecap>>;
}

/** Account-scoped UnreadRecap switch, and the recaps already written. Nothing here has one written. */
export interface UnreadRecapsService {
  readonly _serviceBrand: undefined;
  readonly store: UnreadRecapsState;
  load(): Promise<void>;
  save(enabled: boolean): Promise<void>;
  /** Reads the conversation's recap; a failure leaves the page without a new one. */
  refresh(routerConversationId: string): Promise<void>;
  /** Folds the conversation's recap, here and on every device that reads it later. */
  dismiss(routerConversationId: string): Promise<void>;
  /** Unfolds it on this page. */
  reopen(routerConversationId: string): void;
}

export const IUnreadRecaps = createDecorator<UnreadRecapsService>("dokod-unread-recaps");
