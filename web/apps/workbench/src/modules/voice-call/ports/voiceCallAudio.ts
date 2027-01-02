export type VoiceCallMicrophoneFailure = "microphone-denied" | "microphone-missing" | "microphone-failed";

export class VoiceCallMicrophoneError extends Error {
  readonly reason: VoiceCallMicrophoneFailure;

  constructor(reason: VoiceCallMicrophoneFailure) {
    super(reason);
    this.name = "VoiceCallMicrophoneError";
    this.reason = reason;
  }
}

/** The microphone and the speaker of one call. */
export interface VoiceCallAudio {
  /** Plays speech after what is already waiting: 24 kHz mono 16-bit PCM. */
  play(pcm: ArrayBuffer): void;
  /** The answer is complete; what is played next starts another one. */
  finishAnswer(): void;
  /** Goes silent at once and forgets what was still to be played. */
  silence(): void;
  /** Milliseconds until everything given to `play` has been heard. */
  remaining(): number;
  setMuted(muted: boolean): void;
  close(): void;
}

/** Opens the microphone, asking for permission first. Fails with a `VoiceCallMicrophoneError`. */
export type OpenVoiceCallAudio = (
  handlers: {
    /** What the microphone hears: 16 kHz mono 16-bit PCM. */
    onHeard(pcm: ArrayBuffer): void;
    onActivity?(audible: boolean): void;
    /** The microphone is gone and no other could take its place. */
    onLost(): void;
  },
  signal: AbortSignal,
) => Promise<VoiceCallAudio>;
