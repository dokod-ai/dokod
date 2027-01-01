import {
  addCaptureWorklet,
  CAPTURE_PROCESSOR,
  MICROPHONE_CONSTRAINTS,
  microphoneFailure,
  releaseCapture,
} from "../../../../shared/voiceInput/microphone";
import { desktopVoiceInputBridge } from "../../../../shared/voiceInput/voiceInputSupport";
import { createCallPcmEncoder, decodeCallPcm } from "../../domain/callPcm";
import { Playhead } from "../../domain/playhead";
import { VoiceCallMicrophoneError, type OpenVoiceCallAudio } from "../../ports/voiceCallAudio";

const SPEECH_RATE = 24_000;
/** Short, so that what the user says is on its way soon. */
const HEARD_CHUNK_SECONDS = 0.04;

async function openMicrophone(): Promise<MediaStream> {
  // The desktop app has to ask the operating system itself; a browser asks when the microphone opens.
  const reply = await desktopVoiceInputBridge()?.requestMicrophone().catch(() => null);
  if (reply !== undefined && !(reply?.code === "OK" && reply.data?.granted)) {
    throw new VoiceCallMicrophoneError("microphone-denied");
  }
  try {
    return await navigator.mediaDevices.getUserMedia({ audio: MICROPHONE_CONSTRAINTS });
  } catch (error) {
    throw new VoiceCallMicrophoneError(microphoneFailure(error));
  }
}

/** The caller can talk over doko, so the browser takes doko's own voice out of what the microphone hears. */
export const openCallAudio: OpenVoiceCallAudio = async ({ onHeard, onLost }, signal) => {
  let microphone = await openMicrophone();
  let source: MediaStreamAudioSourceNode | undefined;
  let muted = false;
  let closed = false;
  let capture: AudioContext | undefined;
  let node: AudioWorkletNode | undefined;
  let speaker: AudioContext | undefined;
  const close = () => {
    if (closed) return;
    closed = true;
    for (const track of microphone.getTracks()) {
      track.onended = null;
      track.stop();
    }
    if (capture) releaseCapture(capture, node, source);
    void speaker?.close();
  };
  // The caller gets `close` only once all of this is set up, so a failure anywhere in it lets go of the microphone here.
  try {
    signal.throwIfAborted();
    // Hanging up stops the microphone at once, however long the rest takes to load.
    signal.addEventListener("abort", close, { once: true });
    const input = new AudioContext();
    capture = input;
    speaker = new AudioContext({ sampleRate: SPEECH_RATE });
    await Promise.all([addCaptureWorklet(input), input.resume(), speaker.resume()]);
    signal.throwIfAborted();

    const encode = createCallPcmEncoder(input.sampleRate);
    const worklet = new AudioWorkletNode(input, CAPTURE_PROCESSOR, {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      channelCount: 1,
      channelCountMode: "explicit",
      processorOptions: { chunkSeconds: HEARD_CHUNK_SECONDS },
    });
    node = worklet;
    worklet.port.onmessage = ({ data }: MessageEvent<{ samples?: Float32Array }>) => {
      if (data.samples && !closed) onHeard(encode(data.samples));
    };
    // The node writes no output; the connection only keeps every browser pulling it.
    worklet.connect(input.destination);

    const listen = () => {
      source?.disconnect();
      source = input.createMediaStreamSource(microphone);
      source.connect(worklet);
      for (const track of microphone.getAudioTracks()) {
        track.enabled = !muted;
        track.onended = () => void replaceMicrophone();
      }
    };
    // Unplugging the microphone ends its track; the one the system falls back to takes over.
    const replaceMicrophone = async () => {
      if (closed) return;
      try {
        const next = await openMicrophone();
        if (closed) {
          for (const track of next.getTracks()) track.stop();
          return;
        }
        microphone = next;
        listen();
      } catch {
        if (!closed) onLost();
      }
    };
    listen();
  } catch {
    close();
    throw new VoiceCallMicrophoneError("microphone-failed");
  }

  const playhead = new Playhead();
  const playing = new Set<AudioBufferSourceNode>();
  return {
    play(pcm) {
      const samples = decodeCallPcm(pcm);
      if (closed || !samples.length) return;
      const buffer = speaker.createBuffer(1, samples.length, SPEECH_RATE);
      buffer.copyToChannel(samples, 0);
      const piece = speaker.createBufferSource();
      piece.buffer = buffer;
      piece.connect(speaker.destination);
      piece.onended = () => playing.delete(piece);
      playing.add(piece);
      piece.start(playhead.place(buffer.duration, speaker.currentTime));
    },
    finishAnswer: () => playhead.finishAnswer(),
    silence() {
      playhead.silence();
      for (const piece of playing) piece.stop();
      playing.clear();
    },
    remaining: () => playhead.remaining(speaker.currentTime) * 1_000,
    setMuted(next) {
      muted = next;
      for (const track of microphone.getAudioTracks()) track.enabled = !next;
    },
    close,
  };
};
