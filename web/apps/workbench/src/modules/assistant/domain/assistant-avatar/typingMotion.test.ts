import assert from "node:assert/strict";
import { it, type TestContext } from "node:test";
import { FlowActor } from "./flowActor.js";

function keyboard(t: TestContext) {
  let now = 0;
  t.mock.method(performance, "now", () => now);
  const inert: object = new Proxy(() => inert, {
    get: (_, key) => key === Symbol.toPrimitive ? () => 1 : inert, set: () => true,
  });
  // The projected head centre is the origin for pointer hits and the next gesture.
  const transform = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0,
    transformPoint({ x, y }: DOMPoint) { return { x: x + this.e, y: y + this.f }; } };
  const stack: number[][] = [];
  const headStrokes: string[] = [];
  let reads = 0;
  const display = new Proxy({
    save() { stack.push([transform.e, transform.f]); },
    restore() { [transform.e, transform.f] = stack.pop()!; },
    translate(x: number, y: number) { transform.e += x; transform.f += y; },
    getTransform: () => new Proxy(transform, { get: (o,k) => Reflect.get(o,k) ?? inert }),
    createImageData() { return { data: new Uint8ClampedArray(0) }; },
    getImageData(_x: number, _y: number, width: number, height: number) {
      reads++;

      return { data: new Uint8ClampedArray(0), width: 0, height: 0 };
    },
    strokeStyle: "",
    stroke() { headStrokes.push(this.strokeStyle); },
    canvas: { width: 286, height: 172 },
  }, { get: (o,k) => Reflect.get(o,k) ?? inert });
  const canvas = { ...display.canvas, getContext: () => display, dataset: { flowScene: "" } };
  function createElement() {
    const layer = { width: 0, height: 0, getContext: () => new Proxy({
      strokeStyle: "",
      stroke() { if (layer.width > 100) headStrokes.push(this.strokeStyle); },
    }, { get: (o,k) => Reflect.get(o,k) ?? inert }) };
    return layer;
  }
  Object.assign(globalThis, { Path2D: function () { return inert; }, document: { createElement } });
  const actor = new FlowActor(canvas, false, () => {}, () => {}, () => {});
  const eye = { h: 18, w: 14, tiltDeg: 0, joy: 0 };
  return (coat = "01", dark = false, pointedControl?: string, motionId = "cat-work") => {
    now += 100;
    reads = 0;
    headStrokes.length = 0;
    actor.draw({ motionId, eyes: [eye, eye], scaleY: 1 }, {
      hero: true, active: true, activity: "working", coat, dark, pointedControl,
      signal: { ready: true, thread: "t", run: "job" },
    });
    assert.equal(canvas.dataset.flowScene, motionId === "face-8" ? "B056" : "B055");
    return { y: actor.hits.head[1], headStrokes, reads };
  };
}

it("retains each light coat's head rim when entering the typing cache", (t) => {
  const frame = keyboard(t);
  for (const [coat, rim] of [["03", "#E7BC7C"], ["07", "#C3CEE2"], ["08", "#DDD0B8"]]) {
    assert.ok(frame(coat).headStrokes.includes(rim), coat);
  }
});

it("lights the assembled strip on a miss and reuses both stroke directions", (t) => {
  const frame = keyboard(t);
  for (const coat of ["01", "02", "03", "08", "04", "07"]) {
    let misses = 0;
    for (let i = 0; i < 100; i++) {
      const { reads } = frame(coat, true);
      if (reads) {
        misses++;
        assert.equal(reads, coat === "04" || coat === "07" ? 2 : 3);
      }
    }
    assert.equal(misses, 5);
  }
});

it("keeps the typing head steady through repeated strokes and hover", (t) => {
  const frame = keyboard(t);
  let last: number | undefined;
  for (let i = 0; i < 180; ++i) {
    const { y } = frame("01", false, i >= 75 && i < 105 ? "call" : undefined);
    if (last !== undefined) assert.ok(Math.abs(y - last) < .25, `jumped from ${last} to ${y} at ${i}`);
    last = y;
  }
});

it("returns to the cached typing camera after checking the screen", (t) => {
  const frame = keyboard(t);
  for (let i = 0; i < 30; i++) frame();
  const origin = frame().y;
  for (let i = 0; i < 15; i++) frame("01", false, undefined, "face-8");
  for (let i = 0; i < 30; i++) {
    const { y } = frame();
    if (i >= 4) assert.ok(Math.abs(y - origin) < .25);
  }
});
