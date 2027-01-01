/** One choice of an approval. */
export interface VoiceCallApprovalOption {
  readonly optionId: string;
  readonly label: string;
}

/** What main waits for the caller to approve. Answered with `assistant.answerVoiceInteraction`. */
export interface VoiceCallApproval {
  readonly id: string;
  readonly runId: string;
  readonly threadId: string;
  readonly title: string;
  readonly options: readonly VoiceCallApprovalOption[];
}

/**
 * What the server says during a call. `pending` counts the requests handed to main that are not
 * finished yet. The requests are read in order, and only the one being read can ask for approval.
 */
export type VoiceCallEvent =
  /** The server owns the call; only now does it take audio. */
  | { readonly type: "ready" }
  | { readonly type: "speech.started" }
  /** The whole of the sentence as heard so far, not what was added to it. */
  | { readonly type: "transcript.partial"; readonly text: string }
  | { readonly type: "transcript"; readonly text: string; readonly pending: number }
  | { readonly type: "text.delta"; readonly text: string }
  | { readonly type: "text.done"; readonly text: string; readonly pending: number }
  /** Speech to play: 24 kHz mono 16-bit little-endian PCM. */
  | { readonly type: "audio"; readonly pcm: ArrayBuffer }
  | { readonly type: "audio.done" }
  /** The answer being given was cut off. */
  | { readonly type: "canceled" }
  | { readonly type: "main.pending" | "main.settled" | "main.unavailable"; readonly pending: number }
  /** `approval` is missing when it cannot be shown; it can still be answered by voice. */
  | { readonly type: "main.approval"; readonly text: string; readonly approval?: VoiceCallApproval }
  /** How a spoken answer to the approval went. `text` is what doko says about it. */
  | {
    readonly type: "approval.submitted" | "approval.not_submitted" | "approval.unconfirmed";
    readonly text: string;
  }
  /** The server ends the call. A business code such as `NOT_FOUND`. */
  | { readonly type: "error"; readonly code: string };

/** `commit` ends the sentence being said now, so that its transcript arrives. */
export type VoiceCallControl = "commit" | "mute" | "unmute" | "cancel";

export interface VoiceCallStream {
  /** Sends what the microphone heard: 16 kHz mono 16-bit little-endian PCM. */
  send(pcm: ArrayBuffer): void;
  control(control: VoiceCallControl): void;
  /** Hangs up. `onClosed` is not called for it. */
  close(): void;
}

export interface VoiceCallTransport {
  /** Calls the Router Thread. Both callbacks stop once the stream has closed. */
  open(
    call: {
      readonly threadId: string;
      /** The voice doko speaks with. The server picks one when it is left out, and refuses one it does not know. */
      readonly voice?: string;
      /** The call goes on after its stream broke, so doko does not greet the caller again. */
      readonly resumed?: boolean;
    },
    onEvent: (event: VoiceCallEvent) => void,
    /** The stream closed without a hang-up, with its WebSocket close code. */
    onClosed: (code: number) => void,
  ): VoiceCallStream;
}
