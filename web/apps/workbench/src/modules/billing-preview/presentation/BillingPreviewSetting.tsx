import { Switch } from "@dokod/ui-system/components/switch";
import { useSnapshot } from "valtio";
import { useDokodI18n } from "../../../i18n";
import { WorkbenchError } from "../../../shared/WorkbenchError";
import type { BillingPreviewService } from "../contract";

export function BillingPreviewSetting({ service }: { service: BillingPreviewService }) {
  const { t } = useDokodI18n();
  const { enabled, pendingEnabled, saving, error } = useSnapshot(service.store);
  return (
    <div className="dokod-settings-row">
      <div className="min-w-0">
        <p id="setting-billingPreview" className="type-small-strong">{t("settings.billingPreview.label")}</p>
        <p id="setting-billingPreview-description" className="mt-1 type-meta text-[var(--text-tertiary)]">
          {t("settings.billingPreview.description")}
        </p>
        {error ? <WorkbenchError layout="compact" className="mt-1.5" title={t("settings.billingPreview.saveFailed")} message={error} /> : null}
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {/* Keeps its width while hidden, so the description does not reflow when a save starts. */}
        <span role="status" className={`type-meta text-[var(--text-tertiary)] ${saving ? "" : "invisible"}`}>
          {t("common.actions.saving")}
        </span>
        <Switch
          aria-labelledby="setting-billingPreview"
          aria-describedby="setting-billingPreview-description"
          checked={pendingEnabled ?? enabled}
          onCheckedChange={checked => void service.save(checked)}
        />
      </div>
    </div>
  );
}
