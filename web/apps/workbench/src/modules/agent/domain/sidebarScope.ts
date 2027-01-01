export function threadSidebarScopeKey(threadId: string, surface: string): string {
  return `${surface === "home" ? "assistant" : "thread"}:${threadId}`;
}

export function workbenchSidebarScopeKey(selection: {
  surface: string;
  assistantThreadId?: string;
}): string | null {
  if (selection.surface === "home") {
    return selection.assistantThreadId
      ? `assistant:${selection.assistantThreadId}`
      : "surface:home";
  }
  return selection.surface ? `surface:${selection.surface}` : null;
}
