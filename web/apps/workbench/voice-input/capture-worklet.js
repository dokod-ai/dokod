// Voice input capture: an AudioWorklet that hands the microphone's mono samples to the page in
// chunks of about a tenth of a second, or of `chunkSeconds`. A "flush" message sends what is left and then "end",
// and captures nothing more: a processor that goes on asking to run keeps its node and context alive for good.
class DokodVoiceInputCapture extends AudioWorkletProcessor {
  constructor({ processorOptions }) {
    super();
    this.size = Math.ceil((sampleRate * (processorOptions?.chunkSeconds ?? 0.1)) / 128) * 128;
    this.buffer = new Float32Array(this.size);
    this.length = 0;
    this.flushed = false;
    this.port.onmessage = ({ data }) => {
      if (data !== "flush") return;
      this.flushed = true;
      this.send();
      this.port.postMessage({ end: true });
    };
  }

  send() {
    if (this.length === 0) return;
    const samples = this.buffer.slice(0, this.length);
    this.length = 0;
    this.port.postMessage({ samples }, [samples.buffer]);
  }

  process(inputs) {
    if (this.flushed) return false;
    const channel = inputs[0]?.[0];
    if (!channel) return true;
    this.buffer.set(channel, this.length);
    this.length += channel.length;
    if (this.length >= this.size) this.send();
    return true;
  }
}

registerProcessor("dokod-voice-input-capture", DokodVoiceInputCapture);
