import assert from "node:assert/strict";
import test from "node:test";

import { AgentPointer } from "./agent-pointer.ts";

const mouse = (pointer: AgentPointer, now: number, type: string, x: number, y: number, more = {}) =>
  pointer.follow("Input.dispatchMouseEvent", { type, x, y, ...more }, now);

test("AgentPointer 点击前等光标滑到目标，连续移动不等", () => {
  const pointer = new AgentPointer();
  const move = mouse(pointer, 1000, "mouseMoved", 128, 28);
  assert.deepEqual(move, { steps: [{ kind: "move", x: 128, y: 28, durationMs: 212 }], waitMs: 0 });
  assert.equal(mouse(pointer, 1010, "mouseMoved", 130, 28).waitMs, 0);
  const press = mouse(pointer, 1012, "mousePressed", 130, 28, { button: "right", clickCount: 1 });
  assert.deepEqual(press, { steps: [{ kind: "click", x: 130, y: 28, button: "right", clickCount: 1 }], waitMs: 200 });
  assert.deepEqual(mouse(pointer, 1220, "mouseReleased", 130, 28).steps, []);
  assert.equal(mouse(pointer, 1220, "mousePressed", 130, 28).waitMs, 0);
});

test("AgentPointer 按住移动是拖拽，文件式拖放也一样", () => {
  const pointer = new AgentPointer();
  mouse(pointer, 0, "mousePressed", 10, 10);
  assert.deepEqual(mouse(pointer, 0, "mouseMoved", 11, 10).steps.map(({ kind }) => kind), ["drag-start", "move"]);
  const over = pointer.follow("Input.dispatchDragEvent", { type: "dragOver", x: 90, y: 10 }, 0);
  const { durationMs } = over.steps[0]!;
  assert.deepEqual(over.steps.map(({ kind }) => kind), ["move"]);
  const drop = pointer.follow("Input.dispatchDragEvent", { type: "drop", x: 90, y: 10 }, 0);
  assert.deepEqual(drop, { steps: [{ kind: "drag-end", x: 90, y: 10 }], waitMs: durationMs });
  assert.deepEqual(mouse(pointer, 0, "mouseMoved", 10, 10).steps.map(({ kind }) => kind), ["move"]);
});

test("AgentPointer 只报告正在输入，不带内容，也不为每个按键重复", () => {
  const pointer = new AgentPointer();
  mouse(pointer, 0, "mouseWheel", 50, 60, { deltaY: 120 });
  assert.deepEqual(pointer.follow("Input.insertText", { text: "secret" }, 1000).steps, [{ kind: "type", x: 50, y: 60 }]);
  const key = (type: string, now: number) => pointer.follow("Input.dispatchKeyEvent", { type, key: "s" }, now).steps.length;
  assert.deepEqual([key("keyDown", 1010), key("keyUp", 2000), key("keyDown", 2000)], [0, 0, 1]);
});
