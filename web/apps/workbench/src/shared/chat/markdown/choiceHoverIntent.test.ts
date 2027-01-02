import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  CHOICE_CARD_SWITCH_DELAY_MS,
  CHOICE_HOVER_CLEAR_DELAY_MS,
  CHOICE_HOVER_ENTER_DELAY_MS,
  CHOICE_HOVER_SWITCH_DELAY_MS,
  createChoiceHoverIntentController,
  createChoicePointerTrail,
} from "./choiceHoverIntent.ts";

function setup() {
  let now = 1000;
  let nextId = 1;
  const tasks = new Map<number, { at: number; fn: () => void }>();
  const events: Array<string | null> = [];
  const ctrl = createChoiceHoverIntentController<{ label: string }, string>({
    getKey: (item) => item.label,
    onActiveChange: (item) => events.push(item?.label ?? null),
    setTimeoutFn: (fn, ms) => (tasks.set(nextId, { at: now + ms, fn }), nextId++),
    clearTimeoutFn: (id) => void tasks.delete(id),
    nowFn: () => now,
  });
  const advance = (ms: number) => {
    const end = now + ms;
    while (true) {
      const next = [...tasks.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!next) break;
      tasks.delete(next[0]);
      now = next[1].at;
      next[1].fn();
    }
    now = end;
  };
  return { ctrl, events, advance, pending: () => tasks.size };
}

describe("choiceHoverIntent", () => {
  const a = { label: "A" };
  const b = { label: "B" };

  it("delays cold hover and ignores fast sweeps", () => {
    const { ctrl, events, advance } = setup();
    ctrl.pointerEnter(a, "a");
    advance(CHOICE_HOVER_ENTER_DELAY_MS - 40);
    ctrl.pointerLeave();
    advance(300);
    assert.deepEqual(events, []);

    ctrl.pointerEnter(a, "a");
    advance(CHOICE_HOVER_ENTER_DELAY_MS);
    assert.deepEqual(events, ["A"]);
  });

  it("clears previous choice on switch and cleans up on leave or clearImmediately", () => {
    const { ctrl, events, advance, pending } = setup();
    ctrl.focus(a, "a");
    assert.deepEqual(events, ["A"]);

    ctrl.pointerEnter(b, "b");
    assert.deepEqual(events, ["A", null]);
    advance(CHOICE_HOVER_SWITCH_DELAY_MS);
    assert.deepEqual(events, ["A", null, "B"]);

    ctrl.pointerLeave();
    advance(CHOICE_HOVER_CLEAR_DELAY_MS);
    ctrl.pointerEnter(a, "a");
    ctrl.clearImmediately({ resetWarm: true });
    advance(300);
    assert.deepEqual(events, ["A", null, "B", null]);
    assert.equal(pending(), 0);
  });

  it("waits for a moving pointer to rest before switching", () => {
    const { ctrl, events, advance } = setup();
    ctrl.focus(a, "a");
    ctrl.pointerEnter(b, "b");
    for (let step = 0; step < 5; step += 1) {
      advance(CHOICE_HOVER_SWITCH_DELAY_MS - 20);
      ctrl.pointerMove();
    }
    assert.deepEqual(events, ["A", null]);
    advance(CHOICE_HOVER_SWITCH_DELAY_MS);
    assert.deepEqual(events, ["A", null, "B"]);

    ctrl.pointerMove();
    advance(300);
    assert.deepEqual(events, ["A", null, "B"]);
  });

  it("switches at once when the pointer leaves the open card behind", () => {
    const { ctrl, events, advance } = setup();
    ctrl.focus(a, "a");
    ctrl.pointerLeave();
    ctrl.pointerEnter(b, "b", { distance: 60, leaving: true });
    assert.deepEqual(events, ["A", "B"]);
    advance(300);
    assert.deepEqual(events, ["A", "B"]);
  });

  it("keeps the open card while the pointer crosses another choice on its way there", () => {
    const { ctrl, events, advance } = setup();
    ctrl.focus(a, "a");
    ctrl.pointerEnter(b, "b", { distance: 60, leaving: false });
    for (let step = 0; step < 5; step += 1) {
      advance(CHOICE_CARD_SWITCH_DELAY_MS - 10);
      ctrl.pointerMove(50 - step * 5);
    }
    assert.deepEqual(events, ["A"]);
    advance(CHOICE_CARD_SWITCH_DELAY_MS);
    assert.deepEqual(events, ["A", "B"]);

    ctrl.pointerMove(5);
    advance(300);
    assert.deepEqual(events, ["A", "B"]);
  });

  it("does not extend the wait for a pointer that gets no closer to the card", () => {
    const { ctrl, events, advance } = setup();
    ctrl.focus(a, "a");
    ctrl.pointerEnter(b, "b", { distance: 20, leaving: false });
    ctrl.pointerMove(19);
    for (const distance of [20, 19, 20, 19, 20, 19]) {
      advance(CHOICE_CARD_SWITCH_DELAY_MS / 6);
      ctrl.pointerMove(distance);
    }
    assert.deepEqual(events, ["A", "B"]);
  });
});

describe("choicePointerTrail", () => {
  const above = { left: 0, top: 0, right: 346, bottom: 100 };
  const below = { left: 0, top: 300, right: 346, bottom: 400 };
  /** Steps are 10 ms apart, unless a third number says how long the pointer took. */
  const isLeaving = (card: typeof above, ...path: Array<[number, number, number?]>) => {
    const trail = createChoicePointerTrail();
    let at = 0;
    const points = path.map(([x, y, ms = 10]) => ({ x, y, at: (at += ms) }));
    for (const point of points.slice(0, -1)) trail.add(point);
    return trail.isLeaving(points.at(-1)!, card);
  };

  it("recognizes leaving a card on either side", () => {
    assert.equal(isLeaving(above, [100, 180], [100, 200]), true);
    assert.equal(isLeaving(above, [100, 200], [100, 180]), false);
    assert.equal(isLeaving(below, [100, 200], [100, 180]), true);
    assert.equal(isLeaving(below, [100, 180], [100, 200]), false);
    assert.equal(isLeaving(above, [570, 127], [600, 130]), true);
    assert.equal(isLeaving(above, [600, 130], [570, 127]), false);
  });

  it("does not take sideways travel, jitter or a first sighting for leaving", () => {
    assert.equal(isLeaving(above, [100, 130], [160, 133]), false);
    assert.equal(isLeaving(above, [100, 200], [100, 190], [100, 180], [100, 182]), false);
    assert.equal(isLeaving(above, [100, 130]), false);
  });

  it("forgets the way it came once the pointer turned back or rested", () => {
    assert.equal(isLeaving(above, [100, 140], [100, 148], [100, 143]), false);
    assert.equal(isLeaving(above, [100, 140], [100, 148], [92, 147]), true);
    assert.equal(isLeaving(above, [100, 140], [100, 148], [92, 147, 200]), false);
    assert.equal(isLeaving(above, [100, 160], [100, 140], [100, 150]), true);
  });
});
