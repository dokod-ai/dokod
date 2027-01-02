import assert from "node:assert/strict";
import { it } from "node:test";
import { createRig } from "./flowRig.js";

// Record only what reaches the display. A discarded scratch canvas contributes
// no pixels through drawImage, even though the draw succeeds.
const fills = new Map<string, Path2D>();
const strokes = new Set<Path2D>();
const inert: object = new Proxy(() => inert, {
  get: (_, key) => key === Symbol.toPrimitive ? () => 1 : inert,
  set: () => true,
});
const display = new Proxy({
  fillStyle: "",
  fill(path: Path2D) { fills.set(this.fillStyle, path); },
  stroke(path: Path2D) { strokes.add(path); },
}, { get: (target, key) => Reflect.get(target, key) ?? inert });
Object.assign(globalThis, {
  Path2D: function () { return new Proxy({}, { get: () => inert }); },
  document: { createElement: () => inert },
});

it("paints the open laptop even after scratch canvases lose their pixels", () => {
  const { Flow, Alt, setFrame, Rig } = createRig();
  for (const dark of [true, false]) {
    setFrame(false, dark, undefined, "01");
    for (const time of [0.5, 0.6]) {
      fills.clear();
      strokes.clear();
      Flow.begin(display, time * 1000, "head", false);
      Flow.scene("B055/0");
      Alt.draw(display, "type", time);
      Flow.finish();
      for (const style of [Rig.THEME.lap, Rig.THEME.lapD]) {
        const fill = fills.get(style);
        assert.ok(fill, "missing laptop fill " + style);
        assert.equal(strokes.has(fill), dark);
      }
    }
  }
});
