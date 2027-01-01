import { useMemo } from "react";
import type { InlineHtmlShortcut } from "@dokod/html-preview";
import { isMacPlatform } from "../../platformShortcut";
import { shortcutParts } from "../../shortcuts";
import { useShortcuts } from "../../useShortcuts";

export type ForwardedShortcut = {
  binding: InlineHtmlShortcut;
  code?: string;
};

export function useForwardedShortcuts(): readonly ForwardedShortcut[] {
  const { key, openSearchOptionKey } = useShortcuts();
  const chord = key("openSearch");
  return useMemo(() => {
    if (!chord) return [];
    const mac = isMacPlatform();
    const shortcut = shortcutParts(chord, mac);
    // The frame bridge can't distinguish text fields. Never forward typing.
    if (!shortcut.ctrlKey && !shortcut.metaKey && !shortcut.altKey && !/^F\d+$/.test(shortcut.key)) return [];
    // The bridge filters by character before reporting the physical code.
    // Accept the recorded Option character (e.g. ®) only from that same key.
    if (mac && shortcut.altKey && /^[A-Z]$/.test(shortcut.key)) {
      const code = `Key${shortcut.key}`;
      const bindings = [{ binding: shortcut, code }];
      if (openSearchOptionKey) bindings.push({ binding: { ...shortcut, key: openSearchOptionKey }, code });
      return bindings;
    }
    return [{ binding: shortcut }];
  }, [chord, openSearchOptionKey]);
}
