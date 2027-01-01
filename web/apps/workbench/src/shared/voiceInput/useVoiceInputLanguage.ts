import { useEffect, useState, useSyncExternalStore } from "react";
import { useDokodI18n } from "../../i18n";
import {
  getVoiceInputSelection,
  loadVoiceInputCatalog,
  subscribeVoiceInputSelection,
  type VoiceInputPackageInfo,
} from "./voiceInputEngine";
import { voiceInputLanguageName } from "./voiceInputLanguageNames";
import { selectedVoiceInputLanguage } from "./voiceInputRecommendation";

export function useVoiceInputCatalog(enabled: boolean, refresh = false) {
  const [packages, setPackages] = useState<VoiceInputPackageInfo[] | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    void loadVoiceInputCatalog(refresh).then(entries => {
      if (alive) setPackages(entries);
    });
    return () => { alive = false; };
  }, [enabled, refresh]);
  return packages;
}

export function useVoiceInputSelection() {
  return useSyncExternalStore(subscribeVoiceInputSelection, getVoiceInputSelection);
}

export function useVoiceInputLanguage(packages: readonly VoiceInputPackageInfo[] | null) {
  const { t } = useDokodI18n();
  const selection = useVoiceInputSelection();
  const selected = packages?.find(pkg => pkg.id === selection?.packageId);
  const language = selected ? selectedVoiceInputLanguage(selected, selection?.language ?? null) : undefined;
  function label(code: string) {
    return voiceInputLanguageName(code, t("common.chat.composer.voice.picker.multilingual"));
  }
  const currentLabel = language ? label(language) : selected ? label("multi") : undefined;
  return { label, currentLabel, language, selected };
}
