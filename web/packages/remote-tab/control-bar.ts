import { attachTooltip, type RemoteTabTooltipHandle } from "./tooltip.ts";

/** The texts of the bar, which are those of the desktop client. */
export interface ControlBarMessages {
  readonly agentHolding: string;
  readonly humanTakeover: string;
  readonly needsHelp: string;
  readonly takeOver: string;
  readonly handBack: string;
  readonly end: string;
  readonly dismiss: string;
  /** How a bar that the user moved gets back to its place. */
  readonly moveBack: string;
}

/** Where the user put the bar of a tab: how much of the way that it can go across and down, from 0 to 1. */
export interface ControlBarPlace {
  readonly x: number;
  readonly y: number;
}

export interface ControlBarState {
  readonly tab: string;
  /** Who has the tab. The bar is only there while somebody does. */
  readonly owner: "agent" | "human" | undefined;
  /** What the Agent asks the user to do in the tab. */
  readonly request: string;
  /** A change of control is under way. */
  readonly busy: boolean;
  /** Why the last thing that the user did failed. */
  readonly problem: string;
}

export interface ControlBarActions {
  takeOver(): void;
  handBack(): void;
  end(): void;
  dismissProblem(): void;
}

function element<K extends keyof HTMLElementTagNameMap>(tag: K, name: string, ...children: Node[]): HTMLElementTagNameMap[K] {
  const created = document.createElement(tag);
  created.className = name && `tab-control-${name}`;
  created.append(...children);
  return created;
}

function button(name: string, press: () => void, ...children: Node[]): HTMLButtonElement {
  const created = element("button", name, ...children);
  created.type = "button";
  created.onclick = press;
  return created;
}

function icon(size: number, box: number, ...paths: string[]): SVGSVGElement {
  const namespace = "http://www.w3.org/2000/svg";
  const drawing = document.createElementNS(namespace, "svg");
  for (const [name, value] of Object.entries({ width: size, height: size, viewBox: `0 0 ${box} ${box}`, "aria-hidden": true }))
    drawing.setAttribute(name, String(value));
  drawing.append(
    ...paths.map((path) => {
      const line = document.createElementNS(namespace, "path");
      line.setAttribute("d", path);
      return line;
    }),
  );
  return drawing;
}

/** What the bar keeps from the edges of what it moves in. The style sheet has the same. */
const margin = 10;
/** A press that goes less far does not move the bar. */
const slack = 4;
/** The bar goes to an edge that it is this close to. */
const snap = 12;

const limit = (value: number, most: number) => Math.max(0, Math.min(most, value));
const onButton = (event: Event) => (event.target as Element).closest("button") !== null;

/** Who has the tab, and whether the Agent waits for them. */
const symbols = {
  agent: ["M12 8V4H8", "M6 8H18A2 2 0 0 1 20 10V18A2 2 0 0 1 18 20H6A2 2 0 0 1 4 18V10A2 2 0 0 1 6 8Z", "M2 14H4", "M20 14H22", "M15 13V15", "M9 13V15"],
  waiting: ["M22 12A10 10 0 1 1 2 12A10 10 0 1 1 22 12Z", "M12 8V12", "M12 16H12.01"],
  human: ["M17 8A5 5 0 1 1 7 8A5 5 0 1 1 17 8Z", "M20 21A8 8 0 0 0 4 21"],
};

function name(target: HTMLElement, tooltip: RemoteTabTooltipHandle, text: string): void {
  tooltip.set(text);
  target.setAttribute("aria-label", text);
}

/**
 * Who controls the tab on screen, and the way to change that. It floats over the bottom of the
 * picture, or stands right below it in a `remote-tab-group`. With `places` the user can move it
 * within the element around its container, and each tab has its own place there.
 */
export class ControlBar {
  readonly #problemText = element("span", "problem-text");
  readonly #dismiss: HTMLButtonElement;
  readonly #dismissTip: RemoteTabTooltipHandle;
  readonly #problem: HTMLElement;
  readonly #symbol = element("span", "symbol");
  readonly #title = element("span", "title");
  readonly #request = element("span", "request");
  readonly #requestTip: RemoteTabTooltipHandle;
  readonly #changeSymbol = element("span", "change-symbol");
  readonly #changeText = element("span", "");
  readonly #change: HTMLButtonElement;
  readonly #end: HTMLButtonElement;
  readonly #endTip: RemoteTabTooltipHandle;
  readonly #tip = element("div", "tip");
  readonly #pill: HTMLElement;
  readonly #bar: HTMLElement;
  readonly #area: HTMLElement;
  readonly #places: Map<string, ControlBarPlace> | undefined;
  readonly #resized: ResizeObserver | undefined;
  #owner: ControlBarState["owner"];
  #tab = "";
  /** The press that may move the bar: where it began, and where the bar was. */
  #drag: { readonly x: number; readonly y: number; readonly left: number; readonly top: number; moved: boolean } | undefined;

  constructor(container: HTMLElement, actions: ControlBarActions, places?: Map<string, ControlBarPlace>) {
    this.#dismiss = button("dismiss", () => actions.dismissProblem(), icon(11, 12, "M3 3L9 9M9 3L3 9"));
    this.#dismissTip = attachTooltip(this.#dismiss);
    this.#problem = element(
      "div",
      "problem",
      icon(14, 16, "M8 1.75L14.25 13.25H1.75L8 1.75Z", "M8 6V9.25", "M8 11.4V11.45"),
      this.#problemText,
      this.#dismiss,
    );
    this.#problem.setAttribute("role", "alert");
    this.#change = button("change", () => {
      // The key that took the tab over must not hand it back at once.
      this.#change.blur();
      if (this.#owner === "human") actions.handBack();
      else actions.takeOver();
    }, this.#changeSymbol, this.#changeText);
    this.#end = button("icon", () => actions.end(), icon(12, 12, "M2.5 2.5L9.5 9.5M9.5 2.5L2.5 9.5"));
    this.#endTip = attachTooltip(this.#end);
    this.#requestTip = attachTooltip(this.#request, { overflowOnly: true });
    const labels = element("span", "labels", this.#title, this.#request);
    labels.setAttribute("role", "status");
    this.#pill = element("div", "pill", this.#symbol, labels, this.#change, this.#end);
    this.#tip.setAttribute("role", "tooltip");
    this.#tip.hidden = true;
    this.#bar = element("div", "bar", this.#tip, this.#problem, this.#pill);
    this.#bar.hidden = true;
    container.append(this.#bar);
    this.#area = container.parentElement!;
    this.#places = places;
    if (places) {
      this.#letMove(places);
      this.#resized = new ResizeObserver(() => this.#arrange());
      this.#resized.observe(this.#area);
      this.#resized.observe(this.#pill);
    }
  }

  show({ tab, owner, request, busy, problem }: ControlBarState, messages: ControlBarMessages): void {
    if (tab !== this.#tab || owner === undefined) this.#stopDrag();
    this.#tab = tab;
    this.#bar.hidden = owner === undefined;
    const human = owner === "human", asked = human && request !== "";
    if (owner !== undefined && owner !== this.#owner) this.#changeSymbol.replaceChildren(icon(15, 24, ...symbols[human ? "agent" : "human"]));
    this.#owner = owner;
    if (owner === undefined) {
      this.#dismissTip.hide();
      this.#endTip.hide();
      this.#requestTip.hide();
      return;
    }
    const state = asked ? "waiting" : owner;
    if (state !== this.#bar.dataset.state) {
      this.#bar.dataset.state = state;
      this.#symbol.replaceChildren(icon(18, 24, ...symbols[state]));
    }
    this.#problem.hidden = !problem;
    this.#problemText.textContent = problem;
    this.#title.textContent = asked ? messages.needsHelp : human ? messages.humanTakeover : messages.agentHolding;
    this.#request.hidden = !asked;
    this.#request.textContent = asked ? request : "";
    this.#requestTip.set(asked ? request : "");
    this.#changeText.textContent = human ? messages.handBack : messages.takeOver;
    this.#change.disabled = this.#end.disabled = busy;
    name(this.#dismiss, this.#dismissTip, messages.dismiss);
    name(this.#end, this.#endTip, messages.end);
    this.#tip.textContent = messages.moveBack;
    this.#arrange();
  }

  dispose(): void {
    this.#dismissTip.dispose();
    this.#endTip.dispose();
    this.#requestTip.dispose();
    this.#resized?.disconnect();
    this.#bar.remove();
  }

  #letMove(places: Map<string, ControlBarPlace>): void {
    const pill = this.#pill;
    this.#bar.classList.add("movable");
    const grip = element("span", "grip", icon(14, 24, ...[5, 12, 19].flatMap((y) => [`M9 ${y}H9.01`, `M15 ${y}H15.01`])));
    pill.prepend(grip);
    // Whoever moves the bar goes on typing in the page.
    pill.onmousedown = (event) => {
      if (!onButton(event)) event.preventDefault();
    };
    pill.onpointerdown = (event) => {
      if (onButton(event) || event.button !== 0 || !event.isPrimary) return;
      const at = pill.getBoundingClientRect(), area = this.#area.getBoundingClientRect();
      const left = at.left - area.left - this.#area.clientLeft - margin, top = at.top - area.top - this.#area.clientTop - margin;
      this.#drag = { x: event.clientX, y: event.clientY, left, top, moved: false };
      // The page below gets nothing of what the pointer does until it is released.
      pill.setPointerCapture(event.pointerId);
    };
    pill.onpointermove = (event) => {
      const drag = this.#drag;
      if (!drag || !event.isPrimary) return;
      const x = event.clientX - drag.x, y = event.clientY - drag.y;
      if (!drag.moved && Math.hypot(x, y) < slack) return;
      drag.moved = true;
      this.#bar.classList.add("moving");
      this.#put(places, drag.left + x, drag.top + y);
    };
    pill.onlostpointercapture = () => {
      const place = places.get(this.#tab), moved = this.#drag?.moved;
      this.#stopDrag();
      if (!moved || !place) return;
      const { across, down } = this.#room();
      const settled = (part: number, most: number) => (part * most < snap ? 0 : most - part * most < snap ? most : part * most);
      this.#glide(() => {
        this.#put(places, settled(place.x, across), settled(place.y, down));
        this.#forgetIfBack(places);
      });
    };
    pill.ondblclick = (event) => {
      if (onButton(event) || !places.delete(this.#tab)) return;
      this.#glide(() => this.#arrange());
    };
  }

  #stopDrag(): void {
    this.#drag = undefined;
    this.#bar.classList.remove("moving");
  }

  /** How far the bar can go from the top left. */
  #room(): { readonly across: number; readonly down: number } {
    const { clientWidth, clientHeight } = this.#area, { offsetWidth, offsetHeight } = this.#pill;
    return { across: Math.max(0, clientWidth - offsetWidth - 2 * margin), down: Math.max(0, clientHeight - offsetHeight - 2 * margin) };
  }

  #put(places: Map<string, ControlBarPlace>, left: number, top: number): void {
    const { across, down } = this.#room();
    places.set(this.#tab, { x: across ? limit(left, across) / across : 0.5, y: down ? limit(top, down) / down : 1 });
    this.#arrange();
  }

  /** A bar that the user dragged back to where the style sheet has it belongs there again, also when that moves. */
  #forgetIfBack(places: Map<string, ControlBarPlace>): void {
    const place = places.get(this.#tab)!, at = this.#bar.getBoundingClientRect();
    places.delete(this.#tab);
    this.#arrange();
    const back = this.#bar.getBoundingClientRect();
    if (Math.hypot(at.left - back.left, at.top - back.top) < slack) return;
    places.set(this.#tab, place);
    this.#arrange();
  }

  /** Puts the bar where the user wants it in the room that there is now, or else where the style sheet has it. */
  #arrange(): void {
    const place = this.#places?.get(this.#tab), { style, classList } = this.#bar;
    classList.toggle("moved", place !== undefined && place.y < 1);
    // The style sheet shows it while the pointer is on the bar.
    this.#tip.hidden = !place || this.#drag?.moved === true;
    if (!place) {
      style.top = style.bottom = style.transform = "";
      return;
    }
    const { across, down } = this.#room();
    // What went wrong is told above the bar, and has to fit in there.
    const above = this.#problem.hidden ? 0 : this.#pill.offsetTop - this.#problem.offsetTop;
    const top = Math.round(Math.min(down, Math.max(above, place.y * down)));
    // The tip stands on top of all that, or below the bar where the top has no room for it.
    classList.toggle("tip-below", top - above < this.#tip.offsetHeight);
    style.top = `${margin + top}px`;
    style.bottom = "auto";
    style.transform = `translateX(${Math.round((place.x - 0.5) * across)}px)`;
  }

  /** Shows the way to a new place, wherever the bar was. */
  #glide(move: () => void): void {
    const before = this.#bar.getBoundingClientRect();
    move();
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const after = this.#bar.getBoundingClientRect();
    this.#bar.animate([{ translate: `${before.left - after.left}px ${before.top - after.top}px` }, { translate: "0 0" }], { duration: 130, easing: "ease-out" });
  }
}
