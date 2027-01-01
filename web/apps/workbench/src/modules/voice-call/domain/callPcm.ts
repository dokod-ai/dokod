const HEARD_RATE = 16_000;

/** Turns microphone samples at `sampleRate` into 16 kHz 16-bit PCM, block after block without a seam. */
export function createCallPcmEncoder(sampleRate: number): (samples: Float32Array) => ArrayBuffer {
  // Each output sample is the average of the input it stands for, so sounds too high for 16 kHz do not fold back.
  const step = sampleRate / HEARD_RATE;
  let sum = 0;
  let filled = 0;
  return (samples) => {
    const out = new Int16Array(Math.ceil((filled + samples.length) / step));
    let length = 0;
    for (const sample of samples) {
      let left = 1;
      while (filled + left >= step) {
        const part = step - filled;
        const value = Math.max(-1, Math.min(1, (sum + sample * part) / step));
        out[length++] = Math.round(value * 32_767);
        left -= part;
        sum = 0;
        filled = 0;
      }
      sum += sample * left;
      filled += left;
    }
    return out.slice(0, length).buffer;
  };
}

/** Speech from the server as samples to play. */
export function decodeCallPcm(pcm: ArrayBuffer): Float32Array<ArrayBuffer> {
  const view = new DataView(pcm);
  const samples = new Float32Array(pcm.byteLength >> 1);
  for (let index = 0; index < samples.length; index += 1) {
    samples[index] = view.getInt16(index * 2, true) / 32_768;
  }
  return samples;
}
