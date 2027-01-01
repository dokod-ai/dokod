import type { Locale } from "./locale.ts";
import { messages, type Messages } from "./messages.ts";

/** The language the workbench shows, and what the shell says in it. Read them when showing something; they change. */
export let locale: Locale = "en";
export let text: Messages = messages.en;

const listeners = new Set<() => void>();

export function setLocale(next: Locale): void {
  locale = next;
  text = messages[next];
  for (const listener of listeners) listener();
}

/** For what stays on screen while the user picks another language. Returns how to stop. */
export function onLocaleChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
