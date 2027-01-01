import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useDokodI18n, type DokodTranslateFn } from "../../../i18n";
import type { PromptComposerLabels } from "../../../shared/chat/PromptEditor";

export function assistantComposerPlaceholder(
  t: DokodTranslateFn,
  hasComputers: boolean,
): string {
  return t(hasComputers
    ? "assistant.composer.placeholder"
    : "assistant.composer.placeholderWithoutWorkspace");
}

const tips = [
  "assistant.composer.placeholders.main2",
  "assistant.composer.placeholders.main3",
  "assistant.composer.placeholders.main4",
  "assistant.composer.placeholders.main5",
  "assistant.composer.placeholders.main6",
] as const;

export function useAssistantComposerPlaceholder(
  t: DokodTranslateFn,
  hasComputers: boolean,
  active: boolean,
  hasDraft: () => boolean,
) {
  const [index, setIndex] = useState(() => Math.floor(Math.random() * (tips.length + 1)));
  const previousActive = useRef(false);
  const hasShown = useRef(false);
  const current = useRef({ active, hasDraft });
  current.current = { active, hasDraft };

  const advance = useCallback(() => {
    if (!current.current.active || current.current.hasDraft()) return;
    const offset = 1 + Math.floor(Math.random() * tips.length);
    setIndex((index) => (index + offset) % (tips.length + 1));
  }, []);

  useLayoutEffect(() => {
    if (previousActive.current === active) return;
    previousActive.current = active;
    if (!active) return;
    if (hasShown.current) advance();
    hasShown.current = true;
  }, [active, advance]);

  const tip = tips[index - 1];
  return {
    placeholder: tip ? t(tip) : assistantComposerPlaceholder(t, hasComputers),
    onConfirmed: advance,
  };
}

export function useAssistantComposerLabels(hasComputers: boolean): PromptComposerLabels {
  const { t } = useDokodI18n();
  return useMemo(() => ({
    input: t("assistant.composer.inputLabel"),
    placeholder: assistantComposerPlaceholder(t, hasComputers),
    attach: t("assistant.composer.attach"),
    send: t("assistant.composer.send"),
    sending: t("assistant.composer.sending"),
    cancel: t("assistant.composer.cancel"),
    cancelling: t("agent.directoryStatus.stopping"),
    removeAttachment: name => t("assistant.composer.removeAttachment", { name }),
    attachmentStatus: status =>
      ({ pending: "", uploading: "", ready: "", failed: t("agent.composer.uploadFailed") })[status] ?? status,
  }), [t, hasComputers]);
}
