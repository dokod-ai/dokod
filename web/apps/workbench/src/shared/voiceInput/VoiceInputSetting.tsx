import { useEffect, useState } from "react";
import { selectTriggerClassName } from "@dokod/ui-system/components/select";
import { ChevronDownIcon } from "@dokod/ui-system/icons/system-icons";
import { cn } from "@dokod/ui-system/utils";
import { useDokodI18n } from "../../i18n";
import { preloadableLazy } from "../preloadableLazy";
import { preloadVoiceInputPicker, VoiceInputPickerGate } from "./VoiceInputPickerGate";
import { isVoiceInputSupported } from "./voiceInputSupport";

// Settings opens on every page; reading the language needs the engine, which stays out of the entry.
const currentLanguage = preloadableLazy(() =>
  import("./VoiceInputCurrentLanguage").then(({ VoiceInputCurrentLanguage }) => ({ default: VoiceInputCurrentLanguage })),
);

export function VoiceInputSetting() {
  const [supported] = useState(isVoiceInputSupported);
  return supported ? <VoiceInputSettingRow /> : null;
}

function VoiceInputSettingRow() {
  const { t } = useDokodI18n();
  const [open, setOpen] = useState(false);
  const [languageState, setLanguageState] = useState<"loading" | "ready" | "failed">("loading");
  useEffect(() => {
    let alive = true;
    // Without it the button still opens the picker, and says so.
    currentLanguage.preload().then(
      () => { if (alive) setLanguageState("ready"); },
      () => { if (alive) setLanguageState("failed"); },
    );
    return () => { alive = false; };
  }, []);
  return (
    <div className="dokod-settings-row">
      <div className="min-w-0">
        <p id="setting-voice" className="type-small-strong">{t("settings.voice.label")}</p>
        <p className="mt-1 type-meta text-[var(--text-tertiary)]">{t("settings.voice.description")}</p>
      </div>
      <button
        type="button"
        data-testid="setting-voice-select"
        className={cn(selectTriggerClassName, "type-small dokod-settings-field")}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-labelledby="setting-voice setting-voice-value"
        onPointerEnter={preloadVoiceInputPicker}
        onFocus={preloadVoiceInputPicker}
        onClick={() => setOpen(true)}
      >
        <span id="setting-voice-value" className="truncate">
          {languageState === "ready" ? (
            <currentLanguage.Component />
          ) : languageState === "loading" ? (
            t("common.chat.composer.voice.readingLanguage")
          ) : (
            t("common.chat.composer.voice.picker.title")
          )}
        </span>
        <ChevronDownIcon aria-hidden />
      </button>
      <VoiceInputPickerGate open={open} onOpenChange={setOpen} />
    </div>
  );
}
