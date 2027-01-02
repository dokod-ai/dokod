/** The developer switch for the experimental fixed workspace, kept on this device for every account. */
const STORAGE_KEY = "dokod.developer.fixedWorkspace";
const listeners = new Set<() => void>();

function readEnabled(): boolean {
  try {
    return window.localStorage.getItem(STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

let enabled = readEnabled();

export const isFixedWorkspaceEnabled = (): boolean => enabled;

export function setFixedWorkspaceEnabled(next: boolean): void {
  enabled = next;
  try {
    window.localStorage.setItem(STORAGE_KEY, next ? "1" : "0");
  } catch {
    // Ignore storage failures.
  }
  for (const listener of listeners) listener();
}

export function subscribeFixedWorkspaceEnabled(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
