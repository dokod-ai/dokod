const OPEN_PROMPT_LIBRARY_EVENT = "dokod:open-prompt-library";

let pendingOpenPromptLibraryRequest = false;

/**
 * Lightweight zero-UI signal so Workbench shell / command palette can request
 * opening the Prompt Library modal on the Templates tab without statically
 * depending on the modal or Assistant surface chunks.
 */
export function requestOpenPromptTemplatesModal(): void {
  pendingOpenPromptLibraryRequest = true;
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(OPEN_PROMPT_LIBRARY_EVENT));
}

export function hasPendingOpenPromptTemplatesRequest(): boolean {
  return pendingOpenPromptLibraryRequest;
}

export function consumePendingOpenPromptTemplatesRequest(): boolean {
  if (!pendingOpenPromptLibraryRequest) return false;
  pendingOpenPromptLibraryRequest = false;
  return true;
}

export function clearPendingOpenPromptTemplatesRequest(): void {
  pendingOpenPromptLibraryRequest = false;
}

export function subscribeOpenPromptTemplatesRequest(
  listener: () => void,
): () => void {
  if (typeof window === "undefined") return () => {};
  const handler = () => {
    listener();
  };
  window.addEventListener(OPEN_PROMPT_LIBRARY_EVENT, handler);
  return () => window.removeEventListener(OPEN_PROMPT_LIBRARY_EVENT, handler);
}
