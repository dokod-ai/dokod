const OPEN_WORKFLOW_PALETTE_EVENT = "dokod:open-workflow-palette";

let pending = false;

/**
 * Lets the command palette open the `$` Workflow palette. The request stays pending
 * until the visible Assistant composer takes it, so Home may still be loading.
 */
export function requestOpenWorkflowPalette(): void {
  pending = true;
  window.dispatchEvent(new Event(OPEN_WORKFLOW_PALETTE_EVENT));
}

/** Offers a pending request again once Home is visible and ready. */
export function retryOpenWorkflowPalette(): void {
  if (pending) window.dispatchEvent(new Event(OPEN_WORKFLOW_PALETTE_EVENT));
}

export function hasPendingOpenWorkflowPalette(): boolean {
  return pending;
}

export function clearPendingOpenWorkflowPalette(): void {
  pending = false;
}

export function subscribeOpenWorkflowPalette(listener: () => void): () => void {
  window.addEventListener(OPEN_WORKFLOW_PALETTE_EVENT, listener);
  return () => window.removeEventListener(OPEN_WORKFLOW_PALETTE_EVENT, listener);
}
