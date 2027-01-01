import { useEffect, useState } from "react";

/**
 * Delays showing a loading indicator by `delayMs` so fast loads and browser
 * cache hits never flash a transient spinner or loading card.
 * Turns off synchronously the moment `active` becomes false.
 */
export function useDelayedLoading(active: boolean, delayMs = 150): boolean {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (!active) {
      setVisible(false);
      return;
    }
    if (delayMs <= 0) {
      setVisible(true);
      return;
    }
    const timer = window.setTimeout(() => {
      setVisible(true);
    }, delayMs);
    return () => {
      window.clearTimeout(timer);
    };
  }, [active, delayMs]);

  return active && visible;
}
