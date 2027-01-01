import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useComposedInputValue } from "@dokod/ui-react-hooks";
import { useSnapshot } from "valtio";
import { useService } from "@dokod/infra/di";
import { Button } from "@dokod/ui-system/components/button";
import { RollingNumber } from "@dokod/ui-system/components/rolling-number";
import { Skeleton } from "@dokod/ui-system/components/skeleton";
import { toast } from "@dokod/ui-system/components/sonner";
import { Switch } from "@dokod/ui-system/components/switch";
import { CheckIcon } from "@dokod/ui-system/icons/system-icons";
import {
  IAssistantAgentPreference,
  type AssistantAgentPreferenceController,
} from "../contract";
import {
  MAX_PREFERENCE_NOTE_LENGTH,
  limitPreferenceNote,
  resolveTaskPreferenceQuickTemplates,
} from "../domain/preferenceNote";
import { PreferenceNoteTextarea, PreferenceTemplateButton, usePreferenceNoteField } from "./PreferenceNoteField";
import { ensureI18nNamespaces, isI18nNamespaceLoaded, useDokodI18n } from "../../../i18n";
import { WorkbenchError } from "../../../shared/WorkbenchError";

function useEnsureAgentPreference(prefService: AssistantAgentPreferenceController) {
  useEffect(() => {
    if (!prefService.store.loaded && !prefService.store.loading) {
      void prefService.refresh();
    }
  }, [prefService]);
}

/** Auto-assign Agent preference panel for Work preferences (zero-wake read/save). */
export function TaskPreferenceSettings({
  title,
  description,
  framed = true,
}: {
  title?: string;
  description?: string;
  /** Set to false to lay the fields directly on the page, without the card. */
  framed?: boolean;
} = {}) {
  const { locale, t } = useDokodI18n();
  const prefService = useService(IAssistantAgentPreference);
  const prefState = useSnapshot(prefService.store);

  const [note, setNote] = useState(() => prefService.store.preference.note);
  const dirtyRef = useRef(false);
  const syncedLoadedRef = useRef(false);

  useEnsureAgentPreference(prefService);

  const saved = prefState.preference;
  const noteLoading = prefState.loading && !prefState.loaded;
  const handleNoteCommit = useCallback((next: string) => {
    setNote(next);
  }, []);
  const noteInput = useComposedInputValue({
    value: noteLoading ? "" : note,
    normalize: limitPreferenceNote,
    onCommit: handleNoteCommit,
  });
  const noteField = usePreferenceNoteField(noteInput);
  const quickInsertLabel = t("workspaces.dispatch.quickInsert").replace(/[：:]\s*$/, "");
  const templatesNamespaceLoaded =
    typeof isI18nNamespaceLoaded === "function"
      ? isI18nNamespaceLoaded("assistantSettings", locale)
      : true;
  const quickTemplates = useMemo(
    () => resolveTaskPreferenceQuickTemplates(t, templatesNamespaceLoaded),
    [t, templatesNamespaceLoaded],
  );
  const readyQuickTemplates = useMemo(
    () => quickTemplates.filter((item) => item.ready),
    [quickTemplates],
  );

  useEffect(() => {
    if (templatesNamespaceLoaded || typeof ensureI18nNamespaces !== "function") return;
    void ensureI18nNamespaces(["assistantSettings"], locale).catch(() => undefined);
  }, [locale, templatesNamespaceLoaded]);

  const dirty = prefState.loaded && note !== saved.note;
  dirtyRef.current = dirty;
  const canSave = dirty && !prefState.saving;

  useEffect(() => {
    if (!prefState.loaded) return;
    if (!syncedLoadedRef.current || !dirtyRef.current) {
      syncedLoadedRef.current = true;
      setNote(saved.note);
    }
  }, [prefState.loaded, saved.note]);

  const handleReset = () => {
    setNote(saved.note);
  };

  const handleSave = async () => {
    if (!canSave) return;
    if (await prefService.save({ note })) {
      toast.success(t("assistant.taskPreference.updatedToast"));
    }
  };

  const activeDescription = description;
  const hasHeader = Boolean(title || activeDescription);
  const noteCharCount = Array.from(noteInput.value).length;

  return (
    <section className={framed ? "dokod-redbox-card overflow-clip" : undefined}>
      {hasHeader ? (
        <div className={framed ? "px-5 pt-4" : undefined}>
          {title ? (
            <h2 className="type-body-strong m-0 text-[var(--surface-ink)]">{title}</h2>
          ) : null}
          {activeDescription ? (
            <p className="m-0 mt-1 text-[12px] leading-[17px] text-[var(--surface-ink-2)]">
              {activeDescription}
            </p>
          ) : null}
        </div>
      ) : null}

      <div className={`flex flex-col gap-2.5 pt-2.5 ${framed ? "px-5 pb-4" : ""}`}>
        <PreferenceNoteTextarea
          field={noteField}
          aria-label={title || t("workspaces.dispatch.customInstructions")}
          disabled={prefState.saving || noteLoading}
          placeholder={
            !templatesNamespaceLoaded
              ? ""
              : noteLoading
                ? t("assistant.taskPreference.loading")
                : t("assistant.taskPreference.routingRulesPlaceholder")
          }
        />
        {!noteLoading && (readyQuickTemplates.length > 0 || noteCharCount > 0) ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            {readyQuickTemplates.length > 0 ? (
              <div className="flex max-w-full flex-none flex-wrap items-center gap-1.5">
                <span className="mr-0.5 text-[12px] text-[var(--text-tertiary)]">
                  {quickInsertLabel}
                </span>
                {readyQuickTemplates.map((item) => (
                  <PreferenceTemplateButton
                    key={item.id}
                    field={noteField}
                    note={note}
                    label={item.label}
                    text={item.text}
                    disabled={prefState.saving}
                    onInsert={handleNoteCommit}
                  />
                ))}
              </div>
            ) : null}
            {noteCharCount > 0 ? (
              <span className="type-meta ms-auto shrink-0 whitespace-nowrap text-[var(--text-tertiary)] tabular-nums">
                <RollingNumber value={noteCharCount} /> / {MAX_PREFERENCE_NOTE_LENGTH}
              </span>
            ) : null}
          </div>
        ) : null}
      </div>

      {prefState.error ? (
        <WorkbenchError
          className={`py-2.5 ${framed ? "border-t border-[var(--surface-divider)] px-5" : ""}`}
          title={t(prefState.loaded ? "assistant.taskPreference.errors.saveFailed" : "assistant.taskPreference.errors.loadFailed")}
          message={prefState.error}
          retrying={prefState.loading}
          onRetry={prefState.loaded ? undefined : () => void prefService.refresh()}
        />
      ) : null}

      {dirty ? (
        <div
          data-dirty="true"
          className={`dokod-settings-save-bar flex flex-wrap items-center justify-between gap-3 py-2.5 ${framed ? "px-5" : "dokod-settings-save-bar--plain"}`}
        >
          <span className="inline-flex items-center gap-1.5 text-[12px] text-[var(--text-secondary)]">
            <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-[var(--save-dirty-dot)]" />
            <span>{t("assistant.taskPreference.statusDirty")}</span>
          </span>
          <div className="flex shrink-0 items-center gap-2">
            <Button
              type="button"
              variant="ghost"
              size="xs"
              disabled={prefState.saving}
              onClick={handleReset}
            >
              {t("assistant.taskPreference.cancel")}
            </Button>
            <Button
              type="button"
              variant="default"
              size="xs"
              disabled={!canSave}
              unsaved={canSave}
              onClick={() => void handleSave()}
            >
              <CheckIcon aria-hidden size={13} />
              {prefState.saving
                ? t("assistant.taskPreference.saving")
                : t("assistant.taskPreference.save")}
            </Button>
          </div>
        </div>
      ) : null}
    </section>
  );
}

export function UsageLimitRelaySettings() {
  const { t } = useDokodI18n();
  const prefService = useService(IAssistantAgentPreference);
  const prefState = useSnapshot(prefService.store);
  const loading = prefState.loading && !prefState.loaded;
  const checked = prefState.preference.usageLimitRelayPolicy === "auto_same_agent";

  useEnsureAgentPreference(prefService);

  const handleCheckedChange = async (next: boolean) => {
    const ok = await prefService.save({
      usageLimitRelayPolicy: next ? "auto_same_agent" : "ask",
    });
    if (ok) {
      toast.success(t("assistant.taskPreference.usageLimitRelay.updatedToast"));
    } else {
      toast.error(prefService.store.error || t("assistant.taskPreference.errors.saveFailed"));
    }
  };

  return (
    <section
      className="flex items-start justify-between gap-4"
      data-testid="usage-limit-relay-settings"
    >
      <div className="min-w-0 flex-1">
        <h2 className="type-body-strong m-0 text-[var(--surface-ink)]">
          {t("assistant.taskPreference.usageLimitRelay.title")}
        </h2>
        <p className="m-0 mt-1 type-meta text-[var(--text-tertiary)]">
          {t("assistant.taskPreference.usageLimitRelay.description")}
        </p>
      </div>
      <div className="flex min-h-[var(--control-md)] shrink-0 items-center">
        {loading ? (
          <Skeleton className="h-5 w-9 rounded-full" />
        ) : (
          <Switch
            aria-label={t("assistant.taskPreference.usageLimitRelay.title")}
            checked={checked}
            disabled={!prefState.loaded || prefState.saving}
            onCheckedChange={(next) => void handleCheckedChange(next)}
            data-testid="usage-limit-relay-switch"
          />
        )}
      </div>
    </section>
  );
}
