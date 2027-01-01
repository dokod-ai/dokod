import { useSnapshot } from "valtio";
import { createContext, createElement, type ReactNode, useContext, useMemo, useRef, type KeyboardEvent as ReactKeyEvent } from "react";
import { isImeKeyboardEvent } from "@dokod/ui-system/utils";
import { isMacPlatform } from "./platformShortcut";
import { formatShortcut, resolveShortcut, shortcutKey, type ShortcutId, type ShortcutOverrides } from "./shortcuts";

const ShortcutContext = createContext<ShortcutOverrides>({});

function shallowEqualShortcuts(a: ShortcutOverrides, b: ShortcutOverrides): boolean {
  const aKeys = Object.keys(a) as (keyof ShortcutOverrides)[];
  const bKeys = Object.keys(b) as (keyof ShortcutOverrides)[];
  if (aKeys.length !== bKeys.length) return false;
  for (const key of aKeys) {
    if (a[key] !== b[key]) return false;
  }
  return true;
}

export function useShortcuts() {
  const overrides = useContext(ShortcutContext);
  return useMemo(() => {
    const mac = isMacPlatform();
    return {
      openSearchOptionKey: overrides.openSearchOptionKey,
      key: (id: ShortcutId) => shortcutKey(overrides, id),
      label: (id: ShortcutId) => formatShortcut(shortcutKey(overrides, id), mac),
      action(event: KeyboardEvent | ReactKeyEvent) {
        if (isImeKeyboardEvent(event)) return;
        return resolveShortcut(overrides, event, mac);
      },
    };
  }, [overrides]);
}

export function ShortcutProvider({ store, children }: {
  store: { readonly preferences: { readonly shortcuts: ShortcutOverrides } };
  children?: ReactNode;
}) {
  const { shortcuts } = useSnapshot(store).preferences;
  const stableRef = useRef<ShortcutOverrides | null>(null);
  // Subscribe to all entries, including bindings used only by event handlers,
  // while preserving context reference identity across unrelated preference updates.
  const next: ShortcutOverrides = { ...shortcuts };
  if (!stableRef.current || !shallowEqualShortcuts(stableRef.current, next)) {
    stableRef.current = next;
  }
  return createElement(ShortcutContext.Provider, { value: stableRef.current }, children);
}
