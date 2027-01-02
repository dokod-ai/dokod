import type { BrowserPointerStep } from "@dokod/sdk";

// The cursor of the Agent over the picture of a tab. It moves as the one that the desktop client
// draws over a page of this computer (browser-agent-glow.html).

interface Point {
  readonly x: number;
  readonly y: number;
}

const START: Point = { x: 28, y: 28 };
const MAX_EFFECTS = 12;
const REST_MS = 4500;
const BOX_MS = 480;
const BOX_CLICK_MS = 180;
const TYPING_MS = 1200;
const PRESS_MS = 130;
/** The path stays this far away from the edge of the picture. */
const PATH_MARGIN = 16;

const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));

/** The way to a point: a slight curve that stays in the picture, to one side and then the other. */
export function cursorPath(from: Point, to: Point, size: { width: number; height: number }, side: 1 | -1) {
  const dx = to.x - from.x, dy = to.y - from.y, distance = Math.hypot(dx, dy) || 1;
  const bend = clamp(distance * 0.24, 22, 96);
  const right = Math.max(PATH_MARGIN, size.width - PATH_MARGIN), bottom = Math.max(PATH_MARGIN, size.height - PATH_MARGIN);
  const via = (side: number) => ({ x: from.x + dx * 0.42 - (dy / distance) * bend * side, y: from.y + dy * 0.42 + (dx / distance) * bend * side });
  let control = via(side);
  if (control.x < PATH_MARGIN || control.x > right || control.y < PATH_MARGIN || control.y > bottom) {
    side = side === 1 ? -1 : 1;
    control = via(side);
  }
  control = { x: clamp(control.x, PATH_MARGIN, right), y: clamp(control.y, PATH_MARGIN, bottom) };
  const at = (progress: number): Point => {
    const t = progress < 0.5 ? 4 * progress ** 3 : 1 - (-2 * progress + 2) ** 3 / 2;
    const along = (a: number, b: number, c: number) => (1 - t) ** 2 * a + 2 * (1 - t) * t * b + t ** 2 * c;
    return { x: along(from.x, control.x, to.x), y: along(from.y, control.y, to.y) };
  };
  return { at, side };
}

function div(className: string, ...children: Node[]): HTMLDivElement {
  const element = document.createElement("div");
  element.className = className;
  element.append(...children);
  return element;
}

function arrow(): SVGSVGElement {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  svg.setAttribute("viewBox", "0 0 24 24");
  path.setAttribute("d", "M3.2 2.6L19.6 10.6L12.1 12.6L9.4 20.1L3.2 2.6Z");
  svg.append(path);
  return svg;
}

const put = (element: HTMLElement, { x, y }: Point) => {
  element.style.setProperty("--x", `${x.toFixed(1)}px`);
  element.style.setProperty("--y", `${y.toFixed(1)}px`);
};

export interface AgentCursorBadge {
  readonly iconUrl: string;
  readonly label?: string;
}

export class AgentCursor {
  readonly #box = div("agent-cursor-box");
  readonly #effects = div("agent-cursor-effects");
  readonly #badge = document.createElement("img");
  readonly #tag = div("agent-cursor-tag", this.#badge, div("agent-cursor-dots", div(""), div(""), div("")));
  readonly #cursor = div(
    "agent-cursor",
    div("agent-cursor-arrow", arrow()),
    this.#tag,
  );
  /** Belongs over the picture, and is as large as it. */
  readonly element = div("agent-cursor-layer", this.#box, this.#effects, this.#cursor);

  readonly #reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  /** Where the cursor is in each tab, in the coordinates of its page. */
  readonly #places = new Map<string, Point>();
  readonly #timers = new Map<string, ReturnType<typeof setTimeout>>();
  #tab: string | undefined;
  #pageWidth = 0;
  #scale = 0;
  #at = START; // on the picture
  #side: 1 | -1 = 1;
  #frame = 0;

  constructor() {
    this.#badge.className = "agent-cursor-badge";
    this.#badge.alt = "";
    this.#badge.width = 16;
    this.#badge.height = 16;
    this.#badge.hidden = true;
    this.element.setAttribute("aria-hidden", "true");
    this.element.hidden = true;
  }

  /** Shows the operating Agent's provider icon beside the cursor, or hides it when unknown. */
  setBadge(badge: AgentCursorBadge | null): void {
    const url = badge?.iconUrl?.trim() ?? "";
    if (!url) {
      this.#badge.removeAttribute("src");
      this.#badge.hidden = true;
      return;
    }
    if (this.#badge.getAttribute("src") !== url) {
      this.#badge.src = url;
    }
    this.#badge.hidden = false;
  }

  /** Shows the cursor in a tab whose page is this wide, or hides it. */
  show(tab: string | undefined, pageWidth: number): void {
    const changed = tab !== this.#tab;
    if (changed) this.#clear();
    this.#tab = tab;
    this.#pageWidth = pageWidth;
    this.element.hidden = tab === undefined;
    if (tab === undefined) return;
    if (changed) this.#cursor.classList.add("resting");
    this.#fit(changed);
  }

  /** The picture may have another size now. */
  fit(): void {
    if (this.#tab !== undefined) this.#fit(false);
  }

  #fit(always: boolean): void {
    const scale = this.#pageWidth > 0 ? this.element.clientWidth / this.#pageWidth : 0;
    if (!always && scale === this.#scale) return;
    this.#scale = scale;
    cancelAnimationFrame(this.#frame);
    this.#box.classList.remove("shown", "clicked");
    this.#moveTo(this.#onPicture(this.#places.get(this.#tab!) ?? START));
  }

  step(step: BrowserPointerStep): void {
    if (step.tab_id !== this.#tab || !this.#scale) return;
    this.#places.set(step.tab_id, step);
    const to = this.#onPicture(step), { classList } = this.#cursor;
    this.#glideTo(to, step.duration_ms);
    if (step.box) this.#showBox(step.box, step.kind === "click");
    switch (step.kind) {
      case "click": {
        const right = step.button === "right";
        classList.add("pressing");
        this.#later("press", PRESS_MS, () => classList.remove("pressing"));
        this.#ripple(to, right);
        if ((step.click_count ?? 1) >= 2) this.#later("second", 100, () => this.#ripple(to, right));
        break;
      }
      case "drag-start":
        classList.add("dragging");
        break;
      case "drag-end":
        classList.remove("dragging");
        break;
      case "type":
        classList.add("typing");
        this.#later("typing", TYPING_MS, () => classList.remove("typing"));
        break;
      case "scroll":
        this.#scrolls(to, step.delta_x ?? 0, step.delta_y ?? 0);
        break;
    }
  }

  dispose(): void {
    this.show(undefined, 0);
    this.element.remove();
  }

  #onPicture({ x, y }: Point): Point {
    const { clientWidth, clientHeight } = this.element;
    return { x: clamp(x * this.#scale, 0, clientWidth), y: clamp(y * this.#scale, 0, clientHeight) };
  }

  #later(name: string, ms: number, run: () => void): void {
    clearTimeout(this.#timers.get(name));
    this.#timers.set(name, setTimeout(run, ms));
  }

  #clear(): void {
    cancelAnimationFrame(this.#frame);
    for (const timer of this.#timers.values()) clearTimeout(timer);
    this.#timers.clear();
    this.#cursor.classList.remove("resting", "pressing", "dragging", "typing");
    this.#box.classList.remove("shown", "clicked");
    this.#effects.replaceChildren();
  }

  #moveTo(at: Point): void {
    this.#at = at;
    put(this.#cursor, at);
  }

  #glideTo(to: Point, ms: number | undefined): void {
    this.#cursor.classList.remove("resting");
    this.#later("rest", REST_MS, () => this.#cursor.classList.add("resting"));
    cancelAnimationFrame(this.#frame);
    const distance = Math.hypot(to.x - this.#at.x, to.y - this.#at.y);
    if (distance < 3 || this.#reducedMotion.matches) return this.#moveTo(to);
    const duration = ms || clamp(Math.round(170 + distance * 0.42), 200, 440);
    const { clientWidth: width, clientHeight: height } = this.element;
    const path = cursorPath(this.#at, to, { width, height }, this.#side === 1 ? -1 : 1);
    this.#side = path.side;
    const started = performance.now();
    const draw = (now: number) => {
      const progress = clamp((now - started) / duration, 0, 1);
      this.#moveTo(path.at(progress));
      if (progress < 1) this.#frame = requestAnimationFrame(draw);
    };
    this.#frame = requestAnimationFrame(draw);
  }

  #showBox(box: NonNullable<BrowserPointerStep["box"]>, clicked: boolean): void {
    const from = this.#onPicture(box), to = this.#onPicture({ x: box.x + box.width, y: box.y + box.height });
    const { classList, style } = this.#box;
    if (to.x - from.x < 2 || to.y - from.y < 2) return classList.remove("shown", "clicked");
    put(this.#box, from);
    style.width = `${to.x - from.x}px`;
    style.height = `${to.y - from.y}px`;
    classList.add("shown");
    if (clicked) {
      classList.add("clicked");
      this.#later("boxClick", BOX_CLICK_MS, () => classList.remove("clicked"));
    }
    this.#later("box", BOX_MS, () => classList.remove("shown", "clicked"));
  }

  #effect(className: string, at: Point): HTMLElement {
    const element = div(className);
    put(element, at);
    while (this.#effects.childElementCount >= MAX_EFFECTS) this.#effects.firstElementChild!.remove();
    this.#effects.append(element);
    // Without an animation, for reduced motion, it goes after a moment.
    if (this.#reducedMotion.matches) setTimeout(() => element.remove(), 260);
    else element.onanimationend = () => element.remove();
    return element;
  }

  #ripple(at: Point, right: boolean): void {
    const kind = right ? " right" : "";
    this.#effect("agent-cursor-ripple" + kind, at);
    if (this.#reducedMotion.matches) return;
    this.#effect("agent-cursor-impact" + kind, at);
    this.#effect("agent-cursor-ripple echo" + kind, at);
  }

  #scrolls(at: Point, dx: number, dy: number): void {
    const sideways = Math.abs(dx) > Math.abs(dy), back = (sideways ? dx : dy) < 0;
    const badge = this.#effect("agent-cursor-scroll", at);
    badge.textContent = sideways ? (back ? "←" : "→") : back ? "↑" : "↓";
    badge.style.setProperty("--drift-x", sideways ? (back ? "-10px" : "10px") : "0px");
    badge.style.setProperty("--drift-y", sideways ? "0px" : back ? "-10px" : "10px");
  }
}
