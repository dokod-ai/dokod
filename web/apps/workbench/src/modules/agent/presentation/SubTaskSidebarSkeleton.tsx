import { useEffect, useState } from "react";
import { ContentLoadingSkeleton } from "@dokod/ui-system/components/content-loading-skeleton";
import { useDokodI18n } from "../../../i18n";
import { useDelayedLoading } from "../../../shared/useDelayedLoading";

let onScreen = false;

/** Whether the panel mounts in place of a visible skeleton, and so shows its own at once. */
export function useTakesOverSubTaskSkeleton(): boolean {
  const [takesOver] = useState(() => onScreen);
  return takesOver;
}

/** Stands in for the subtask panel while its code loads, laid out like the panel's own loading state. */
export function SubTaskSidebarSkeleton() {
  const { t } = useDokodI18n();
  const visible = useDelayedLoading(true);
  useEffect(() => {
    onScreen = visible;
    return () => {
      onScreen = false;
    };
  }, [visible]);
  return (
    <aside
      className="dokod-side-thread flex-1"
      aria-label={t("agent.conversation.subtask.panelLabel")}
    >
      <div className="dokod-side-thread-body">
        <div className="h-[34px] shrink-0 border-b border-[var(--border-1)]" />
        <div className="chat-viewport">
          <div className="chat-column">
            {visible ? (
              <ContentLoadingSkeleton label={t("assistant.conversation.loadingTranscript")} />
            ) : null}
          </div>
        </div>
      </div>
    </aside>
  );
}
