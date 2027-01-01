/** How long Option must be held on its own before voice input starts. */
export const VOICE_INPUT_HOLD_MS = 300;

/**
 * Where a shortcut was pressed: in the workbench page itself, or in the desktop shell's browser
 * panel, whose keys the page never sees and the shell passes on.
 */
export type VoiceInputShortcutOrigin = "page" | "browser";

/** A composer that voice input shortcuts can talk into. */
export interface VoiceInputShortcutTarget {
  /** The composer's own element: focus inside it makes it the target. */
  element(): HTMLElement | null;
  /** False while the composer cannot take voice input, e.g. while it is disabled. */
  available(): boolean;
  /** Starts voice input, or ends it when it is already running, like the microphone button. */
  toggle(origin: VoiceInputShortcutOrigin): void;
  /** Option has been held long enough: start listening. */
  holdStart(origin: VoiceInputShortcutOrigin): void;
  /** Option is up again: stop listening and keep what was heard. */
  holdEnd(): void;
}

export interface VoiceInputShortcutBindings {
  /** The chord that toggles voice input, such as `Mod+D`; empty once the user removed it. */
  readonly toggle: string;
  /** Whether holding Option talks; false once the user removed it. */
  readonly hold: boolean;
  /** Names the shortcut a page key event triggers, honouring the user's overrides. */
  readonly resolve: (event: KeyboardEvent) => string | undefined;
}

/** What the desktop shell passes on from its browser panel. */
export type VoiceInputShellShortcut =
  | { readonly type: "toggle" }
  | { readonly type: "hold-press" }
  | { readonly type: "hold-interrupt" }
  | { readonly type: "hold-release" }
  | { readonly type: "blur" };

interface VoiceInputShortcutBridge {
  /** Tells the shell which keys to pass on from the browser panel; null passes on none. */
  setShortcuts(bindings: { toggle: string; hold: boolean } | null): void;
  onShortcut(listener: (message: VoiceInputShellShortcut) => void): () => void;
  /** Moves keyboard focus from the browser panel back to the workbench. */
  focusWorkbench(): void;
}

interface DesktopShellWindow {
  readonly dokodDesktop?: { readonly voiceInput?: Partial<VoiceInputShortcutBridge> };
}

/**
 * The shortcuts reach past the page only in a shell that knows them. An older shell has no
 * such calls: the shortcuts then work in the page and the browser panel keeps its keys.
 */
function shortcutBridge(): VoiceInputShortcutBridge | null {
  const bridge = (globalThis.window as DesktopShellWindow | undefined)?.dokodDesktop?.voiceInput;
  if (
    typeof bridge?.setShortcuts !== "function" ||
    typeof bridge.onShortcut !== "function" ||
    typeof bridge.focusWorkbench !== "function"
  ) {
    return null;
  }
  return {
    setShortcuts: bridge.setShortcuts.bind(bridge),
    onShortcut: bridge.onShortcut.bind(bridge),
    focusWorkbench: bridge.focusWorkbench.bind(bridge),
  };
}

/**
 * Tells Option held on its own from Option used as a modifier. Option still alone after the
 * delay starts a hold, and letting go ends it. Any other key or a click before then means the
 * user is typing a character or a chord such as Option+Left, so this press never starts one.
 */
export class VoiceInputHold {
  private state: "idle" | "pending" | "holding" | "spoiled" = "idle";
  private timer: ReturnType<typeof setTimeout> | null = null;
  private readonly handlers: { start(): void; end(): void };
  private readonly delayMs: number;

  constructor(handlers: { start(): void; end(): void }, delayMs = VOICE_INPUT_HOLD_MS) {
    this.handlers = handlers;
    this.delayMs = delayMs;
  }

  get holding(): boolean {
    return this.state === "holding";
  }

  /** Option went down with no other modifier held. */
  press(): void {
    if (this.state !== "idle") return;
    this.state = "pending";
    this.timer = setTimeout(() => {
      this.timer = null;
      if (this.state !== "pending") return;
      this.state = "holding";
      this.handlers.start();
    }, this.delayMs);
  }

  /** Another key or a click while Option is down: this time Option is a modifier. */
  interrupt(): void {
    if (this.state !== "pending") return;
    this.clearTimer();
    this.state = "spoiled";
  }

  /** Option came up, or can no longer be followed because focus left the window. */
  release(): void {
    const holding = this.state === "holding";
    this.clearTimer();
    this.state = "idle";
    if (holding) this.handlers.end();
  }

  private clearTimer(): void {
    if (this.timer === null) return;
    clearTimeout(this.timer);
    this.timer = null;
  }
}

interface Entry {
  readonly target: VoiceInputShortcutTarget;
  /** Bumped each time focus enters the composer, so the most recent one wins. */
  focusedAt: number;
}

const entries: Entry[] = [];
let focusCounter = 0;
let bindings: VoiceInputShortcutBindings | null = null;
let sentToShell = JSON.stringify(null);
let holdOrigin: VoiceInputShortcutOrigin = "page";
let holdEntry: Entry | null = null;
let detach: (() => void) | null = null;

const hold = new VoiceInputHold({
  start() {
    holdEntry = pickTarget();
    holdEntry?.target.holdStart(holdOrigin);
  },
  end() {
    const entry = holdEntry;
    holdEntry = null;
    if (!entry) return;
    // Keys stayed with the browser panel while the user held Option there, so its release
    // reached the shell; afterwards the composer that took the words gets the keyboard.
    if (holdOrigin === "browser") shortcutBridge()?.focusWorkbench();
    entry.target.holdEnd();
  },
});

/** Not hidden, not behind a modal dialog (which hides the rest of the page from assistive tech). */
function reachable(element: HTMLElement | null): element is HTMLElement {
  if (!element?.isConnected || element.closest('[aria-hidden="true"], [inert]')) return false;
  return typeof element.checkVisibility === "function"
    ? element.checkVisibility()
    : element.getClientRects().length > 0;
}

/** The focused composer, otherwise the one the user was last in that can still be seen. */
function pickTarget(): Entry | null {
  const usable = entries.filter((entry) => entry.target.available() && reachable(entry.target.element()));
  const active = document.activeElement;
  const focused = active ? usable.find((entry) => entry.target.element()?.contains(active)) : undefined;
  if (focused) return focused;
  let best: Entry | null = null;
  for (const entry of usable) {
    if (!best || entry.focusedAt >= best.focusedAt) best = entry;
  }
  return best;
}

/** Whether the user is typing in a different voice input field than this one. */
export function otherVoiceInputFocused(own: HTMLElement | null): boolean {
  const active = document.activeElement;
  if (!active || own?.contains(active)) return false;
  return entries.some((entry) => entry.target.element()?.contains(active));
}

function isOption(event: KeyboardEvent): boolean {
  return event.key === "Alt";
}

function onKeyDownCapture(event: KeyboardEvent): void {
  if (isOption(event)) {
    if (event.repeat) return;
    if (!bindings?.hold || event.isComposing || event.metaKey || event.ctrlKey || event.shiftKey) return;
    holdOrigin = "page";
    hold.press();
    return;
  }
  hold.interrupt();
  // A key typed without Option means its release was missed, e.g. while focus moved.
  if (hold.holding && !event.altKey) hold.release();
}

function onKeyUpCapture(event: KeyboardEvent): void {
  if (isOption(event)) hold.release();
}

function onPointerDownCapture(event: PointerEvent): void {
  hold.interrupt();
  if (hold.holding && !event.altKey) hold.release();
}

function onPointerMove(event: PointerEvent): void {
  if (hold.holding && !event.altKey) hold.release();
}

function onKeyDown(event: KeyboardEvent): void {
  if (event.repeat || !bindings?.toggle || bindings.resolve(event) !== "voiceInput") return;
  const entry = pickTarget();
  if (!entry) return;
  event.preventDefault();
  entry.target.toggle("page");
}

function onBlur(): void {
  hold.release();
}

function onVisibilityChange(): void {
  if (document.visibilityState === "hidden") hold.release();
}

function onFocusIn(event: FocusEvent): void {
  const node = event.target;
  if (!(node instanceof Node)) return;
  for (const entry of entries) {
    if (entry.target.element()?.contains(node)) entry.focusedAt = ++focusCounter;
  }
}

function onShellShortcut(message: VoiceInputShellShortcut): void {
  switch (message?.type) {
    case "toggle": {
      const entry = pickTarget();
      if (!entry) return;
      // The composer takes the keyboard from the panel, so the next press stops it from here.
      shortcutBridge()?.focusWorkbench();
      entry.target.toggle("browser");
      return;
    }
    case "hold-press":
      if (!bindings?.hold) return;
      holdOrigin = "browser";
      hold.press();
      return;
    case "hold-interrupt":
      hold.interrupt();
      return;
    case "hold-release":
    case "blur":
      hold.release();
      return;
  }
}

function attach(): () => void {
  window.addEventListener("keydown", onKeyDownCapture, true);
  window.addEventListener("keyup", onKeyUpCapture, true);
  window.addEventListener("pointerdown", onPointerDownCapture, true);
  window.addEventListener("pointermove", onPointerMove, { passive: true });
  window.addEventListener("keydown", onKeyDown);
  window.addEventListener("blur", onBlur);
  document.addEventListener("visibilitychange", onVisibilityChange);
  document.addEventListener("focusin", onFocusIn);
  const stopShell = shortcutBridge()?.onShortcut(onShellShortcut);
  return () => {
    window.removeEventListener("keydown", onKeyDownCapture, true);
    window.removeEventListener("keyup", onKeyUpCapture, true);
    window.removeEventListener("pointerdown", onPointerDownCapture, true);
    window.removeEventListener("pointermove", onPointerMove);
    window.removeEventListener("keydown", onKeyDown);
    window.removeEventListener("blur", onBlur);
    document.removeEventListener("visibilitychange", onVisibilityChange);
    document.removeEventListener("focusin", onFocusIn);
    stopShell?.();
  };
}

/** The shell passes keys on only while a composer can take them. */
function syncShell(): void {
  const wanted = entries.length && bindings ? { toggle: bindings.toggle, hold: bindings.hold } : null;
  const key = JSON.stringify(wanted);
  if (key === sentToShell) return;
  sentToShell = key;
  shortcutBridge()?.setShortcuts(wanted);
}

/** Lets the shortcuts talk into this composer until the returned function is called. */
export function registerVoiceInputShortcutTarget(target: VoiceInputShortcutTarget): () => void {
  const entry: Entry = { target, focusedAt: 0 };
  const active = document.activeElement;
  if (active && target.element()?.contains(active)) entry.focusedAt = ++focusCounter;
  entries.push(entry);
  detach ??= attach();
  syncShell();
  return () => {
    const index = entries.indexOf(entry);
    if (index < 0) return;
    entries.splice(index, 1);
    if (holdEntry === entry) holdEntry = null;
    if (!entries.length) {
      hold.release();
      detach?.();
      detach = null;
    }
    syncShell();
  };
}

/** The user's current keys; every composer reads the same settings, so the last call wins. */
export function setVoiceInputShortcutBindings(next: VoiceInputShortcutBindings): void {
  bindings = next;
  if (!next.hold) hold.release();
  syncShell();
}
