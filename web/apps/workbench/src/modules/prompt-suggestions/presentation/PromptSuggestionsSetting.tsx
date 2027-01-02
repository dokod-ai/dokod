import { Switch } from "@dokod/ui-system/components/switch";
import { useSnapshot } from "valtio";
import { useDokodI18n } from "../../../i18n";
import { WorkbenchError } from "../../../shared/WorkbenchError";
import type { PromptSuggestionsService } from "../contract";

export function PromptSuggestionsSetting({ service }: { service: PromptSuggestionsService }) {
  const { t } = useDokodI18n();
  const { loaded, enabled, saving, error } = useSnapshot(service.store);
  return (
    <div className="dokod-settings-row">
      <div className="min-w-0">
        <p id="setting-promptSuggestions" className="type-small-strong">
          {t("settings.promptSuggestions.label")}
        </p>
        <p
          id="setting-promptSuggestions-description"
          className="mt-1 type-meta text-[var(--text-tertiary)]"
        >
          {t("settings.promptSuggestions.description")}
        </p>
        {error ? (
          <WorkbenchError layout="compact" className="mt-1.5" title={t("settings.promptSuggestions.saveFailed")} message={error} />
        ) : null}
      </div>
      <Switch
        aria-labelledby="setting-promptSuggestions"
        aria-describedby="setting-promptSuggestions-description"
        disabled={!loaded}
        loading={saving}
        checked={enabled}
        onCheckedChange={(checked) => void service.save(checked)}
      />
    </div>
  );
}
