import { t } from "../../../i18n";
import type { ConversationMessage } from "./models";
export type HistoricalInputBlock =
  | { type: "text"; text: string }
  | {
      type: "image" | "file";
      attachmentId: string;
      name: string;
      mimeType: string;
      sizeBytes?: number;
    }
  | { type: "unsupported"; label: string };
/** dokod InputMessage preserves wire.InputBlock order, including image-only input. */
export function historicalInput(
  message: Pick<ConversationMessage, "role" | "input">,
): HistoricalInputBlock[] | null {
  const blocks = message.input?.content;
  if (message.role !== "user" || !blocks?.some(block => block.attachmentId)) return null;
  return blocks.map(block => {
    if (block.type === "text" && block.text !== undefined) return { type: "text", text: block.text };
    if ((block.type === "image" || block.type === "file") && block.attachmentId) {
      return {
        type: block.type,
        attachmentId: block.attachmentId,
        name: block.name || t("agent.conversation.attachmentFallbackName"),
        mimeType: block.mimeType ?? "",
        ...(typeof block.sizeBytes === "number" && block.sizeBytes > 0
          ? { sizeBytes: block.sizeBytes }
          : {}),
      };
    }
    return { type: "unsupported", label: t("agent.historicalInput.unsupportedBlock") };
  });
}
