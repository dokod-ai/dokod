import { useSyncExternalStore } from "react";

let holds = 0;
const listeners = new Set<() => void>();

/** Whether a call has the microphone, so voice input cannot listen. */
export function microphoneHeld(): boolean {
  return holds > 0;
}

/** Takes the microphone from voice input until the returned function is called. */
export function holdMicrophone(): () => void {
  let held = true;
  const change = (by: number) => {
    holds += by;
    for (const listener of [...listeners]) listener();
  };
  change(1);
  return () => {
    if (!held) return;
    held = false;
    change(-1);
  };
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useMicrophoneHeld(): boolean {
  return useSyncExternalStore(subscribe, microphoneHeld);
}
