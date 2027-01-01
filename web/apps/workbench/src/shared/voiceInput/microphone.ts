/** What voice input and calls share about capturing the microphone. */

export const CAPTURE_PROCESSOR = "dokod-voice-input-capture";

export function addCaptureWorklet(context: AudioContext): Promise<void> {
  return context.audioWorklet.addModule(`${import.meta.env.BASE_URL}voice-input/capture-worklet.js`);
}

export const MICROPHONE_CONSTRAINTS = {
  channelCount: 1,
  echoCancellation: true,
  noiseSuppression: true,
  autoGainControl: true,
} as const satisfies MediaTrackConstraints;

/** Why `getUserMedia` failed. */
export function microphoneFailure(error: unknown): "microphone-denied" | "microphone-missing" | "microphone-failed" {
  const name = error instanceof DOMException ? error.name : "";
  if (name === "NotAllowedError" || name === "SecurityError") return "microphone-denied";
  if (name === "NotFoundError" || name === "OverconstrainedError") return "microphone-missing";
  return "microphone-failed";
}
