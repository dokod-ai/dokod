/** What voice input and calls share about capturing the microphone. */

export const CAPTURE_PROCESSOR = "dokod-voice-input-capture";

export function addCaptureWorklet(context: AudioContext): Promise<void> {
  return context.audioWorklet.addModule(`${import.meta.env.BASE_URL}voice-input/capture-worklet.js`);
}

/**
 * How long the context goes on after its capture node is done. Chromium lets go of the node only while the context
 * still renders: closed right away, both stay for as long as the page does.
 */
const CAPTURE_RELEASE_MS = 200;

/** Ends a capture whose microphone is already stopped: nothing more is heard from `node`, and the context closes. */
export function releaseCapture(context: AudioContext, node?: AudioWorkletNode, source?: AudioNode): void {
  source?.disconnect();
  if (!node) {
    void context.close();
    return;
  }
  node.port.onmessage = null;
  node.port.postMessage("flush");
  node.port.close();
  node.disconnect();
  setTimeout(() => void context.close(), CAPTURE_RELEASE_MS);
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
