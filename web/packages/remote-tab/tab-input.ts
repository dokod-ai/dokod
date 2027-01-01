import type { BrowserViewCommand } from "@dokod/sdk";

const MOVE_INTERVAL_MS = 40;
/** How far a finger moves, in pixels, before it is no longer a tap. */
const tapSlop = 10;
/** A finger that stays this long presses the mouse, and then drags. */
const holdMs = 500;
/** How much of its speed the page keeps in each millisecond after a finger let go. */
const glideFriction = 0.997;

type MouseCommand = Extract<BrowserViewCommand, { type: "mouse" }>;

export interface TabInputHost {
  /** The user has the tab and sees its current picture. */
  ready(): boolean;
  /** The user sees the current picture, and may scroll and point even while an Agent has the tab. */
  watching(): boolean;
  /** The user can work on the tab, even if its picture is missing. */
  usable(): boolean;
  /** Size of the page in CSS pixels. */
  size(): { width: number; height: number };
  /** Sends one input and reports its failure to the user. */
  act(command: BrowserViewCommand): void;
  /** Sends one pointer move. Its failure means nothing to the user. */
  move(command: BrowserViewCommand): Promise<void>;
}

/** The longest text that the Browser takes in one command, in bytes. */
const maxTextBytes = 4096;

/** Splits a text into parts that the Browser takes, between characters. */
export function textParts(text: string): string[] {
  const encoder = new TextEncoder();
  const parts: string[] = [];
  let part = "", size = 0;
  for (const character of text) {
    const bytes = encoder.encode(character).length;
    if (size + bytes > maxTextBytes) {
      parts.push(part);
      part = "";
      size = 0;
    }
    part += character;
    size += bytes;
  }
  if (part) parts.push(part);
  return parts;
}

const modifiers = (event: MouseEvent | KeyboardEvent) =>
  (event.altKey ? 1 : 0) |
  (event.ctrlKey ? 2 : 0) |
  (event.metaKey ? 4 : 0) |
  (event.shiftKey ? 8 : 0);

/** A finger on the picture. What it means shows once it moves, stays or leaves. */
interface Touch {
  readonly down: PointerEvent;
  last: PointerEvent;
  does: "undecided" | "scroll" | "drag" | "nothing";
  readonly hold: ReturnType<typeof setTimeout>;
  /** Pixels per millisecond. */
  speed: { x: number; y: number };
}

/**
 * Turns mouse, touch, keyboard, IME and paste on the picture of a tab into input for its
 * page. A native text field over the picture keeps IME and candidate windows local.
 */
export class TabInput {
  readonly #screen: HTMLElement;
  readonly #keyboard: HTMLTextAreaElement;
  readonly #host: TabInputHost;
  #composing = false;
  #clearTimer: ReturnType<typeof setTimeout> | undefined;
  #lastMove = 0;
  #moving = false;
  #moves = 0; // Moves of an earlier connection no longer hold up new ones.
  #nextMove: MouseCommand | undefined;
  #moveTimer: ReturnType<typeof setTimeout> | undefined;
  #wheel: { x: number; y: number; modifiers: number; delta_x: number; delta_y: number } | undefined;
  #wheelFrame: number | undefined;
  #touch: Touch | undefined;
  /** The last press, if it was one of a finger. A keyboard on the screen follows only those. */
  #tapped: PointerEvent | undefined;
  /** What the text field holds between inputs (see #padding). */
  #empty = "";
  #glideFrame: number | undefined;

  constructor(screen: HTMLElement, keyboard: HTMLTextAreaElement, host: TabInputHost, signal: AbortSignal) {
    this.#screen = screen;
    this.#keyboard = keyboard;
    this.#host = host;
    this.#listenToPointer();
    this.#listenToKeyboard();
    window.addEventListener("blur", () => this.#releaseHeld(), { signal });
  }

  focus(): void {
    this.#keyboard.focus({ preventScroll: true });
  }

  /** Closes the local keyboard without sending a click to the remote page. */
  blur(): void {
    this.#keyboard.blur();
  }

  /** Opens or closes the keyboard on the screen, after a finger went into a text field or out of it. */
  takesText(editing: boolean): void {
    if (!this.#tapped) return;
    if (editing && this.#host.ready()) {
      this.#pad();
      this.#focusAt(this.#tapped);
    } else if (!editing) this.#keyboard.blur();
  }

  /** A finger opened the keyboard on the screen, which closes with the text field. */
  get keyboardOpen(): boolean {
    return this.#tapped !== undefined && this.#keyboard.matches(":focus");
  }

  // The keyboard of a phone reports a deletion only when there is something to delete.
  #pad(): void {
    this.#empty = " ";
    if (!this.#composing) this.#keyboard.value = this.#empty;
  }

  /** Drops moves and scrolling that were not sent yet, and forgets those in flight on a new connection. */
  dropMoves(newConnection = false): void {
    this.#nextMove = undefined;
    clearTimeout(this.#moveTimer);
    this.#moveTimer = undefined;
    if (newConnection) {
      this.#moving = false;
      this.#moves++;
    }
    this.#wheel = undefined;
    this.#cancelWheelFrame();
    this.#stopGliding();
  }

  // Let Chromium finish updating its marked text and selection before clearing
  // the temporary textarea. A new composition owns the field until it commits.
  clearText(): void {
    if (this.#keyboard.value === this.#empty || this.#clearTimer !== undefined) return;
    this.#clearTimer = setTimeout(() => {
      this.#clearTimer = undefined;
      if (!this.#composing) this.#keyboard.value = this.#empty;
    }, 0);
  }

  /** Stops everything that is pending, when the view ends or its page goes away. */
  stop(): void {
    clearTimeout(this.#clearTimer);
    this.#clearTimer = undefined;
    this.#endTouch();
    this.dropMoves(true);
  }

  #releaseHeld(): void {
    if (this.#host.usable()) this.#host.act({ type: "reset_input" });
  }

  #position(event: MouseEvent): { x: number; y: number } {
    const rect = this.#screen.getBoundingClientRect();
    const { width, height } = this.#host.size();
    return {
      x: Math.max(0, Math.min(width, ((event.clientX - rect.left) * width) / rect.width)),
      y: Math.max(0, Math.min(height, ((event.clientY - rect.top) * height) / rect.height)),
    };
  }

  // The candidate window of an IME opens next to the place that was clicked.
  #focusAt(event: MouseEvent): void {
    const rect = this.#screen.getBoundingClientRect();
    this.#keyboard.style.left = `${Math.max(0, Math.min(rect.width - 2, event.clientX - rect.left))}px`;
    this.#keyboard.style.top = `${Math.max(0, Math.min(rect.height - 2, event.clientY - rect.top))}px`;
    this.focus();
  }

  #flushMove(): void {
    if (this.#moving || !this.#nextMove || !this.#host.watching()) return;
    const elapsed = performance.now() - this.#lastMove;
    if (elapsed < MOVE_INTERVAL_MS) {
      this.#moveTimer ??= setTimeout(() => {
        this.#moveTimer = undefined;
        this.#flushMove();
      }, MOVE_INTERVAL_MS - elapsed);
      return;
    }
    const command = this.#nextMove;
    const moves = this.#moves;
    this.#nextMove = undefined;
    this.#moving = true;
    this.#lastMove = performance.now();
    this.#host
      .move(command)
      .catch(() => {})
      .finally(() => {
        if (moves !== this.#moves) return;
        this.#moving = false;
        this.#flushMove();
      });
  }

  #cancelWheelFrame(): void {
    if (this.#wheelFrame !== undefined) cancelAnimationFrame(this.#wheelFrame);
    this.#wheelFrame = undefined;
  }

  #flushWheel(): void {
    this.#cancelWheelFrame();
    const batch = this.#wheel;
    this.#wheel = undefined;
    if (!batch || !this.#host.watching()) return;
    if (batch.delta_x === 0 && batch.delta_y === 0) return;
    this.#host.act({
      type: "mouse",
      event: "mouseWheel",
      x: batch.x,
      y: batch.y,
      button: "none",
      delta_x: Math.max(-10000, Math.min(10000, batch.delta_x)),
      delta_y: Math.max(-10000, Math.min(10000, batch.delta_y)),
      modifiers: batch.modifiers,
    });
  }

  #mouse(event: MouseEvent, type: "mousePressed" | "mouseReleased" | "mouseMoved", focusOnPress = true): void {
    if (type === "mouseMoved" ? !this.#host.watching() : !this.#host.ready()) return;
    event.preventDefault();
    const buttons = ["left", "middle", "right"] as const;
    const pressed = this.#host.ready() ? event.buttons : 0;
    // Chromium drags only when a move names the button that is held.
    const held = pressed & 1 ? "left" : pressed & 2 ? "right" : pressed & 4 ? "middle" : "none";
    const command: MouseCommand = {
      type: "mouse",
      event: type,
      ...this.#position(event),
      button: type === "mouseMoved" ? held : buttons[event.button] || "none",
      buttons: pressed,
      modifiers: modifiers(event),
      click_count: type === "mouseMoved" ? 0 : Math.max(1, Math.min(3, event.detail)),
    };
    if (type === "mouseMoved") {
      this.#nextMove = command;
      this.#flushMove();
      return;
    }
    this.dropMoves();
    this.#lastMove = performance.now();
    if (type === "mousePressed" && focusOnPress) this.#focusAt(event);
    this.#host.act(command);
  }

  #listenToPointer(): void {
    const screen = this.#screen;
    screen.addEventListener("pointerdown", (event) => {
      if (event.pointerType === "touch") return this.#touchStart(event);
      this.#tapped = undefined;
      if (!this.#host.ready()) return;
      screen.setPointerCapture(event.pointerId);
      // Mouse compatibility events supply the native double/triple click count.
      if (event.pointerType !== "mouse") this.#mouse(event, "mousePressed");
    });
    screen.addEventListener("pointerup", (event) => {
      if (event.pointerType === "touch") this.#touchEnd(event);
      else if (event.pointerType !== "mouse") this.#mouse(event, "mouseReleased");
    });
    // Otherwise the browser clicks a second time for the tap, and focuses the picture. Safari does so
    // also after a pointerdown that was prevented.
    screen.addEventListener("touchend", (event) => event.preventDefault(), { passive: false });
    screen.addEventListener("mousedown", (event) => this.#mouse(event, "mousePressed"));
    screen.addEventListener("mouseup", (event) => this.#mouse(event, "mouseReleased"));
    screen.addEventListener("pointermove", (event) => {
      if (event.pointerType === "touch") this.#touchMove(event);
      else this.#mouse(event, "mouseMoved");
    });
    screen.addEventListener("pointercancel", () => {
      this.#endTouch();
      this.#releaseHeld();
    });
    screen.addEventListener("contextmenu", (event) => event.preventDefault());
    screen.addEventListener("focus", () => {
      if (this.#host.ready()) this.focus();
    });
    screen.addEventListener("wheel", (event) => this.#scroll(event), { passive: false });
  }

  #touchStart(event: PointerEvent): void {
    // Another finger is not a second mouse.
    if (this.#touch || !this.#host.watching()) return;
    this.#screen.setPointerCapture(event.pointerId);
    // As in any browser, a finger stops a page that still glides, and clicks nothing in it.
    const does = this.#glideFrame === undefined ? "undecided" : "nothing";
    this.#stopGliding();
    const hold = setTimeout(() => {
      if (this.#touch?.does === "undecided") this.#drag(this.#touch);
    }, holdMs);
    this.#touch = { down: event, last: event, does, hold, speed: { x: 0, y: 0 } };
  }

  #touchMove(event: PointerEvent): void {
    const touch = this.#touch;
    if (touch?.down.pointerId !== event.pointerId) return;
    if (touch.does === "undecided" || touch.does === "nothing") {
      const x = Math.abs(event.clientX - touch.down.clientX), y = Math.abs(event.clientY - touch.down.clientY);
      if (Math.max(x, y) <= tapSlop) return;
      // A slider, such as the one of a captcha, needs a mouse that holds it. Pages scroll up and down.
      if (x > y && touch.does === "undecided" && this.#host.ready()) this.#drag(touch);
      else {
        touch.does = "scroll";
        // Dragging the page dismisses the on-screen keyboard, matching native mobile apps.
        if (this.keyboardOpen || (typeof this.#keyboard.matches === "function" && this.#keyboard.matches(":focus"))) this.blur();
      }
    }
    if (touch.does === "drag") this.#mouse(event, "mouseMoved");
    else if (touch.does === "scroll") {
      const x = touch.last.clientX - event.clientX, y = touch.last.clientY - event.clientY;
      const elapsed = Math.max(1, event.timeStamp - touch.last.timeStamp);
      touch.speed = { x: touch.speed.x * 0.4 + (x / elapsed) * 0.6, y: touch.speed.y * 0.4 + (y / elapsed) * 0.6 };
      this.#scrollBy(touch.down, x, y);
    }
    touch.last = event;
  }

  #touchEnd(event: PointerEvent): void {
    const touch = this.#touch;
    if (touch?.down.pointerId !== event.pointerId) return;
    this.#endTouch();
    if (touch.does === "undecided") this.#press(touch.down);
    if (touch.does === "undecided" || touch.does === "drag") this.#mouse(event, "mouseReleased");
    // A finger that rests before it leaves holds the page where it is.
    if (touch.does === "scroll" && event.timeStamp - touch.last.timeStamp < 60) this.#glide(touch.down, touch.speed);
  }

  #endTouch(): void {
    clearTimeout(this.#touch?.hold);
    this.#touch = undefined;
  }

  #drag(touch: Touch): void {
    if (!this.#host.ready()) return;
    touch.does = "drag";
    this.#press(touch.down);
  }

  #press(down: PointerEvent): void {
    // What the user still composes belongs to the field that they leave.
    if (this.#composing) this.#keyboard.blur();
    this.#tapped = down;
    this.#mouse(down, "mousePressed", false);
  }

  #scrollBy(at: PointerEvent, x: number, y: number): void {
    // The picture may show the page smaller than it is.
    const scale = this.#host.size().width / this.#screen.getBoundingClientRect().width;
    this.#addWheel(this.#position(at), modifiers(at), x * scale, y * scale);
  }

  #glide(at: PointerEvent, speed: { x: number; y: number }): void {
    let last = performance.now(), { x, y } = speed;
    const step = (now: number) => {
      const elapsed = Math.max(0, now - last), slower = glideFriction ** elapsed;
      last = now;
      x *= slower;
      y *= slower;
      this.#glideFrame = undefined;
      if (Math.hypot(x, y) < 0.05 || !this.#host.watching()) return;
      this.#scrollBy(at, x * elapsed, y * elapsed);
      this.#glideFrame = requestAnimationFrame(step);
    };
    this.#glideFrame = requestAnimationFrame(step);
  }

  #stopGliding(): void {
    if (this.#glideFrame !== undefined) cancelAnimationFrame(this.#glideFrame);
    this.#glideFrame = undefined;
  }

  #scroll(event: WheelEvent): void {
    if (!this.#host.watching()) return;
    event.preventDefault();
    this.#addWheel(this.#position(event), modifiers(event), event.deltaX, event.deltaY);
  }

  #addWheel({ x, y }: { x: number; y: number }, held: number, deltaX: number, deltaY: number): void {
    const batch = this.#wheel;
    if (batch && (batch.modifiers !== held || Math.abs(batch.x - x) > 1 || Math.abs(batch.y - y) > 1)) this.#flushWheel();
    this.#wheel ??= { x, y, modifiers: held, delta_x: 0, delta_y: 0 };
    this.#wheel.delta_x += deltaX;
    this.#wheel.delta_y += deltaY;
    this.#wheelFrame ??= requestAnimationFrame(() => this.#flushWheel());
  }

  #commit(text: string | null | undefined): void {
    if (this.#host.ready() && text) this.#host.act({ type: "text", text });
    this.clearText();
  }

  #listenToKeyboard(): void {
    const keyboard = this.#keyboard;
    keyboard.addEventListener("blur", () => {
      this.#composing = false;
      this.clearText();
      this.#releaseHeld();
    });
    keyboard.addEventListener("compositionstart", () => {
      this.#composing = true;
    });
    keyboard.addEventListener("compositionend", (event) => {
      this.#composing = false;
      this.#commit(event.data);
    });
    keyboard.addEventListener("input", (event) => {
      const edit = event as InputEvent;
      if (
        this.#composing ||
        edit.isComposing ||
        edit.inputType === "insertCompositionText" ||
        edit.inputType === "insertFromComposition"
      )
        return;
      // Some keyboards on a screen report no key for these.
      if (edit.inputType.startsWith("delete")) this.#pressKey("Backspace", 8);
      else if (edit.inputType === "insertLineBreak") this.#pressKey("Enter", 13, "\r");
      this.#commit(edit.data);
    });
    keyboard.addEventListener("keydown", (event) => this.#key(event, "keyDown"));
    keyboard.addEventListener("keyup", (event) => this.#key(event, "keyUp"));
    keyboard.addEventListener("paste", (event) => {
      if (!this.#host.ready()) return;
      event.preventDefault();
      this.#commit(event.clipboardData?.getData("text/plain"));
    });
  }

  #pressKey(key: string, keyCode: number, text?: string): void {
    if (!this.#host.ready()) return;
    const press = { type: "key", key, code: key, key_code: keyCode, modifiers: 0 } as const;
    this.#host.act({ ...press, event: "keyDown", ...(text ? { text } : {}) });
    this.#host.act({ ...press, event: "keyUp" });
  }

  #key(event: KeyboardEvent, kind: "keyDown" | "keyUp"): void {
    if (
      !this.#host.ready() ||
      this.#composing ||
      event.isComposing ||
      event.keyCode === 229 ||
      event.key === "Dead" ||
      event.key === "Process"
    )
      return;
    const shortcut = event.ctrlKey || event.metaKey;
    if (shortcut && event.key.toLowerCase() === "v") return;
    // Normal key events preserve website key handlers and native undo grouping.
    // The local textarea owns IME, dead keys, option characters and Unicode.
    const printable = !shortcut && !event.altKey && /^[\x20-\x7e]$/.test(event.key);
    if (event.key.length === 1 && !shortcut && !printable) return;
    const text = printable ? event.key : event.key === "Enter" && !shortcut && !event.altKey ? "\r" : "";
    event.preventDefault();
    // The key belongs to the page, not to a shortcut of the app around the picture.
    event.stopPropagation();
    let flags = modifiers(event);
    const key = event.key.toLowerCase();
    let command: "selectAll" | "undo" | "redo" | "copy" | "cut" | undefined;
    if (shortcut && !event.altKey) {
      if (key === "a") command = "selectAll";
      if (key === "z") command = event.shiftKey ? "redo" : "undo";
      if (key === "y") command = "redo";
    }
    // Chromium runs on Linux; Cmd shortcuts from a Mac need native edit commands.
    if (command) flags &= ~6;
    else if (shortcut && !event.altKey && !event.shiftKey && (key === "c" || key === "x")) {
      // The page still sees the shortcut, because a plain C or X may mean something to it.
      command = key === "c" ? "copy" : "cut";
      flags = (flags & ~4) | 2;
    }
    else if (event.metaKey) flags = (flags & ~4) | 2;
    this.#host.act({
      type: "key",
      event: kind,
      key: event.key,
      code: event.code || event.key, // A keyboard on a screen has no places of keys.
      key_code: event.keyCode,
      modifiers: flags,
      ...(text && kind === "keyDown" ? { text } : {}),
      ...(command && kind === "keyDown" ? { commands: [command] } : {}),
    });
  }
}
