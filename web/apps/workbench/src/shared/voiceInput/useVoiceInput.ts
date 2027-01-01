import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  VoiceInputController,
  type VoiceInputNotice,
  type VoiceInputView,
} from "./voiceInputController";
import { isVoiceInputSupported } from "./voiceInputSupport";
import { createVoiceInputActions, HANDING_OVER } from "./voiceInputTurn";

export interface VoiceInputBinding extends VoiceInputView {
  readonly supported: boolean;
  start(): void;
  /** Resolves when recognition finishes, before any outstanding IME composition. */
  finish(): Promise<void>;
  cancel(): void;
  /** Ends a push-to-talk; see `VoiceInputController.release`. */
  release(): void;
  /** The phase right now, for handlers that may run before the next render. */
  currentPhase(): VoiceInputView["phase"];
}

/**
 * Binds one composer to its voice input; leaving the composer drops what was heard. Starting in
 * one composer ends the utterance another one has open and keeps its words there.
 */
export function useVoiceInput(handlers: {
  onBegin(): void;
  onDraft(heard: string): void;
  whenWritten(action: () => void): void;
  onEnd(): void;
  onNotice(notice: VoiceInputNotice): void;
}): VoiceInputBinding {
  const latest = useRef(handlers);
  latest.current = handlers;
  const [controller] = useState(
    () =>
      new VoiceInputController({
        onBegin: () => latest.current.onBegin(),
        onDraft: (heard) => latest.current.onDraft(heard),
        whenWritten: (action) => latest.current.whenWritten(action),
        onEnd: () => latest.current.onEnd(),
        onNotice: (notice) => latest.current.onNotice(notice),
      }),
  );
  const [supported] = useState(isVoiceInputSupported);
  const [waiting, setWaiting] = useState(false);
  const view = useSyncExternalStore(controller.subscribe, controller.getView);
  const [{ leave, ...actions }] = useState(() => createVoiceInputActions(controller, setWaiting));
  useEffect(() => leave, [leave]);
  return { ...(waiting ? HANDING_OVER : view), supported, ...actions };
}
