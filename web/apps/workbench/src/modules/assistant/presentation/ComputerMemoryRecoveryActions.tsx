import { useState } from "react";
import { useService } from "@dokod/infra/di";
import { Button } from "@dokod/ui-system/components/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@dokod/ui-system/components/dialog";
import { useDokodI18n } from "../../../i18n";
import { usePaneSnapshot } from "../../../shared/useVisibleSnapshot";
import { ModelLabel } from "../../../shared/chat/ModelLabel";
import { formatVersionedModelLabel, shortModelLabel } from "../../../shared/chat/compactModelLabel";
import { IAgentWorkbench } from "../../agent/contract";
import type { ManagedAgent } from "../../agent-management/contract";
import { computerTitle, type ComputerRecord } from "../../computer-directory/contract";
import { useComputers } from "../../computer-directory/presentation";

export function ComputerMemoryRecoveryActions({ currentComputerId, agentKey, modelSourceId, model, inputKind, disabled, onRecover }: {
  currentComputerId: string;
  agentKey: string;
  modelSourceId: string;
  model: string;
  inputKind: "retry" | "manual" | "channel";
  disabled: boolean;
  onRecover(computerId?: string): Promise<boolean>;
}) {
  const { t } = useDokodI18n();
  const workbench = useService(IAgentWorkbench);
  const { directory, agentsByComputer } = usePaneSnapshot(workbench.management.store);
  const computers = useComputers();
  const titleOf = (computer: ComputerRecord) => computerTitle(computer, computers);
  const [open, setOpen] = useState(false);
  const candidates = computers.filter(({ computerId }) => computerId !== currentComputerId &&
    agentsByComputer[computerId]?.[agentKey]?.availability.status === "available");

  return (
    <div className="flex basis-full flex-wrap gap-2">
      {inputKind === "retry" ? (
        <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={() => void onRecover()}>
          {t("assistant.conversation.computerMemoryRecovery.retryHere")}
        </Button>
      ) : (
        <p className="basis-full type-small text-[var(--text-secondary)]">
          {t(inputKind === "channel" ? "assistant.conversation.computerMemoryRecovery.channelRetry" : "assistant.conversation.computerMemoryRecovery.manualRetry")}
        </p>
      )}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogTrigger asChild>
          <Button type="button" variant="outline" size="sm" disabled={disabled}>
            {t("assistant.conversation.computerMemoryRecovery.chooseComputer")}
          </Button>
        </DialogTrigger>
        <DialogContent closeLabel={t("common.actions.close")}>
          <DialogHeader>
            <DialogTitle>{t("assistant.conversation.computerMemoryRecovery.chooseComputer")}</DialogTitle>
            <DialogDescription>
              {t(inputKind === "retry" ? "assistant.conversation.computerMemoryRecovery.switchDescription" : "assistant.settings.modelConfig.switchComputerNotice")}
            </DialogDescription>
          </DialogHeader>
          <div className="flex max-h-64 flex-col gap-2 overflow-y-auto">
            {candidates.map((computer) => (
              <ComputerChoice key={computer.computerId} agent={workbench.management.agent({ computerId: computer.computerId, agentKey })} modelSourceId={modelSourceId} model={model}
                label={t(inputKind === "retry" ? "assistant.conversation.computerMemoryRecovery.retryOnComputer" : "assistant.conversation.computerMemoryRecovery.switchToComputer", { computer: titleOf(computer) })}
                disabled={disabled} onSelect={() => void onRecover(computer.computerId).then(complete => { if (complete) setOpen(false); })} />
            ))}
            {candidates.length === 0 && (
              <p className="type-small text-[var(--text-secondary)]">
                {directory.phase === "loading" ? t("common.status.loading") : t(directory.error) || t("assistant.conversation.computerMemoryRecovery.noComputer", { page: t("agent.navigation.labels.unifiedAgentComputers") })}
              </p>
            )}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={disabled} onClick={() => {
              setOpen(false);
              workbench.navigate("computers");
            }}>
              {t("assistant.conversation.computerMemoryRecovery.manageComputers")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function ComputerChoice({ agent, modelSourceId, model, label, disabled, onSelect }: {
  agent: ManagedAgent; modelSourceId: string; model: string; label: string; disabled: boolean; onSelect(): void;
}) {
  const { t } = useDokodI18n();
  const { sourceSummary, management } = usePaneSnapshot(agent.store);
  const { modelCatalogs } = usePaneSnapshot(agent.sources.store);
  const source = sourceSummary.find(item => item.modelSourceId === modelSourceId);
  const catalog = modelCatalogs[modelSourceId];
  const catalogModel = catalog?.models.find(item => item.id === model);
  const listed = catalog?.phase === "ready" ? Boolean(catalogModel) : undefined;
  const custom = source?.kind === "api" && !catalogModel;
  const name = custom ? model : formatVersionedModelLabel(catalogModel?.name || model, model, catalogModel?.resolvedModel);
  const shownModel = custom ? name : shortModelLabel(name);
  const unavailable = !source || (source.kind === "official_subscription" && management.account === "signed_out") ||
    listed === false;
  const notice = (name: string) => unavailable
    ? t("assistant.conversation.computerMemoryRecovery.modelUnavailable", { model: name })
    : listed ? name : t("assistant.conversation.computerMemoryRecovery.modelUnconfirmed", { model: name });
  return <Button type="button" variant="outline" className="h-auto flex-col items-start gap-0.5 whitespace-normal py-2 text-start active:scale-100"
    disabled={disabled || unavailable} onClick={onSelect}>
    <span>{label}</span>
    <ModelLabel
      className="type-small text-[var(--text-secondary)]"
      label={notice(name)}
      display={notice(shownModel)}
      title={name}
    />
  </Button>;
}
