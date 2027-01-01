import assert from "node:assert/strict";
import { it } from "node:test";
import { createCallPcmEncoder, decodeCallPcm } from "./callPcm.ts";

function tone(rate: number, seconds: number, hertz: number): Float32Array {
  return Float32Array.from({ length: rate * seconds }, (_, index) => Math.sin((2 * Math.PI * hertz * index) / rate) / 2);
}

function encode(rate: number, samples: Float32Array, block: number): Int16Array {
  const encoder = createCallPcmEncoder(rate);
  const out: number[] = [];
  for (let at = 0; at < samples.length; at += block) {
    out.push(...new Int16Array(encoder(samples.slice(at, at + block))));
  }
  return Int16Array.from(out);
}

for (const rate of [16_000, 44_100, 48_000]) {
  it(`turns ${rate} Hz into 16 kHz, the same in blocks as at once`, () => {
    const samples = tone(rate, 1, 440);
    const whole = encode(rate, samples, samples.length);
    assert.ok(Math.abs(whole.length - 16_000) <= 1);
    const crossings = whole.filter((value, index) => index > 0 && whole[index - 1]! < 0 && value >= 0).length;
    assert.ok(Math.abs(crossings - 440) <= 1);
    assert.ok(Math.abs(Math.max(...whole) - 16_384) < 200);
    const blocks = encode(rate, samples, 1920);
    assert.equal(blocks.length, whole.length);
    assert.ok(blocks.every((value, index) => Math.abs(value - whole[index]!) <= 1));
  });
}

it("keeps loud input within range and decodes what it encodes", () => {
  const pcm = createCallPcmEncoder(16_000)(Float32Array.from([2, -2, 0]));
  const [high, low, zero] = decodeCallPcm(pcm);
  assert.ok(high! > 0.99 && high! <= 1);
  assert.ok(low! < -0.99 && low! >= -1);
  assert.equal(zero, 0);
});
