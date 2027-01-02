import assert from "node:assert/strict";
import { it, type TestContext } from "node:test";
import { FlowActor } from "./flowActor.js";

// Record paint on the home canvas separately from the travelling cat.
function play(t: TestContext) {
  let now = 0;
  t.mock.method(performance, "now", () => now);
  const inert: object = new Proxy(() => inert, {
    get: (_, key) => key === Symbol.toPrimitive ? () => 1 : inert,
    set: () => true,
  });
  const colors = new Set<string>();
  const display = new Proxy({
    fillStyle: "",
    clearRect() { colors.clear(); },
    fill() { colors.add(this.fillStyle); },
  }, { get: (target, key) => Reflect.get(target, key) ?? inert });
  const canvas = {
    width: 286, height: 172, dataset: { flowScene: "" },
    getContext: () => display, toggleAttribute() {},
    getBoundingClientRect: () => ({ x: 0, y: 0, width: 286, height: 172 }),
  };
  Object.assign(globalThis, {
    window: { innerWidth: 1200, innerHeight: 800, devicePixelRatio: 1 },
    Path2D: function () { return inert; },
    document: { createElement: () => inert, body: inert, querySelector: () => null },
  });
  const actor = new FlowActor(canvas, false, () => {}, () => {}, () => {});
  return (activity: string, playing: boolean, ready = true, active = true) => {
    now += 1000 / 30;
    const idle = activity === "idle";
    actor.draw({ motionId: idle ? "cat-idle" : "cat-work", scaleY: 1, eyes: [{ h: 18 }, { h: 18 }] }, {
      activity, playing, active, coat: "01",
      signal: { ready, thread: "t", run: idle ? "" : "job", waiting: activity === "waiting" },
    });
    if (canvas.dataset.flowScene === "play" && !actor.stage) {
      assert.ok(Math.abs(actor.hits.head[0] - actor.door.x) < 1, "head hit target missed the doorway");
      const mid = (actor.hits.earL[0] + actor.hits.earR[0]) / 2;
      assert.ok(Math.abs(mid - actor.door.x) < 1, "ear hit targets missed the doorway");
    }
    return { scene: canvas.dataset.flowScene, laptop: colors.has(actor.rig.Rig.THEME.lap), away: actor.playing };
  };
}

it("does not paint the abandoned laptop on landing after work finished during play", (t) => {
  const frame = play(t);
  assert.equal(frame("working", false).laptop, true);
  for (let i = 0; i < 30; i++) frame("working", true);
  assert.equal(frame("idle", true).away, true);
  for (let i = 0; i < 50; i++) {
    const state = frame("idle", false);
    if (!state.away) assert.equal(state.laptop, false);
  }
  assert.equal(frame("idle", false).scene, "idle");
});

it("keeps a known running job at its keyboard across a short unreadable interval on return", (t) => {
  const frame = play(t);
  frame("working", false);
  for (let i = 0; i < 30; i++) frame("working", true);
  for (let i = 0; i < 27; i++) frame("working", false);
  for (let i = 0; i < 18; i++) {
    const state = frame("idle", false, false);
    assert.ok(state.laptop);
  }
  assert.equal(frame("idle", false, false).scene, "B055");
});

it("finishes putting the desk away when the task ends during the last part of the leap", (t) => {
  const frame = play(t);
  frame("working", false);
  for (let i = 0; i < 30; i++) frame("working", true);
  for (let i = 0; i < 32; i++) frame("working", false);
  let cleared = false;
  for (let i = 0; i < 15; i++) {
    const { laptop, away } = frame("idle", false);
    if (away && !laptop) cleared = true;
    if (!away) assert.ok(cleared, "desk vanished at the handoff");
  }
  assert.equal(frame("idle", false).scene, "idle");
});

it("joins the latest wait if the rail stops animating before landing", (t) => {
  const frame = play(t);
  frame("idle", false);
  for (let i = 0; i < 30; i++) frame("idle", true);
  assert.equal(frame("working", false).away, true);
  assert.deepEqual(frame("waiting", false, true, false), { scene: "N11", laptop: true, away: false });
  assert.equal(frame("waiting", false).scene, "N11");
});
