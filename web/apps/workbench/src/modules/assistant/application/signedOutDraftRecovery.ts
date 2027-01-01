import { toast } from "@dokod/ui-system/components/sonner";
import { t } from "../../../i18n";
import { consumeSignedOutAssistantDraft } from "../../../shared/signedOutAssistantDraft";
import type { ComposerDraftHandle } from "../../../shared/chat/composerDraftStore";
import type { ThreadService } from "../../agent/contract";
import type { AssistantDraftController } from "../contract";

/**
 * Consumes a signed-out draft at most once and restores it into the active
 * empty composer slot without ever overwriting existing content or auto-sending.
 */
export function applySignedOutDraftRecovery(
  accountId: string,
  _selectedId: string,
  localDraft: { readonly pending?: unknown; readonly draft: ComposerDraftHandle } | null,
  state: {
    text: string;
    composerFocusRevision: number;
    rightPaneDismissRevision: number;
    readonly pendingInitialDraft?: unknown;
  },
  hasPendingSend: boolean,
  thread: ThreadService | null,
  draft: AssistantDraftController,
  notifyLocalDraftChanged?: () => void,
): boolean {
  const recovered = consumeSignedOutAssistantDraft({ accountId });
  if (!recovered) return false;
  if (localDraft) {
    if (localDraft.pending || localDraft.draft.store.text.trim() || localDraft.draft.hasAttachments()) {
      return false;
    }
    localDraft.draft.setText(recovered, { persist: true });
    notifyLocalDraftChanged?.();
    state.text = recovered;
  } else if (state.pendingInitialDraft || hasPendingSend) {
    return false;
  } else if (thread) {
    const ts = thread.store;
    if (
      ts.thread.readOnlyReason ||
      ts.inputBusy ||
      ts.text.trim() ||
      (ts.attachments?.length ?? 0) > 0
    ) {
      return false;
    }
    thread.changeText(recovered, true);
  } else {
    if (
      draft.store.text.trim() ||
      state.text.trim() ||
      (draft.store.attachments?.length ?? 0) > 0
    ) {
      return false;
    }
    draft.changeText(recovered);
    state.text = recovered;
  }
  state.composerFocusRevision += 1;
  state.rightPaneDismissRevision += 1;
  toast.info(t("assistant.composer.signedOutDraftRestored"));
  return true;
}
