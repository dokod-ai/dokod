/**
 * What an Agent does with the mouse and the keyboard, for the cursor that the overlay
 * draws. It is read from the CDP input commands, so clicks of scripts show up too.
 */

import type { PixelRect } from "../panel/layout.ts";

export type AgentPointerKind = "move" | "click" | "drag-start" | "drag-end" | "type" | "scroll";

export interface AgentPointerStep {
  readonly kind: AgentPointerKind;
  readonly x: number;
  readonly y: number;
  readonly button?: "left" | "right" | "middle";
  readonly clickCount?: number;
  readonly deltaX?: number;
  readonly deltaY?: number;
  /** How long the cursor takes to get there. */
  readonly durationMs?: number;
  /** The control it is about, when that is known. */
  readonly box?: PixelRect;
}

/** Where the overlay shows the cursor first. */
const START = { x: 28, y: 28 };
const MIN_GLIDE_DISTANCE = 4;
/** The overlay shows typing for a moment, so not every key has to report it. */
const TYPING_INTERVAL_MS = 150;

const BUTTONS = new Set(["left", "right", "middle"]);

export class AgentPointer {
  private at = START;
  private arrivesAt = 0;
  private typedAt = 0;
  private pressed = false;
  private dragging = false;

  /** The steps to draw for one input command, and how long both wait for the cursor. */
  follow(method: string, params: Record<string, unknown>, now: number): { readonly steps: AgentPointerStep[]; readonly waitMs: number } {
    const steps: AgentPointerStep[] = [];
    let waitMs = 0;
    const { type } = params;
    if (method === "Input.dispatchMouseEvent" || method === "Input.dispatchDragEvent") {
      const x = Number(params["x"]);
      const y = Number(params["y"]);
      const button = (BUTTONS.has(String(params["button"])) ? params["button"] : "left") as "left" | "right" | "middle";
      switch (type) {
        case "mouseMoved":
        case "dragEnter":
        case "dragOver":
          if (this.pressed && !this.dragging) {
            this.dragging = true;
            steps.push({ kind: "drag-start", ...this.at });
          }
          steps.push(this.moveTo(x, y, now));
          break;
        case "mousePressed":
          waitMs = Math.max(0, this.arrivesAt - now);
          this.pressed = true;
          this.at = { x, y };
          steps.push({ kind: "click", x, y, button, clickCount: Number(params["clickCount"] ?? 1) });
          break;
        case "mouseReleased":
        case "drop":
        case "dragCancel":
          if (this.dragging) {
            waitMs = Math.max(0, this.arrivesAt - now);
            steps.push({ kind: "drag-end", ...this.at });
          }
          this.pressed = false;
          this.dragging = false;
          break;
        case "mouseWheel":
          this.at = { x, y };
          steps.push({ kind: "scroll", x, y, deltaX: Number(params["deltaX"] ?? 0), deltaY: Number(params["deltaY"] ?? 0) });
          break;
      }
    } else if (type !== "keyUp" && type !== "char" && now - this.typedAt >= TYPING_INTERVAL_MS) {
      this.typedAt = now;
      // Never says what is typed.
      steps.push({ kind: "type", ...this.at });
    }
    return { steps, waitMs };
  }

  private moveTo(x: number, y: number, now: number): AgentPointerStep {
    const distance = Math.hypot(x - this.at.x, y - this.at.y);
    this.at = { x, y };
    if (distance < MIN_GLIDE_DISTANCE) return { kind: "move", x, y };
    const durationMs = Math.max(200, Math.min(440, Math.round(170 + distance * 0.42)));
    this.arrivesAt = now + durationMs;
    return { kind: "move", x, y, durationMs };
  }
}
