import { useCallback, useState, useSyncExternalStore } from "react";
import { scopedUxStorageKey, useUxGuidanceAccount } from "./uxDiscoveryGuidance";

const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

// The composer and computer list acknowledge the same removal, scoped to the signed-in account.
export function useRemovalSeen() {
  const key = scopedUxStorageKey("dokod.computer.removalSeen", useUxGuidanceAccount());
  const [local, setLocal] = useState({ key: "", at: "" });
  const seen = useSyncExternalStore(subscribe, () => {
    try {
      return (key && window.localStorage.getItem(key)) || "";
    } catch {
      return "";
    }
  });
  const dismissThrough = useCallback((at: string) => {
    setLocal({ key, at });
    try {
      if (key) window.localStorage.setItem(key, at);
    } catch {
      // Storage may be disabled.
    }
    listeners.forEach(listener => listener());
  }, [key]);
  return { seen: local.key === key && local.at > seen ? local.at : seen, dismissThrough };
}
