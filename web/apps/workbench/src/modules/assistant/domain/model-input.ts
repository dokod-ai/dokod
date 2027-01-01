import type { ModelInputSnapshot } from "@dokod/sdk";

/** Project the recorded contract shape without rebuilding historical context. */
export function modelInputView(snapshot: ModelInputSnapshot) {
  const envelope = snapshot.request;
  const request = envelope.type === "response.create" && envelope.response && typeof envelope.response === "object"
    ? envelope.response as Record<string, unknown> : envelope;
  const messages = request.messages ?? request.input ?? request.content;
  const chatSystem = Array.isArray(messages) ? messages.filter(item => item.role === "system" || item.role === "developer").map(item => item.content) : [];
  return {
    system: promptText(request.system ?? request.instructions ?? (chatSystem.length ? chatSystem : snapshot.system_prompt)),
    messages,
    tools: request.tools,
  };
}
function promptText(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.map(promptText).join("\n\n");
  if (value && typeof value === "object" && "text" in value) return promptText(value.text);
  return JSON.stringify(value, null, 2) ?? "";
}
