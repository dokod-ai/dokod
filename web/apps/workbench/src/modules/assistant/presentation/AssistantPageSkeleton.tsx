import { ContentLoadingSkeleton } from "@dokod/ui-system/components/content-loading-skeleton";
import { useDokodI18n } from "../../../i18n";
import { readShowHomeOutputsTabPref } from "../../../shared/assistantBootPrefs";
import { AssistantHomeLayout, readAssistantPanelTab } from "./AssistantHomeLayout";

/**
 * Lightweight loading skeleton for the Home surface before `AssistantPage`
 * and its services mount. Preserves the exact layout geometry without pulling
 * TipTap/ProseMirror or transcript rendering chunks into the entry bundle.
 */
export function AssistantPageSkeleton() {
  const { t } = useDokodI18n();
  const showHomeOutputsTab = readShowHomeOutputsTabPref();
  const skeletonTab = readAssistantPanelTab(undefined, { allowOutputs: showHomeOutputsTab });
  const label = t("assistant.conversation.loadingTranscript");
  return (
    <AssistantHomeLayout
      loading
      activeTab={skeletonTab}
      inbox={null}
      tasks={null}
      outputs={showHomeOutputsTab ? null : undefined}
    >
      <div className="chat-viewport">
        <div className="chat-column">
          <ContentLoadingSkeleton label={label} />
        </div>
      </div>
      <div className="chat-dock" aria-hidden="true">
        <div className="chat-editor">
          <div
            className="chat-input-shell flex flex-col justify-between gap-2 opacity-60"
            data-controls="prompt-input"
            data-composer-layout="two-row"
            data-disabled="true"
          >
            <div className="px-1.5 pt-1">
              <div className="h-4 w-44 animate-pulse rounded-[var(--radius-badge)] bg-[var(--transparency-active)] motion-reduce:animate-none" />
            </div>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-0.5">
                <div className="size-7 shrink-0 rounded-full bg-[var(--transparency-active)]" />
                <div className="size-7 shrink-0 rounded-full bg-[var(--transparency-active)]" />
                <div className="size-7 shrink-0 rounded-full bg-[var(--transparency-active)]" />
              </div>
              <div className="flex items-center gap-2">
                <div className="size-7 shrink-0 rounded-full bg-[var(--transparency-active)]" />
                <div className="size-8 shrink-0 rounded-full bg-[var(--transparency-active)]" />
              </div>
            </div>
          </div>
        </div>
      </div>
    </AssistantHomeLayout>
  );
}
