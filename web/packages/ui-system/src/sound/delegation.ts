import { isImeKeyboardEvent, type ImeKeyboardEventLike } from "#lib/ime";

export type UiSoundEffect =
  | "tick"
  | "lever"
  | "ratchet"
  | "detent"
  | "press"
  | "confirm"
  | "alert"
  | "off";

export type UiSoundPriority = "explicit" | "fallback";

export type UiSoundAttributeValue = UiSoundEffect | "none" | "false";

export const UI_SOUND_EFFECTS: readonly UiSoundEffect[] = [
  "tick",
  "lever",
  "ratchet",
  "detent",
  "press",
  "confirm",
  "alert",
  "off",
];

const UI_SOUND_EFFECT_SET = new Set<string>(UI_SOUND_EFFECTS);

export function isUiSoundEffect(value: string): value is UiSoundEffect {
  return UI_SOUND_EFFECT_SET.has(value);
}

/**
 * Parses a `data-sound` attribute value:
 * - valid `UiSoundEffect` -> that effect
 * - `"none"` or `"false"` -> `false` (explicitly muted)
 * - empty / missing / unrecognized -> `null`
 */
export function parseUiSoundAttribute(
  value: string | null | undefined,
): UiSoundEffect | false | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim().toLowerCase();
  if (!normalized) return null;
  if (normalized === "none" || normalized === "false") return false;
  return isUiSoundEffect(normalized) ? normalized : null;
}

export interface DelegatedElementLike {
  readonly tagName: string;
  readonly disabled?: boolean;
  readonly parentElement: DelegatedElementLike | null;
  getAttribute(name: string): string | null;
  hasAttribute(name: string): boolean;
  closest(selector: string): DelegatedElementLike | null;
  querySelector?(selector: string): unknown;
}

export type DelegatedUiSoundKind = "click" | "keydown";

export interface DelegatedUiSoundResolution {
  readonly element: DelegatedElementLike;
  readonly effect: UiSoundEffect;
  readonly explicitAttribute: boolean;
}

const INTERACTIVE_ELEMENT_SELECTOR = [
  "button",
  '[role="button"]',
  "a[href]",
  "label",
  "input",
  "textarea",
  "select",
  '[contenteditable="true"]',
  '[contenteditable=""]',
  '[contenteditable="plaintext-only"]',
].join(", ");

const DISABLED_ANCESTOR_SELECTOR =
  '[inert], fieldset[disabled], [aria-disabled="true"]';

const COPY_STATE_ICON_SELECTOR = '[data-slot="copy-state-icon"]';

function toElementLike(target: unknown): DelegatedElementLike | null {
  if (!target || typeof target !== "object") return null;
  const candidate = target as Partial<DelegatedElementLike> & {
    parentElement?: DelegatedElementLike | null;
  };
  if (
    typeof candidate.tagName === "string" &&
    typeof candidate.closest === "function" &&
    typeof candidate.getAttribute === "function" &&
    typeof candidate.hasAttribute === "function"
  ) {
    return candidate as DelegatedElementLike;
  }
  if (candidate.parentElement) {
    return toElementLike(candidate.parentElement);
  }
  return null;
}

function isElementDisabled(element: DelegatedElementLike): boolean {
  if (element.disabled === true) return true;
  if (element.hasAttribute("disabled")) return true;
  if (element.getAttribute("aria-disabled")?.trim().toLowerCase() === "true") {
    return true;
  }
  const dataDisabled = element.getAttribute("data-disabled");
  if (dataDisabled !== null && dataDisabled.trim().toLowerCase() !== "false") {
    return true;
  }
  return element.closest(DISABLED_ANCESTOR_SELECTOR) !== null;
}

function isExternalAnchor(element: DelegatedElementLike): boolean {
  if (element.tagName.toUpperCase() !== "A") return false;
  const target = element.getAttribute("target")?.trim().toLowerCase();
  if (target === "_blank") return true;
  const rel = element.getAttribute("rel")?.trim().toLowerCase();
  if (rel && rel.split(/\s+/).includes("external")) return true;
  const href = element.getAttribute("href")?.trim();
  if (href && /^(?:https?:)?\/\//i.test(href)) return true;
  return false;
}

function resolveSoundOverride(
  start: DelegatedElementLike,
  boundary: DelegatedElementLike,
): UiSoundEffect | false | null {
  // Phase 1: check from the event target up to and including the interactive control.
  let current: DelegatedElementLike | null = start;
  while (current) {
    const parsed = parseUiSoundAttribute(current.getAttribute("data-sound"));
    if (parsed !== null) {
      return parsed;
    }
    if (current === boundary) {
      break;
    }
    current = current.parentElement;
  }

  // Phase 2: respect region-level muting (`data-sound="none"` / `"false"`) on ancestors
  // without leaking a parent button/container's non-muted cue onto nested buttons.
  let ancestor = boundary.parentElement;
  while (ancestor) {
    const parsed = parseUiSoundAttribute(ancestor.getAttribute("data-sound"));
    if (parsed === false) {
      return false;
    }
    ancestor = ancestor.parentElement;
  }

  return null;
}

/**
 * Resolves whether a delegated DOM interaction on `target` should emit a fallback
 * UI sound effect.
 *
 * Rules:
 * - Covers non-disabled native `<button>` and `[role="button"]` elements.
 * - Ignores plain text, non-interactive elements, form inputs, and plain/external `<a>` links.
 * - Respects `disabled`, `aria-disabled="true"`, `data-disabled`, `inert`, and `fieldset[disabled]`.
 * - Supports `data-sound="tick|press|lever|ratchet|detent|confirm|alert|off|none|false"`.
 * - For `keydown` (`Enter`/`Space`), defers native `<button>` to its browser-synthesized `click`
 *   event to prevent double-firing before component `onClick` handlers run.
 */
export function resolveDelegatedUiSound(
  target: unknown,
  options?: { kind?: DelegatedUiSoundKind },
): DelegatedUiSoundResolution | null {
  const start = toElementLike(target);
  if (!start) return null;

  const matched = start.closest(INTERACTIVE_ELEMENT_SELECTOR);
  if (!matched) return null;

  const tagName = matched.tagName.toUpperCase();
  const isNativeButton = tagName === "BUTTON";
  const isRoleButton = matched.getAttribute("role")?.trim().toLowerCase() === "button";

  if (!isNativeButton && !isRoleButton) {
    return null;
  }

  const kind = options?.kind ?? "click";
  if (kind === "keydown" && isNativeButton) {
    return null;
  }

  if (isElementDisabled(matched)) {
    return null;
  }

  const override = resolveSoundOverride(start, matched);
  if (override === false) {
    return null;
  }

  if (override === null && isExternalAnchor(matched)) {
    return null;
  }

  // Copy buttons that render `<CopyStateIcon>` play a single `"confirm"` on
  // clipboard success; never emit a fallback click `"tick"` ahead of it.
  if (
    override === null &&
    typeof matched.querySelector === "function" &&
    matched.querySelector(COPY_STATE_ICON_SELECTOR) !== null
  ) {
    return null;
  }

  return {
    element: matched,
    effect: override ?? "tick",
    explicitAttribute: override !== null,
  };
}

export interface DelegationEventTargetLike {
  addEventListener(
    type: string,
    listener: (event: Event) => void,
    options?: boolean | AddEventListenerOptions,
  ): void;
  removeEventListener(
    type: string,
    listener: (event: Event) => void,
    options?: boolean | EventListenerOptions,
  ): void;
}

export interface CreateUiSoundDelegationOptions {
  isEnabled: () => boolean;
  play: (
    effect: UiSoundEffect,
    options: { priority: UiSoundPriority; event: Event },
  ) => boolean | void;
  isImeEvent?: (event: ImeKeyboardEventLike) => boolean;
}

export function attachUiSoundDelegationWithDeps(
  root: DelegationEventTargetLike,
  deps: CreateUiSoundDelegationOptions,
): () => void {
  const isIme = deps.isImeEvent ?? isImeKeyboardEvent;

  const handleClick = (event: Event): void => {
    if (!deps.isEnabled()) return;
    const mouseLike = event as Event & { button?: number };
    if (typeof mouseLike.button === "number" && mouseLike.button !== 0) return;

    const resolved = resolveDelegatedUiSound(event.target, { kind: "click" });
    if (!resolved) return;

    deps.play(resolved.effect, { priority: "fallback", event });
  };

  const handleKeyDown = (event: Event): void => {
    if (!deps.isEnabled()) return;
    const keyEvent = event as KeyboardEvent & ImeKeyboardEventLike;
    if (
      keyEvent.repeat ||
      keyEvent.metaKey ||
      keyEvent.ctrlKey ||
      keyEvent.altKey
    ) {
      return;
    }
    if (keyEvent.key !== "Enter" && keyEvent.key !== " ") {
      return;
    }
    if (isIme(keyEvent)) {
      return;
    }

    const resolved = resolveDelegatedUiSound(event.target, { kind: "keydown" });
    if (!resolved) return;

    deps.play(resolved.effect, { priority: "fallback", event });
  };

  root.addEventListener("click", handleClick, false);
  root.addEventListener("keydown", handleKeyDown, false);

  return () => {
    root.removeEventListener("click", handleClick, false);
    root.removeEventListener("keydown", handleKeyDown, false);
  };
}
