import { useState } from "react";
import { useSnapshot } from "valtio";
import { useService } from "@dokod/infra/di";
import { Button } from "@dokod/ui-system/components/button";
import { Checkbox } from "@dokod/ui-system/components/checkbox";
import { ConfirmationDialog } from "@dokod/ui-system/components/confirmation-dialog";
import { formatLocaleDateTime, useDokodI18n } from "../../../i18n";
import { WorkbenchError } from "../../../shared/WorkbenchError";
import { planTierName } from "../../../shared/errors";
import { preloadPlanUpgrade, requestPlanUpgrade } from "../../../shared/planUpgrade";
import { computerTitle, IComputerDirectory, type ComputerChoice } from "../../computer-directory/contract";

const dateOptions: Intl.DateTimeFormatOptions = { month: "short", day: "numeric" };

/** Chooses the Cloud Computers a lower plan keeps; the ones it keeps now are already selected. */
export function KeepComputersDialog({ choice, plan, onClose }: { choice: ComputerChoice; plan: string; onClose(): void }) {
  const { t } = useDokodI18n();
  const directory = useService(IComputerDirectory);
  const { keeping, keepError } = useSnapshot(directory.store).activity;
  // Until the owner picks, the selection is what the plan keeps, also after the list is read again.
  const [picked, setPicked] = useState<readonly string[] | null>(null);
  // A computer deleted meanwhile no longer counts.
  const selected = (picked ?? choice.keptIds).filter((id) => choice.candidates.some((c) => c.computerId === id));
  const everyone = [...choice.candidates, ...choice.oversized];

  const toggle = (id: string) =>
    setPicked(selected.includes(id) ? selected.filter((item) => item !== id) : choice.count === 1 ? [id] : [...selected, id]);
  const keepSelected = async () => {
    const unchanged = selected.every((id) => choice.keptIds.includes(id));
    if (unchanged || (await directory.keep(selected))) onClose();
  };

  return (
    <ConfirmationDialog
      open
      className="sm:max-w-[460px]"
      title={t("workspaces.retention.keepTitle", { plan: planTierName(plan), count: choice.count })}
      description={t("workspaces.retention.keepBody", { date: formatLocaleDateTime(choice.deleteAt, dateOptions) })}
      cancelLabel={t("workspaces.retention.keepLater")}
      confirmLabel={t("workspaces.retention.keepConfirm", { count: choice.count })}
      confirmBusy={keeping}
      confirmDisabled={selected.length !== choice.count}
      onConfirm={() => void keepSelected()}
      onOpenChange={(open) => {
        if (!open && !keeping) onClose();
      }}
    >
      <ul data-testid="keep-computers" className="flex max-h-[min(320px,45vh)] flex-col gap-1 overflow-y-auto">
        {everyone.map((computer) => {
          const { computerId, scheduledDeletion } = computer;
          const oversized = choice.oversized.includes(computer);
          const checked = selected.includes(computerId);
          const facts = [
            computer.cpuCount && computer.memoryMib ? `${computer.cpuCount}C${Math.round(computer.memoryMib / 1024)}G` : "",
            computer.diskMib ? `${Math.round(computer.diskMib / 1024)} GB` : "",
            computer.lastSeen ? t("workspaces.retention.keepLastUsed", { date: formatLocaleDateTime(computer.lastSeen, dateOptions) }) : "",
          ].filter(Boolean);
          return (
            <li key={computerId}>
              <label
                className="flex items-center gap-3 rounded-[var(--radius-control)] border border-[var(--border-1)] px-3 py-2 has-[:disabled]:opacity-60"
                data-computer-id={computerId}
              >
                <Checkbox checked={checked} disabled={oversized || keeping} onCheckedChange={() => toggle(computerId)} />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="type-small-strong truncate text-[var(--text-primary)]">{computerTitle(computer, everyone)}</span>
                  <span className="type-meta flex flex-wrap gap-x-3 tabular-nums text-[var(--text-tertiary)]">
                    {facts.map((fact) => <span key={fact}>{fact}</span>)}
                  </span>
                </span>
                {oversized && scheduledDeletion?.requiredPlan ? (
                  <span className="type-meta shrink-0 text-[var(--text-secondary)]">
                    {t("workspaces.retention.keepNeedsPlan", { plan: planTierName(scheduledDeletion.requiredPlan) })}
                  </span>
                ) : null}
              </label>
            </li>
          );
        })}
      </ul>
      <div className="mt-3 flex items-center justify-between gap-3">
        <span role="status" className="tabular-nums">
          {t("workspaces.retention.keepSelected", { selected: selected.length, count: choice.count })}
        </span>
        <Button type="button" variant="link" size="sm" className="h-auto p-0" disabled={keeping} onPointerEnter={() => preloadPlanUpgrade()} onFocus={() => preloadPlanUpgrade()} onClick={() => requestPlanUpgrade("keep_computers", "limit")}>
          {t("workspaces.retention.keepUpgrade")}
        </Button>
      </div>
      {keepError ? <WorkbenchError layout="compact" className="mt-2" message={keepError} /> : null}
    </ConfirmationDialog>
  );
}
