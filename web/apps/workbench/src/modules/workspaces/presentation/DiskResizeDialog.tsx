import { useState } from "react";
import { Button } from "@dokod/ui-system/components/button";
import { ConfirmationDialog } from "@dokod/ui-system/components/confirmation-dialog";
import { Skeleton } from "@dokod/ui-system/components/skeleton";
import { Spinner } from "@dokod/ui-system/components/spinner";
import { useDokodI18n } from "../../../i18n";
import { WorkbenchError } from "../../../shared/WorkbenchError";
import { planLimitMessage } from "../../../shared/errors";
import { requestPlanUpgrade } from "../../../shared/planUpgrade";
import type { WorkspaceDiskResizeState } from "../contract";
import { accountDisk, defaultDiskSize, diskChoices } from "../domain/disk";
import { formatBytes } from "../domain/metrics";

export interface WorkspaceDiskResize {
  busy: boolean;
  pendingMib: number;
  onOpen(): void;
}

function capacity(mib: number) {
  return formatBytes(mib * 1024 ** 2);
}

export function DiskResizeProgress({ mib }: { mib: number }) {
  const { t } = useDokodI18n();
  return (
    <span role="status" className="inline-flex items-center gap-1.5 type-meta tabular-nums">
      <Spinner />
      {t("workspaces.metrics.expandDiskPending", { size: capacity(mib) })}
    </span>
  );
}

export function DiskResizeDialog({
  state, usedBytes, runningCount, onClose, onConfirm,
}: {
  state: WorkspaceDiskResizeState;
  usedBytes?: number;
  runningCount?: number;
  onClose(): void;
  onConfirm(mib: number): void;
}) {
  const { t } = useDokodI18n();
  const [choice, setChoice] = useState(state.askedMib);
  const sizes = diskChoices(state.terms);
  const selected = sizes.includes(choice) ? choice : defaultDiskSize(sizes, usedBytes);
  // At the plan's limit there is no size to pick: the dialog names the limit and offers the plan that lifts it.
  const planLimit = !state.loading && !selected ? state.terms?.planLimit : null;
  const upgrade = Boolean(planLimit?.requiredPlan);
  const account = accountDisk(state.terms);
  const notice = runningCount === undefined
    ? t("workspaces.metrics.expandDiskUnknown")
    : runningCount === 0
      ? t("workspaces.metrics.expandDiskDescription")
      : t("workspaces.metrics.expandDiskTasks", { count: runningCount });

  return (
    <ConfirmationDialog
      open
      tone={upgrade ? "default" : "destructive"}
      title={t("workspaces.card.expandDiskAction")}
      cancelLabel={t("workspaces.metrics.expandDiskCancel")}
      confirmLabel={upgrade ? t("common.requestErrors.upgradePlan") : selected ? t("workspaces.metrics.expandDiskConfirm", { size: capacity(selected) }) : null}
      hideConfirmButton={!selected && !upgrade}
      onOpenChange={(open) => { if (!open) onClose(); }}
      onConfirm={() => {
        if (!upgrade) return onConfirm(selected);
        requestPlanUpgrade("disk_resize", "limit");
      }}
    >
      {state.loading ? <Skeleton className="h-8 w-full" /> : selected ? (
        <>
          <div className="grid grid-cols-[repeat(auto-fit,minmax(56px,1fr))] gap-1" role="group" aria-label={t("workspaces.metrics.diskCapacity")}>
            {sizes.map((size) => (
              <Button
                key={size}
                type="button"
                variant={selected === size ? "default" : "outline"}
                aria-pressed={selected === size}
                className="min-w-0 px-1 tabular-nums"
                onClick={() => setChoice(size)}
              >
                {capacity(size)}
              </Button>
            ))}
          </div>
          <p className="mt-3 tabular-nums">{notice}</p>
          {state.error ? <WorkbenchError layout="compact" className="mt-2" message={state.error} /> : null}
        </>
      ) : planLimit ? (
        <p>{planLimitMessage(planLimit)}</p>
      ) : (
        <WorkbenchError layout="compact" message={state.error || t("workspaces.errors.resizeDiskUnsupported")} />
      )}
      {!state.loading && account ? (
        <p className="mt-2 type-meta tabular-nums text-[var(--text-secondary)]">
          {t("workspaces.metrics.expandDiskAccount", { used: capacity(account.used), total: capacity(account.total), left: account.left ? capacity(account.left) : "0 GB" })}
        </p>
      ) : null}
    </ConfirmationDialog>
  );
}
