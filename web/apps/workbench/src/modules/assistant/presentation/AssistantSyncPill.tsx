import { useDokodI18n } from "../../../i18n";

/**
 * Floating "syncing messages" capsule at the top-center of the conversation pane.
 * It sits in the pane's floating status stack, so it never shifts the message list,
 * and it lives above both the read-only preview and the real conversation, which keeps
 * its position stable across the handoff. Visibility is governed by the 120ms
 * anti-flash threshold and 450ms minimum dwell in `SyncIndicatorTimingController`, for both
 * the first load and `useAssistantCatchUp`.
 */
export function AssistantSyncPill({ visible }: { visible: boolean }) {
  const { t } = useDokodI18n();
  if (!visible) return null;
  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="assistant-sync-pill"
      className="dokod-assistant-sync-pill"
    >
      <span className="dokod-assistant-sync-pill__dot" aria-hidden="true" />
      <span className="dokod-assistant-sync-pill__label">
        {t("assistant.conversation.syncingPreview")}
      </span>
    </div>
  );
}
