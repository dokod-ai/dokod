import {
  startVoiceInput,
  VoiceInputError,
  type VoiceInputFailure,
  type VoiceInputSession,
} from "./voiceInputEngine";

/** One utterance is capped so a forgotten microphone cannot run on. */
export const VOICE_INPUT_MAX_SECONDS = 60;
/** The last words of an utterance are settled by the recognizer; never wait on them for long. */
const VOICE_INPUT_TAIL_TIMEOUT_MS = 6000;
/**
 * Offline models decode the whole utterance once it ends. Whisper takes over 20 s for a full
 * minute on a fast machine; giving up loses all of it, and the user can cancel at any time.
 */
const VOICE_INPUT_OFFLINE_TIMEOUT_MS = 120000;

export type VoiceInputPhase = "idle" | "starting" | "listening" | "transcribing";
/** What the composer tells the user when voice input ends without text. */
export type VoiceInputNotice = VoiceInputFailure | "nothing-heard" | "limit-reached";

export interface VoiceInputView {
  readonly phase: VoiceInputPhase;
  /** The live session while listening, for the loudness display. */
  readonly session: VoiceInputSession | null;
}

interface VoiceInputHandlers {
  /** An utterance starts; its words go where the draft's caret or end is now. */
  onBegin(): void;
  /** What has been heard of the utterance so far, whole; empty takes back what it wrote. */
  onDraft(heard: string): void;
  /** An input method may hold back the last draft update. */
  whenWritten(action: () => void): void;
  /** Nothing more is written for this utterance. */
  onEnd(): void;
  onNotice(notice: VoiceInputNotice): void;
}

const IDLE: VoiceInputView = { phase: "idle", session: null };

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(
      () => reject(new VoiceInputError("recognizer-unavailable")),
      ms,
    );
    promise.then(
      (value) => {
        window.clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        window.clearTimeout(timer);
        reject(error);
      },
    );
  });
}

/**
 * Owns one composer's voice input. Streaming models report what they have heard while the user
 * is still talking, so the draft fills in as they speak. Offline models answer only once the
 * utterance is over, and the composer shows that it is transcribing until the text arrives.
 * Either way a pause never ends it: the user does, or the time limit. The words stay in the
 * draft while the last of them are being settled.
 */
export class VoiceInputController {
  private view: VoiceInputView = IDLE;
  private readonly listeners = new Set<() => void>();
  /** Bumped whenever an attempt starts or is cancelled, so late results of an old one are dropped. */
  private attempt = 0;
  private limitTimer: number | null = null;
  /** What the draft was last given of the current utterance. */
  private heard = "";
  /** The microphone has stopped, but the pending transcript can still be cancelled. */
  private transcribing: VoiceInputSession | null = null;
  /** Aborts the start under way, which closes a microphone it has already opened. */
  private starting: AbortController | null = null;
  /** The ending under way, or the last one. */
  private settling: Promise<void> = Promise.resolve();

  constructor(private readonly handlers: VoiceInputHandlers) {}

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  readonly getView = (): VoiceInputView => this.view;

  async start(): Promise<void> {
    if (this.view.phase !== "idle") return;
    const attempt = ++this.attempt;
    const starting = new AbortController();
    this.starting = starting;
    this.setView({ phase: "starting", session: null });
    this.handlers.onBegin();
    let session: VoiceInputSession;
    try {
      session = await startVoiceInput(
        (error) => {
          if (this.attempt !== attempt) return;
          this.fail(error.reason);
        },
        (text) => {
          if (this.attempt !== attempt) return;
          // A guess still on its way when the user finished; the settled transcript includes it.
          if (this.view.phase !== "listening" && this.view.phase !== "starting") return;
          this.heard = text;
          this.handlers.onDraft(text);
        },
        starting.signal,
      );
    } catch (error) {
      if (this.attempt !== attempt) return;
      this.fail(error instanceof VoiceInputError ? error.reason : "microphone-failed");
      return;
    }
    if (this.attempt !== attempt) {
      session.cancel();
      return;
    }
    this.starting = null;
    this.setView({ phase: "listening", session });
    this.limitTimer = window.setTimeout(() => {
      this.handlers.onNotice("limit-reached");
      void this.finish();
    }, VOICE_INPUT_MAX_SECONDS * 1000);
  }

  /**
   * Stops listening right away: the words heard so far are already in the draft, and the settled
   * transcript adds what the interim results had not reached yet. The promise resolves
   * once the recognizer is free. The editor may still be composing when the words arrive.
   */
  finish(): Promise<void> {
    if (this.view.phase === "listening") this.settling = this.settle();
    return this.settling;
  }

  private async settle(): Promise<void> {
    const { phase, session } = this.view;
    if (phase !== "listening" || !session) return;
    const attempt = this.attempt;
    const heard = this.heard;
    this.clearTimers();
    this.transcribing = session;
    this.setView({ phase: "transcribing", session: null });
    let text: string;
    try {
      const timeout = session.kind === "offline" ? VOICE_INPUT_OFFLINE_TIMEOUT_MS : VOICE_INPUT_TAIL_TIMEOUT_MS;
      text = await withTimeout(session.finish(), timeout);
    } catch (error) {
      if (this.attempt !== attempt) return;
      this.fail(error instanceof VoiceInputError ? error.reason : "recognizer-unavailable");
      return;
    }
    if (this.attempt !== attempt) return;
    this.transcribing = null;
    if (text && text !== heard) {
      this.heard = text;
      this.handlers.onDraft(text);
    }
    this.handlers.whenWritten(() => {
      if (this.attempt !== attempt) return;
      this.heard = "";
      this.handlers.onEnd();
      this.setView(IDLE);
      if (!text && !heard) this.handlers.onNotice("nothing-heard");
    });
  }

  /**
   * Ends a push-to-talk: once the microphone is listening the words are kept, as with stopping;
   * a start that is still opening the microphone has heard nothing and is dropped.
   */
  release(): void {
    if (this.view.phase === "listening") void this.finish();
    else if (this.view.phase === "starting") this.cancel();
  }

  /** Leaves voice input and drops whatever was heard. */
  cancel(): void {
    if (this.view.phase === "idle") return;
    this.takeBackWords();
    this.end();
  }

  /** Takes back the text the current utterance wrote into the draft. */
  private takeBackWords() {
    if (!this.heard) return;
    this.heard = "";
    this.handlers.onDraft("");
  }

  /** A failed recognizer leaves the last draft intact. Only explicit cancellation retracts it. */
  private fail(reason: VoiceInputFailure) {
    this.end();
    this.handlers.onNotice(reason);
  }

  private end() {
    this.attempt += 1;
    (this.view.session ?? this.transcribing)?.cancel();
    this.handlers.onEnd();
    this.starting?.abort();
    this.starting = null;
    this.clearTimers();
    this.heard = "";
    this.transcribing = null;
    this.setView(IDLE);
  }

  private clearTimers() {
    if (this.limitTimer !== null) {
      window.clearTimeout(this.limitTimer);
      this.limitTimer = null;
    }
  }

  private setView(view: VoiceInputView) {
    this.view = view;
    for (const listener of this.listeners) listener();
  }
}
