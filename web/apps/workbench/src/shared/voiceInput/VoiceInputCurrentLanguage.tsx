import { useDokodI18n } from "../../i18n";
import { useVoiceInputCatalog, useVoiceInputLanguage } from "./useVoiceInputLanguage";

/** The name of the language voice input listens for, once the installed packages are known. */
export function VoiceInputCurrentLanguage() {
  const { t } = useDokodI18n();
  const packages = useVoiceInputCatalog(true);
  const { currentLabel } = useVoiceInputLanguage(packages);
  if (!packages) return t("common.chat.composer.voice.readingLanguage");
  return currentLabel ?? t("common.chat.composer.voice.picker.title");
}
