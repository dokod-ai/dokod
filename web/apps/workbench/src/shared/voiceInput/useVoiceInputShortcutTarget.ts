import { useEffect, useRef } from "react";
import type { useShortcuts } from "../useShortcuts";
import {
  registerVoiceInputShortcutTarget,
  setVoiceInputShortcutBindings,
  type VoiceInputShortcutTarget,
} from "./voiceInputShortcuts";

/**
 * Makes this composer a target of the voice input shortcuts while `enabled`, with the keys the
 * user set. The handlers may change on every render; the latest ones are called.
 */
export function useVoiceInputShortcutTarget(
  enabled: boolean,
  target: VoiceInputShortcutTarget,
  shortcuts: ReturnType<typeof useShortcuts>,
): void {
  const latest = useRef(target);
  latest.current = target;
  useEffect(() => {
    if (!enabled) return;
    return registerVoiceInputShortcutTarget({
      element: () => latest.current.element(),
      available: () => latest.current.available(),
      toggle: (origin) => latest.current.toggle(origin),
      holdStart: (origin) => latest.current.holdStart(origin),
      holdEnd: () => latest.current.holdEnd(),
    });
  }, [enabled]);
  useEffect(() => {
    if (!enabled) return;
    setVoiceInputShortcutBindings({
      toggle: shortcuts.key("voiceInput"),
      hold: shortcuts.key("voiceInputHold") !== "",
      resolve: (event) => shortcuts.action(event),
    });
  }, [enabled, shortcuts]);
}
