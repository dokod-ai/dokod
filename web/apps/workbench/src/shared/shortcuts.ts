import { isMacPlatform } from "./platformShortcut.ts";

/**
 * Holding Option (either side) on its own for a moment talks into the composer. It is not a
 * chord: it cannot be recorded or moved to another key, only removed and restored.
 */
export const VOICE_INPUT_HOLD_KEY = "Hold+Alt";

// Only functional shortcuts belong here. Text entry, dialog dismissal and
// native control navigation remain owned by their respective controls.
export const shortcutDefaults = {
  openSearch: "Mod+K",
  voiceInput: "Mod+D",
  voiceInputHold: VOICE_INPUT_HOLD_KEY,
  findInConversation: "Mod+F",
  archiveItem: "E",
  undoAction: "Mod+Z",
  saveAutomation: "Mod+S",
  renameFile: "F2",
  trashFile: "Delete",
  trashFileAlt: isMacPlatform() ? "Mod+Backspace" : "",
  zoomIn: "=",
  zoomInAlt: "Shift+=",
  zoomOut: "-",
  resetZoom: "0",
} as const;

export type ShortcutId = keyof typeof shortcutDefaults;
// Absent inherits the default. Null explicitly releases a displaced shortcut.
export type ShortcutOverrides = Partial<Record<ShortcutId, string | null>> & {
  // The inline HTML bridge filters by the character produced on this layout.
  openSearchOptionKey?: string;
};
const ids = Object.keys(shortcutDefaults) as ShortcutId[];

export function shortcutKey(overrides: ShortcutOverrides, id: ShortcutId): string {
  return overrides[id] === undefined ? shortcutDefaults[id] : overrides[id] ?? "";
}

export function shortcutOwner(overrides: ShortcutOverrides, key: string) {
  return key ? ids.find(id => shortcutKey(overrides, id) === key) : undefined;
}

function searchOptionKey(chord: string | null | undefined, key: unknown): string | undefined {
  if (!chord || !/(?:^|\+)Alt\+(?:Shift\+)?[A-Z]$/.test(chord)) return;
  if (typeof key === "string" && key.length === 1 && key.toUpperCase() !== chord.at(-1)) return key;
}

export function parseShortcuts(value: unknown): ShortcutOverrides {
  const result: ShortcutOverrides = {};
  if (!value || typeof value !== "object") return result;
  for (const id of ids) {
    if (!shortcutDefaults[id]) continue;
    const key = (value as Record<string, unknown>)[id];
    if (key === null || (typeof key === "string" && key !== shortcutDefaults[id] && canAssignShortcut(id, key))) {
      result[id] = key;
    }
  }
  // Reject only the ambiguous entries if saved overrides disagree.
  const owners = new Map<string, ShortcutId>();
  for (const id of ids) {
    const key = result[id];
    if (!key) continue;
    const owner = owners.get(key);
    if (owner) {
      delete result[owner];
      delete result[id];
    } else {
      owners.set(key, id);
    }
  }
  // Apply defaults last so a new default cannot displace an explicit choice.
  for (const id of ids) {
    if (result[id] !== undefined) continue;
    const owner = owners.get(shortcutDefaults[id]);
    if (owner && result[owner]) result[id] = null;
  }
  const optionKey = searchOptionKey(result.openSearch, (value as ShortcutOverrides).openSearchOptionKey);
  if (optionKey) result.openSearchOptionKey = optionKey;
  return result;
}

export function assignShortcut(
  current: ShortcutOverrides, id: ShortcutId, key: string, typedKey?: string,
): ShortcutOverrides {
  const next = { ...current };
  const owner = shortcutOwner(current, key);
  if (owner && owner !== id) next[owner] = null;
  if (key === shortcutDefaults[id]) delete next[id];
  else next[id] = key;
  if (id === "openSearch" || owner === "openSearch") {
    const optionKey = searchOptionKey(next.openSearch, typedKey);
    if (optionKey) next.openSearchOptionKey = optionKey;
    else delete next.openSearchOptionKey;
  }
  return next;
}

/** Leaves the action without a shortcut; restoring the default brings it back. */
export function unassignShortcut(current: ShortcutOverrides, id: ShortcutId): ShortcutOverrides {
  const next = { ...current };
  if (shortcutDefaults[id]) next[id] = null;
  else delete next[id];
  if (id === "openSearch") delete next.openSearchOptionKey;
  return next;
}

const baseKeys = "1234567890-=[]\\;',./`";
const shiftedKeys = '!@#$%^&*()_+{}|:"<>?~';
const punctuationCodes = ["Minus", "Equal", "BracketLeft", "BracketRight", "Backslash",
  "Semicolon", "Quote", "Comma", "Period", "Slash", "Backquote"];

function validKey(key: string): boolean {
  if (key === "Delete" || key === "Mod+Backspace") return true;
  return /^(Mod\+)?(Control\+)?(Alt\+)?(Shift\+)?([A-Z0-9,./;='[\]\\`-]|F(?:[1-9]|1[0-2]))$/.test(key);
}

function isTextEditingCommand(chord: string) {
  return /^Mod\+(Shift\+)?[ACVXYZ]$/.test(chord);
}

export function canAssignShortcut(id: ShortcutId, chord: string): boolean {
  if (id === "voiceInputHold" || chord === VOICE_INPUT_HOLD_KEY) {
    return id === "voiceInputHold" && chord === VOICE_INPUT_HOLD_KEY;
  }
  if (!validKey(chord)) return false;
  if (chord === "Delete" || chord === "Mod+Backspace") return id === "trashFile" || id === "trashFileAlt";
  // Voice input is used while typing in the composer, so it needs a command modifier that
  // typing never produces, and must not take over a text editing command.
  if (id === "voiceInput") return /^(Mod|Control)\+/.test(chord) && !isTextEditingCommand(chord);
  return true;
}

export type ShortcutRefusal =
  | "reserved" | "textEditing" | "formatting" | "needsModifier" | "trashOnly" | "invalid";

// The browser or the system acts on these itself, mostly before the page sees them.
const reservedChords = /^Mod\+(Shift\+)?[NTW]$/;
const reservedMacChords = /^Mod\+([HMQ]|Alt\+H|Shift\+[[\]])$/;
const reservedOtherChords = /^(Alt|Mod)\+F4$/;
// The rich text editor takes these before a shortcut that works while typing can see them.
const editorFormatting = /^Mod\+((Shift\+)?[BEI]|Shift\+X|Alt\+0)$/;
const editorMacTextEditing = /^(Control\+[ADEH]|Alt\+D)$/;

/**
 * Why a key the user just pressed cannot be recorded, or undefined when it can. Only recording
 * asks: a key saved earlier stays as it is, and `canAssignShortcut` decides what loads.
 */
export function shortcutRefusal(id: ShortcutId, chord: string, mac: boolean): ShortcutRefusal | undefined {
  if ((chord === "Delete" || chord === "Mod+Backspace") && !canAssignShortcut(id, chord)) return "trashOnly";
  if (reservedChords.test(chord) || (mac ? reservedMacChords : reservedOtherChords).test(chord)) return "reserved";
  if (/^Mod\+[ACVX]$/.test(chord)) return "textEditing";
  if (validKey(chord) && (id === "voiceInput" || id === "saveAutomation" || id === "openSearch" || id === "findInConversation")) {
    if (isTextEditingCommand(chord) || (mac && editorMacTextEditing.test(chord))) return "textEditing";
    if (editorFormatting.test(chord)) return "formatting";
    const worksWhileTyping = id === "voiceInput"
      ? /^(Mod|Control)\+/
      : /^(Mod|Control|Alt)\+|^(Shift\+)?F\d+$/;
    if (!worksWhileTyping.test(chord)) return "needsModifier";
  }
  return canAssignShortcut(id, chord) ? undefined : "invalid";
}

type KeyEvent = Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey" | "getModifierState">;

export function recordShortcut(event: KeyEvent, mac: boolean): string {
  if ((!mac && event.metaKey) || event.getModifierState?.("AltGraph") || event.key === "Dead") return "";
  let key = event.key.toUpperCase();
  // Option can produce a different character, e.g. ® for Option+R.
  const nonLatinLetter = event.code?.startsWith("Key") && key.charCodeAt(0) > 127 && /^\p{L}$/u.test(key);
  if (event.code && ((event.altKey && mac) || nonLatinLetter)) {
    const index = punctuationCodes.indexOf(event.code);
    if (/^(Key[A-Z]|Digit\d)$/.test(event.code)) key = event.code.at(-1)!;
    else if (index >= 0) key = baseKeys[10 + index];
  }
  if (["Delete", "Backspace"].includes(event.key)) key = event.key;
  const shifted = key.length === 1 ? shiftedKeys.indexOf(key) : -1;
  if (shifted >= 0) key = baseKeys[shifted];
  // Some layouts need Shift to type a base character (e.g. / on German
  // keyboards). Without a command modifier the character already encodes it.
  const numberOrSymbol = key.length === 1 && baseKeys.includes(key);
  const keepShift = !numberOrSymbol || event.metaKey || event.ctrlKey || event.altKey;
  const chord = [
    (mac ? event.metaKey : event.ctrlKey) && "Mod",
    mac && event.ctrlKey && "Control",
    event.altKey && "Alt",
    (shifted >= 0 || (event.shiftKey && keepShift)) && "Shift",
    key,
  ].filter(Boolean).join("+");
  return validKey(chord) ? chord : "";
}

export function shortcutParts(chord: string, mac: boolean) {
  const parts = chord.split("+");
  const key = parts.pop()!;
  const shiftKey = parts.includes("Shift");
  const index = baseKeys.indexOf(key);
  return {
    key: shiftKey && index >= 0 ? shiftedKeys[index] : key,
    metaKey: mac && parts.includes("Mod"),
    ctrlKey: parts.includes("Control") || (!mac && parts.includes("Mod")),
    altKey: parts.includes("Alt"),
    shiftKey,
  };
}

// The Mac key labelled "delete" sends Backspace; Delete is the forward delete key.
const macKeySymbols: Readonly<Record<string, string>> = { Backspace: "⌫", Delete: "⌦" };

/** The chord's keys in display order, one entry per key. */
export function shortcutKeys(chord: string, mac: boolean): string[] {
  if (!chord) return [];
  // The caller says that the key is held; this is only the key's own symbol.
  if (chord === VOICE_INPUT_HOLD_KEY) return [mac ? "⌥" : "Alt"];
  const { key, ctrlKey, metaKey, altKey, shiftKey } = shortcutParts(chord, mac);
  return [
    ctrlKey && (mac ? "⌃" : "Ctrl"),
    altKey && (mac ? "⌥" : "Alt"),
    shiftKey && !shiftedKeys.includes(key) && (mac ? "⇧" : "Shift"),
    metaKey && (mac ? "⌘" : "Meta"),
    (mac && macKeySymbols[key]) || key,
  ].filter((part): part is string => Boolean(part));
}

export function formatShortcut(chord: string, mac: boolean): string {
  return shortcutKeys(chord, mac).join(mac ? "" : "+");
}

// Global search, saving an automation, and finding in a conversation also accept Alt and
// function keys while typing; voice input is started from the composer it types into.
function allowedWhileEditing(id: ShortcutId, chord: string, event: KeyEvent) {
  if (isTextEditingCommand(chord)) return false;
  if (id === "voiceInput") return event.metaKey || event.ctrlKey;
  if (id === "openSearch" || id === "saveAutomation" || id === "findInConversation") {
    return event.metaKey || event.ctrlKey || event.altKey || /^F\d+$/.test(event.key);
  }
  return false;
}

export function resolveShortcut(
  overrides: ShortcutOverrides,
  event: KeyEvent & Pick<KeyboardEvent, "target" | "defaultPrevented">,
  mac: boolean,
): ShortcutId | undefined {
  if (event.defaultPrevented) return;
  const chord = recordShortcut(event, mac);
  const id = shortcutOwner(overrides, chord);
  if (!id) return;
  const target = event.target as HTMLElement | null;
  if (target?.closest?.(".xterm, [data-shortcut-recording]")) return;
  if (target?.isContentEditable || target?.closest?.(
    'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"]',
  )) {
    if (!allowedWhileEditing(id, chord, event)) return;
  }
  return id;
}
