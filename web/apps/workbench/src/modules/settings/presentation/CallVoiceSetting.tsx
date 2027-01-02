import { useSnapshot } from "valtio";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@dokod/ui-system/components/select";
import { useDokodI18n } from "../../../i18n";
import type { SettingsService } from "../contract";
import { callVoices, parseCallVoice } from "../domain/callVoices";

const DEFAULT_VOICE = "default";

export function CallVoiceSetting({ service }: { readonly service: SettingsService }) {
  const { t } = useDokodI18n();
  const { ready, preferences } = useSnapshot(service.store);
  return (
    <div className="dokod-settings-row">
      <p id="setting-callVoice" className="min-w-0 type-small-strong">{t("settings.callVoice.label")}</p>
      <Select
        value={preferences.callVoice ?? DEFAULT_VOICE}
        disabled={!ready}
        onValueChange={value => service.update("callVoice", parseCallVoice(value))}
      >
        <SelectTrigger aria-labelledby="setting-callVoice" size="md" className="dokod-settings-field">
          <SelectValue />
        </SelectTrigger>
        <SelectContent align="end">
          <SelectItem value={DEFAULT_VOICE}>{t("settings.callVoice.default")}</SelectItem>
          {callVoices.map(voice => (
            <SelectItem key={voice.id} value={voice.id}>
              {"key" in voice ? (
                <VoiceName name={t(`settings.callVoice.${voice.key}.name`)} style={t(`settings.callVoice.${voice.key}.style`)} />
              ) : (
                <VoiceName name={voice.name} style={t(`settings.callVoice.${voice.styleKey}`)} lang="en" />
              )}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

function VoiceName({ name, style, lang }: { readonly name: string; readonly style: string; readonly lang?: string }) {
  return (
    <span className="flex min-w-0 gap-2">
      <span lang={lang} className="shrink-0">{name}</span>
      <span className="truncate text-[var(--text-tertiary)]">{style}</span>
    </span>
  );
}
