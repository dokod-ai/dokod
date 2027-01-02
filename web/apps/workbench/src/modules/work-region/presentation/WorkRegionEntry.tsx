import { useEffect, useState } from "react";
import { useSnapshot } from "valtio";
import { useService } from "@dokod/infra/di";
import { Button } from "@dokod/ui-system/components/button";
import { ConfirmationDialog } from "@dokod/ui-system/components/confirmation-dialog";
import { DialogFooter } from "@dokod/ui-system/components/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@dokod/ui-system/components/select";
import { Skeleton } from "@dokod/ui-system/components/skeleton";
import { QuickTooltip } from "@dokod/ui-system/components/tooltip";
import { RetryLinedIcon } from "@dokod/ui-system/icons/system-icons";
import { useDokodI18n } from "../../../i18n";
import { IWorkRegion, type WorkRegion } from "../contract";
import { useWorkRegionLabel } from "./useWorkRegionLabel";
import { WorkRegionFlag, WorkRegionLabel } from "./WorkRegionLabel";

/**
 * Flag dropdown for choosing where a new Cloud Computer is created. Leaving the region new ones go to
 * while Cloud Computers are there asks first, since transfers between regions are slower.
 */
export function WorkRegionEntry({
  disabled = false,
  value,
  onChange,
  cloudComputers,
}: {
  disabled?: boolean;
  /** The picked region; the one new Cloud Computers go to when undefined. */
  value: WorkRegion | undefined;
  onChange(region: WorkRegion): void;
  cloudComputers: readonly { readonly workRegion: WorkRegion | "" }[];
}) {
  const { t } = useDokodI18n();
  const service = useService(IWorkRegion);
  const { status, workRegion, workRegions, error } = useSnapshot(service.store);
  const regionLabel = useWorkRegionLabel();
  const [pendingRegion, setPendingRegion] = useState<WorkRegion | null>(null);
  const activeRegion = value ?? workRegion;
  const computersThere = cloudComputers.filter((computer) => computer.workRegion === workRegion).length;

  useEffect(() => {
    void service.load();
  }, [service]);

  if (status === "error") {
    const message = t(error) || t("common.workRegion.loadFailed");
    return (
      <QuickTooltip label={message}>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          className="text-[var(--state-danger)]"
          aria-label={`${message} ${t("common.workRegion.retry")}`}
          onClick={() => void service.load()}
        >
          <RetryLinedIcon aria-hidden />
        </Button>
      </QuickTooltip>
    );
  }
  if (status !== "ready") {
    return (
      <span role="status" aria-busy="true" aria-label={t("common.workRegion.loading")}>
        <Skeleton className="h-6 w-10 rounded-[var(--radius-control)]" />
      </span>
    );
  }
  if (!activeRegion) return null;

  const selectRegion = (region: WorkRegion) => {
    if (region !== workRegion && computersThere > 0) setPendingRegion(region);
    else onChange(region);
  };

  const keepLabel = t("common.workRegion.confirmChange.keepCurrent", { current: regionLabel(activeRegion) });
  const confirmLabel = t("common.workRegion.confirmChange.confirm");

  return (
    <>
      <Select value={activeRegion} disabled={disabled} onValueChange={(region) => selectRegion(region as WorkRegion)}>
        <SelectTrigger
          aria-label={t("common.workRegion.label")}
          className="h-6 gap-0.5 rounded-[var(--radius-control)] px-1 [&>svg]:size-3"
        >
          <SelectValue>
            <WorkRegionFlag region={activeRegion} />
            <span className="sr-only">{regionLabel(activeRegion)}</span>
          </SelectValue>
        </SelectTrigger>
        <SelectContent align="end">
          {workRegions.map((region) => (
            <SelectItem key={region} value={region}>
              <WorkRegionLabel region={region} />
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {pendingRegion ? (
        <ConfirmationDialog
          open
          layer="nested"
          title={t("common.workRegion.confirmChange.title")}
          description={t("common.workRegion.confirmChange.description", {
            count: computersThere,
            current: regionLabel(workRegion),
            next: regionLabel(pendingRegion),
          })}
          cancelLabel={keepLabel}
          confirmLabel={confirmLabel}
          onOpenChange={(open) => {
            if (!open) setPendingRegion(null);
          }}
          footer={
            <DialogFooter>
              <Button
                size="dialog"
                sound="confirm"
                type="button"
                variant="ghost"
                onClick={() => {
                  onChange(pendingRegion);
                  setPendingRegion(null);
                }}
              >
                {confirmLabel}
              </Button>
              <Button autoFocus size="dialog" sound="off" type="button" onClick={() => setPendingRegion(null)}>
                {keepLabel}
              </Button>
            </DialogFooter>
          }
        />
      ) : null}
    </>
  );
}
