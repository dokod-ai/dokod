/**
 * Voice input talks into the workbench's composer, but its keys must also work while the user
 * is in the browser panel, whose key presses the page never sees. The page tells the shell
 * which keys it uses, and the shell passes those presses on from the panel.
 */
export interface VoiceInputShortcuts {
  /** The chord that toggles voice input, as the workbench records it (`Mod+D`); empty when removed. */
  readonly toggle: string;
  /** Whether holding Option talks. */
  readonly hold: boolean;
}

/** What the page is told; it decides the rest, such as how long Option counts as held. */
export type VoiceInputShortcutMessage =
  | { readonly type: "toggle" }
  | { readonly type: "hold-press" }
  | { readonly type: "hold-interrupt" }
  | { readonly type: "hold-release" }
  | { readonly type: "blur" };

/** The fields of Electron's `Input` this reads. */
export interface PanelKeyInput {
  readonly type: string;
  readonly key: string;
  readonly code: string;
  readonly isAutoRepeat: boolean;
  readonly meta: boolean;
  readonly control: boolean;
  readonly alt: boolean;
  readonly shift: boolean;
}

const CHORD = /^(Mod\+)?(Control\+)?(Alt\+)?(Shift\+)?([A-Z0-9,./;='[\]\\`-]|F(?:[1-9]|1[0-2]))$/;

/**
 * Accepts only what the workbench can send. A chord without a command modifier is dropped: the
 * shell must never take plain typing away from a site in the panel.
 */
export function parseVoiceInputShortcuts(input: unknown): VoiceInputShortcuts | null {
  if (!input || typeof input !== "object") return null;
  const { toggle, hold } = input as Record<string, unknown>;
  const chord = typeof toggle === "string" && CHORD.test(toggle) && /^(Mod|Control)\+/.test(toggle) ? toggle : "";
  const holds = hold === true;
  return chord || holds ? { toggle: chord, hold: holds } : null;
}

const baseKeys = "1234567890-=[]\\;',./`";
const shiftedKeys = '!@#$%^&*()_+{}|:"<>?~';
const punctuationCodes = ["Minus", "Equal", "BracketLeft", "BracketRight", "Backslash",
  "Semicolon", "Quote", "Comma", "Period", "Slash", "Backquote"];

/**
 * The chord a key press makes, built the way the workbench records one (`recordShortcut` in its
 * shortcuts module), so a chord recorded there matches the same press here.
 */
export function chordOf(input: PanelKeyInput, mac: boolean): string {
  if (!mac && input.meta) return "";
  let key = input.key.toUpperCase();
  // Option can produce a different character, e.g. ∂ for Option+D.
  const nonLatinLetter = input.code.startsWith("Key") && key.charCodeAt(0) > 127 && /^\p{L}$/u.test(key);
  if (input.code && ((input.alt && mac) || nonLatinLetter)) {
    const index = punctuationCodes.indexOf(input.code);
    if (/^(Key[A-Z]|Digit\d)$/.test(input.code)) key = input.code.at(-1)!;
    else if (index >= 0) key = baseKeys[10 + index];
  }
  const shifted = key.length === 1 ? shiftedKeys.indexOf(key) : -1;
  if (shifted >= 0) key = baseKeys[shifted];
  const numberOrSymbol = key.length === 1 && baseKeys.includes(key);
  const keepShift = !numberOrSymbol || input.meta || input.control || input.alt;
  return [
    (mac ? input.meta : input.control) && "Mod",
    mac && input.control && "Control",
    input.alt && "Alt",
    (shifted >= 0 || (input.shift && keepShift)) && "Shift",
    key,
  ].filter(Boolean).join("+");
}

export interface PanelKeyDecision {
  /** Sent to the workbench page. */
  readonly message: VoiceInputShortcutMessage | null;
  /** Kept from the site: only the toggle chord is, never Option or the keys around it. */
  readonly consume: boolean;
}

const NOTHING: PanelKeyDecision = { message: null, consume: false };

/**
 * Follows the browser panel's key presses. The toggle chord is the page's; Option and the keys
 * pressed with it stay with the site, and the page is told about them so it can tell a held
 * Option from a chord such as Option+Left.
 */
export function createPanelKeyFilter(mac = process.platform === "darwin") {
  let optionDown = false;
  return (input: PanelKeyInput, shortcuts: VoiceInputShortcuts | null): PanelKeyDecision => {
    if (!shortcuts) {
      optionDown = false;
      return NOTHING;
    }
    if (input.type === "keyUp") {
      if (input.key !== "Alt" || !optionDown) return NOTHING;
      optionDown = false;
      return { message: { type: "hold-release" }, consume: false };
    }
    if (input.type !== "keyDown") return NOTHING;
    if (input.key === "Alt") {
      if (input.isAutoRepeat || optionDown) return NOTHING;
      optionDown = true;
      if (!shortcuts.hold || input.meta || input.control || input.shift) return NOTHING;
      return { message: { type: "hold-press" }, consume: false };
    }
    if (shortcuts.toggle && chordOf(input, mac) === shortcuts.toggle) {
      // A held chord repeats; the site never gets it, and the page toggles once.
      return { message: input.isAutoRepeat ? null : { type: "toggle" }, consume: true };
    }
    return optionDown ? { message: { type: "hold-interrupt" }, consume: false } : NOTHING;
  };
}
