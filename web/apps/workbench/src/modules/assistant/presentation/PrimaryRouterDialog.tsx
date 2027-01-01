import { useCallback, useEffect } from "react";
import { useService } from "@dokod/infra/di";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@dokod/ui-system/components/dialog";
import { IAssistantAgentPreference, IAssistantRouterProfile } from "../contract";
import { useDokodI18n } from "../../../i18n";
import type { PrimaryRouterTarget } from "../../../shared/AssistantRoutingInlineLink";
import { AgentModelCard } from "./AgentModelCard";

export function PrimaryRouterDialog({
  open,
  onOpenChange,
  onPrimarySaved,
  openModelPickerToken,
  requestedModelPickerTab = null,
  switchTo = null,
}: {
  readonly open: boolean;
  onOpenChange(open: boolean): void;
  onPrimarySaved?(saved: PrimaryRouterTarget): void;
  readonly openModelPickerToken?: number;
  readonly requestedModelPickerTab?: string | null;
  /** Set when a used-up time notice opened it: the Mac's Agent to preselect. */
  readonly switchTo?: PrimaryRouterTarget | null;
}) {
  const { t } = useDokodI18n();
  const routerProfile = useService(IAssistantRouterProfile);
  const agentPreference = useService(IAssistantAgentPreference);

  useEffect(() => {
    if (!open) return;
    const needsRouterProfile = !routerProfile.store.profile;
    const needsAgentPref = !agentPreference.store.loaded;
    if (needsRouterProfile) void routerProfile.refresh();
    if (needsAgentPref) void agentPreference.refresh({ silent: true });
    const timer = window.setTimeout(() => {
      if (!needsRouterProfile) void routerProfile.refresh();
    }, 200);
    return () => window.clearTimeout(timer);
  }, [open, routerProfile, agentPreference]);

  const handlePrimarySaved = useCallback((saved: PrimaryRouterTarget) => {
    onPrimarySaved?.(saved);
    onOpenChange(false);
  }, [onOpenChange, onPrimarySaved]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        data-testid="primary-router-dialog"
        className="flex max-h-[min(86dvh,640px)] flex-col gap-0 overflow-hidden p-0 sm:max-w-[560px]"
        closeLabel={t("common.actions.close")}
      >
        <DialogHeader className="shrink-0 border-b border-[var(--border-1)] px-6 py-4 pr-14">
          <DialogTitle>
            {t(switchTo ? "common.chat.recovery.local" : "computers.management.card.dokoSwitchPrimaryBadge")}
          </DialogTitle>
          <DialogDescription className="type-small text-[var(--text-secondary)]">
            {t(switchTo ? "assistant.settings.modelConfig.switchToLocalDescription" : "computers.management.card.dokoPrimaryTooltip")}
          </DialogDescription>
        </DialogHeader>
        <div className="dokod-surface-assistant min-h-0 flex-1 overflow-y-auto p-5">
          <AgentModelCard
            embedded
            onPrimarySaved={handlePrimarySaved}
            onCloseForAgentSources={() => onOpenChange(false)}
            openModelPickerToken={openModelPickerToken}
            requestedModelPickerTab={requestedModelPickerTab}
            switchTo={switchTo}
            onSwitchCancelled={() => onOpenChange(false)}
          />
        </div>
      </DialogContent>
    </Dialog>
  );
}
