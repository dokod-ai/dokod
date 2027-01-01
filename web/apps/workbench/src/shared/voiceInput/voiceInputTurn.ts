import { microphoneHeld } from "./microphoneHold.ts";
import type { VoiceInputController, VoiceInputView } from "./voiceInputController";

interface MicrophoneOwner {
  /** Stops listening, keeps what was heard, and resolves once the recognizer is free. */
  handOver(): Promise<unknown>;
}

/** The composer that listened last. The recognizer serves one utterance at a time. */
let owner: MicrophoneOwner | null = null;

/** What a composer shows while the previous one settles its last words. */
export const HANDING_OVER: VoiceInputView = { phase: "starting", session: null };

/** One composer's voice input, taking turns with every other one on the page. */
export function createVoiceInputActions(controller: VoiceInputController, setWaiting: (waiting: boolean) => void) {
  /** Set while this composer waits for the previous utterance to be settled. */
  let turn: Promise<unknown> | null = null;
  /** The previous composer giving up the recognizer; giving up the turn does not end that. */
  let freeing: Promise<unknown> = Promise.resolve();
  let opening: Promise<void> = Promise.resolve();
  const leaveTurn = () => {
    turn = null;
    setWaiting(false);
  };
  const cancel = () => {
    if (turn) leaveTurn();
    controller.cancel();
  };
  const release = () => {
    if (turn) leaveTurn();
    else controller.release();
  };
  const self: MicrophoneOwner = {
    handOver() {
      release();
      return Promise.all([freeing, opening, controller.finish()]);
    },
  };
  const start = () => {
    if (turn || microphoneHeld() || controller.getView().phase !== "idle") return;
    const previous = owner;
    owner = self;
    if (!previous) {
      opening = controller.start();
      return;
    }
    const mine = previous.handOver();
    turn = mine;
    freeing = mine;
    setWaiting(true);
    void mine.then(() => {
      if (turn !== mine) return;
      leaveTurn();
      opening = controller.start();
    });
  };
  return {
    start,
    cancel,
    /** Cancels for good: the composer is gone and should not be kept once its microphone closed. */
    leave() {
      cancel();
      void self.handOver().then(() => {
        if (owner === self) owner = null;
      });
    },
    release,
    finish: () => controller.finish(),
    currentPhase: () => (turn ? HANDING_OVER.phase : controller.getView().phase),
  };
}
