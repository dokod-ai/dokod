import { createDecorator } from "@dokod/infra/di";
import type { VoiceCallApproval } from "@dokod/sdk";

export interface VoiceCallCaption {
  readonly id: number;
  readonly speaker: "user" | "doko";
  /** What has been said of the line so far. */
  readonly text: string;
}

export interface VoiceCallView {
  /** The user points at the button that starts a call, so doko gets ready for one. */
  entryPointed: boolean;
  previewHeadset: boolean;
  /** A call is on, from dialing until it is hung up. */
  active: boolean;
  /** Whether the call can carry sound now. `reconnecting` follows a broken connection. */
  phase: "connecting" | "live" | "reconnecting";
  /** When the call was picked up, in epoch milliseconds. Null while it is still ringing. */
  connectedAt: number | null;
  /** Whether doko can be heard talking. */
  speaking: boolean;
  /** Whether doko is still busy with something the caller asked for. */
  working: boolean;
  muted: boolean;
  /** The last few lines, newest last. The newest grows as it is said. Empty when there is nothing to show. */
  captions: readonly VoiceCallCaption[];
  /** What doko waits for the caller to approve. The main conversation shows the same request. */
  approval: VoiceCallApproval | null;
  /** The caller picked an option and it is on its way. */
  answering: boolean;
}

/** The main conversation, which is what the user calls. */
export interface VoiceCallMainConversation {
  /** Empty until the user has a main conversation. */
  readonly threadId: string;
  /** Calls `onSettled` once the main conversation shows that the request no longer waits. */
  followInteraction(interactionId: string, onSettled: () => void): () => void;
}

/** The user's call with doko. It goes on across pages. */
export interface IVoiceCall {
  readonly _serviceBrand: undefined;
  readonly store: Readonly<VoiceCallView>;
  /** Lets a call reach the main conversation. `read` answers null while that is still loading. */
  bindMainConversation(read: () => VoiceCallMainConversation | null): () => void;
  pointAtEntry(pointed: boolean, previewHeadset?: boolean): void;
  start(): void;
  toggleMuted(): void;
  answer(optionId: string): void;
  hangUp(): void;
}

export const IVoiceCall = createDecorator<IVoiceCall>("dokod-voice-call");
