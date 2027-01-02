import { toast } from "@dokod/ui-system/components/sonner";
import { playUiSound } from "@dokod/ui-system/sound";
import type { InboxAssetInput, InboxNoteInput } from "@dokod/sdk";
import { t } from "../i18n";
import type { createAgentWorkbenchScope } from "../modules/agent/composition";
import { threadAcceptsInput } from "../modules/agent/contract";
import { IAssistantInbox, IAssistantService } from "../modules/assistant/contract";
import { IWebPreview, type PreviewSaveInboxExcerptInput } from "../modules/web-preview/contract";
import type { AssistantScope } from "./assistant-scope";

const MAX_INBOX_NOTE_BODY_RUNES = 4000;

function trimRunes(value: string, maxRunes: number, ellipsis = false): string {
  const chars = Array.from(value);
  if (chars.length <= maxRunes) return value;
  return ellipsis && maxRunes > 1
    ? `${chars.slice(0, maxRunes - 1).join("")}…`
    : chars.slice(0, maxRunes).join("");
}

function buildPreviewInboxNote(input: PreviewSaveInboxExcerptInput): InboxNoteInput | null {
  const body = input.text.trim();
  if (!body || Array.from(body).length > MAX_INBOX_NOTE_BODY_RUNES) return null;
  const assets: InboxAssetInput[] = [];
  if (input.artifact?.kind === "drive-item" && input.artifact.id) {
    assets.push({
      type: "drive_item",
      driveItemId: input.artifact.id,
      name: input.name || input.title,
    });
  } else if (input.resourceId) {
    assets.push({
      type: "resource",
      resourceId: input.resourceId,
      name: input.name || input.title,
    });
  } else {
    return null;
  }
  const firstLine = body
    .split(/\r?\n/u)
    .map((line) => line.replace(/\s+/gu, " ").trim())
    .find(Boolean);
  const fallbackTitle = input.title.trim() || input.name.trim() || t("assistant.inbox.ownerNote");
  const title = trimRunes(firstLine || fallbackTitle, 120, true);
  return {
    title,
    body,
    assets,
  };
}

/** Lets text selected in a preview be quoted in the conversation beside it or saved to the Inbox. Returns what unbinds it. */
export function bindPreviewSelectionHost(
  scope: ReturnType<typeof createAgentWorkbenchScope>,
  assistantScope: AssistantScope,
): () => void {
  const webPreview = scope.container.invokeFunction((accessor) => accessor.get(IWebPreview));
  const inbox = scope.container.invokeFunction((accessor) => accessor.get(IAssistantInbox));
  const resolveScopeThread = (scopeKey: string) => {
    const sep = scopeKey.indexOf(":");
    const threadId = sep >= 0 ? scopeKey.slice(sep + 1) : "";
    return threadId ? scope.service.peekLoadedThread(threadId) : undefined;
  };
  webPreview.bindSelectionHost({
    canQuoteIn: (scopeKey) => {
      if (scopeKey.startsWith("thread:")) {
        const thread = resolveScopeThread(scopeKey);
        return Boolean(
          thread && !thread.store.thread.readOnlyReason && threadAcceptsInput(thread.store.thread.status),
        );
      }
      if (scopeKey.startsWith("assistant:") || scopeKey === "surface:home") {
        if (scopeKey.startsWith("assistant:")) {
          const thread = resolveScopeThread(scopeKey);
          if (thread) {
            return !thread.store.thread.readOnlyReason && threadAcceptsInput(thread.store.thread.status);
          }
        }
        return (
          assistantScope.current
            ?.invokeFunction((accessor) => accessor.get(IAssistantService))
            .canInsertMessageQuote() ?? false
        );
      }
      return false;
    },
    insertQuoteIn: (scopeKey, payload, options) => {
      if (scopeKey.startsWith("thread:")) {
        const thread = resolveScopeThread(scopeKey);
        return thread ? thread.insertMessageQuote(payload, options) : false;
      }
      if (scopeKey.startsWith("assistant:") || scopeKey === "surface:home") {
        if (scopeKey.startsWith("assistant:")) {
          const thread = resolveScopeThread(scopeKey);
          if (thread && !thread.store.thread.readOnlyReason && threadAcceptsInput(thread.store.thread.status)) {
            return thread.insertMessageQuote(payload, options);
          }
        }
        const assistant = assistantScope.current?.invokeFunction((accessor) =>
          accessor.get(IAssistantService),
        );
        return assistant ? assistant.insertMessageQuote(payload, options) : false;
      }
      return false;
    },
    saveExcerptToInbox: (input) => {
      const note = buildPreviewInboxNote(input);
      if (!note) return false;
      playUiSound("tick", { volume: 0.65 });
      void inbox.createNote(note).then((saved) => {
        if (!saved) return;
        toast.success(t("agent.conversation.savedToInboxToast"), {
          action: {
            label: t("common.actions.view"),
            onClick: () => inbox.select(saved.id),
          },
        });
      });
      return true;
    },
  });
  return () => webPreview.bindSelectionHost(null);
}
