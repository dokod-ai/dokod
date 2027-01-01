import { Switch } from "@dokod/ui-system/components/switch";
import { useSnapshot } from "valtio";
import { useDokodI18n } from "../../../i18n";
import type { UnreadRecapsService } from "../contract";

export function UnreadRecapSetting({ service }: { service: UnreadRecapsService }) {
  const { t } = useDokodI18n();
  const { loaded, enabled, saving, error } = useSnapshot(service.store);
  return (
    <div className="dokod-settings-row">
      <div className="min-w-0">
        <p id="setting-unreadRecap" className="type-small-strong">{t("settings.unreadRecap.label")}</p>
        <p id="setting-unreadRecap-description" className="mt-1 type-meta text-[var(--text-tertiary)]">
          {t("settings.unreadRecap.description")}
        </p>
        {error ? (
          <p role="alert" className="mt-1 type-meta text-[var(--state-danger)]">{error}</p>
        ) : null}
      </div>
      <Switch
        aria-labelledby="setting-unreadRecap"
        aria-describedby="setting-unreadRecap-description"
        disabled={!loaded}
        loading={saving}
        checked={enabled}
        onCheckedChange={(checked) => void service.save(checked)}
      />
    </div>
  );
}
