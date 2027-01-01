export const OPEN_CREATE_PROJECT_EVENT = "dokod:open-create-assistant-project";
let pendingCreateProjectRequest: { stagedPrompt: string } | null = null;

/** Opens the New Project name-entry popover on the Router conversation bar; never creates an unnamed tab. */
export function requestOpenCreateAssistantProject(stagedPrompt = ""): void {
  pendingCreateProjectRequest = { stagedPrompt };
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(OPEN_CREATE_PROJECT_EVENT));
  }
}

export function consumeCreateAssistantProjectRequest(): { stagedPrompt: string } | null {
  const request = pendingCreateProjectRequest;
  pendingCreateProjectRequest = null;
  return request;
}
