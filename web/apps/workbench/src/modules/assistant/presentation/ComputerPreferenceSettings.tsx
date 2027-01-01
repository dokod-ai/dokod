import { useEffect, useRef, useState } from "react";
import { useComposedInputValue } from "@dokod/ui-react-hooks";
import { Button } from "@dokod/ui-system/components/button";
import { RollingNumber } from "@dokod/ui-system/components/rolling-number";
import { useService } from "@dokod/infra/di";
import { useSnapshot } from "valtio";
import { IComputerPreference } from "../contract";
import { toast } from "@dokod/ui-system/components/sonner";
import { CheckIcon } from "@dokod/ui-system/icons/system-icons";
import { useDokodI18n, type DokodTranslateFn } from "../../../i18n";
import { useDelayedLoading } from "../../../shared/useDelayedLoading";
import {
  MAX_PREFERENCE_NOTE_LENGTH,
  limitPreferenceNote,
} from "../domain/preferenceNote";
import { PreferenceNoteTextarea, PreferenceTemplateButton, usePreferenceNoteField } from "./PreferenceNoteField";

function getQuickTemplates(t: DokodTranslateFn): readonly { label: string; text: string }[] {
  return [
    {
      label: t("workspaces.dispatch.templates.loadBalanceLabel"),
      text: t("workspaces.dispatch.templates.loadBalanceText"),
    },
    {
      label: t("workspaces.dispatch.templates.heavyBuildCloudLabel"),
      text: t("workspaces.dispatch.templates.heavyBuildCloudText"),
    },
    {
      label: t("workspaces.dispatch.templates.privateConfigLocalLabel"),
      text: t("workspaces.dispatch.templates.privateConfigLocalText"),
    },
  ];
}

function ComputerDispatchFields({
  note,
  title,
  framed,
  busy,
  onNoteChange,
}: {
  note: string;
  title?: string;
  framed: boolean;
  busy: boolean;
  onNoteChange(next: string): void;
}) {
  const { t } = useDokodI18n();
  const noteInput = useComposedInputValue({
    value: note,
    normalize: limitPreferenceNote,
    onCommit: onNoteChange,
  });
  const noteField = usePreferenceNoteField(noteInput);
  const quickTemplates = getQuickTemplates(t);
  const quickInsertLabel = t("workspaces.dispatch.quickInsert").replace(/[：:]\s*$/, "");
  const noteCharCount = Array.from(noteInput.value).length;

  return (
    <div className={`flex flex-col gap-2.5 pt-2.5 ${framed ? "px-5 pb-4" : ""}`}>
      <PreferenceNoteTextarea
        field={noteField}
        aria-label={title || t("workspaces.dispatch.customInstructions")}
        placeholder={t("workspaces.dispatch.customInstructionsPlaceholder")}
      />
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <div className="flex max-w-full flex-none flex-wrap items-center gap-1.5">
          <span className="mr-0.5 text-[12px] text-[var(--text-tertiary)]">
            {quickInsertLabel}
          </span>
          {quickTemplates.map(item => (
            <PreferenceTemplateButton
              key={item.label}
              field={noteField}
              note={note}
              label={item.label}
              text={item.text}
              disabled={busy}
              onInsert={onNoteChange}
            />
          ))}
        </div>
        {noteCharCount > 0 ? (
          <span className="type-meta ms-auto shrink-0 whitespace-nowrap text-[var(--text-tertiary)] tabular-nums">
            <RollingNumber value={noteCharCount} /> / {MAX_PREFERENCE_NOTE_LENGTH}
          </span>
        ) : null}
      </div>
    </div>
  );
}

export function ComputerPreferenceSettings({
  title,
  description,
  framed = true,
}: {
  title?: string;
  description?: string;
  /** Set to false to lay the fields directly on the page, without the card. */
  framed?: boolean;
} = {}) {
  const { t } = useDokodI18n();
  const service = useService(IComputerPreference);
  const { saved, busy, error } = useSnapshot(service.store);
  const [note, setNote] = useState(() => service.store.saved?.note ?? "");
  const dirtyRef = useRef(false);
  const initializedRef = useRef(Boolean(service.store.saved));
  const showLoading = useDelayedLoading(!saved && !error, 120);

  useEffect(() => {
    if (!service.store.saved) void service.refresh();
  }, [service]);

  useEffect(() => {
    if (!saved) return;
    if (!initializedRef.current || !dirtyRef.current) {
      initializedRef.current = true;
      setNote(saved.note);
    }
  }, [saved]);

  const hasHeader = Boolean(title || description);

  if (!saved) {
    return (
      <section className={framed ? "dokod-redbox-card overflow-clip" : undefined}>
        {hasHeader ? (
          <div className={framed ? "px-5 pt-4" : undefined}>
            {title ? (
              <h2 className="type-body-strong m-0 text-[var(--surface-ink)]">{title}</h2>
            ) : null}
            {description ? (
              <p className="m-0 mt-1 text-[12px] leading-[17px] text-[var(--surface-ink-2)]">
                {description}
              </p>
            ) : null}
          </div>
        ) : null}
        <div className={framed ? "px-5 pt-3 pb-4" : "pt-3"}>
          {error ? (
            <div className="flex items-center justify-between gap-3">
              <p role="alert" className="m-0 text-[12.5px] text-[var(--state-danger)]">
                {error}
              </p>
              <Button type="button" variant="outline" size="xs" onClick={() => void service.refresh()}>
                {t("common.actions.retry")}
              </Button>
            </div>
          ) : showLoading ? (
            <p role="status" className="m-0 text-[12.5px] text-[var(--surface-ink-3)]">
              {t("common.status.loading")}
            </p>
          ) : null}
        </div>
      </section>
    );
  }

  const { note: savedNote } = saved;
  const dirty = note !== savedNote;
  dirtyRef.current = dirty;

  const handleReset = () => {
    setNote(savedNote);
  };

  const handleSave = async () => {
    if (await service.save(note)) {
      toast.success(t("workspaces.dispatch.savedToast"));
    }
  };

  return (
    <section className={framed ? "dokod-redbox-card overflow-clip" : undefined}>
      {hasHeader ? (
        <div className={framed ? "px-5 pt-4" : undefined}>
          {title ? (
            <h2 className="type-body-strong m-0 text-[var(--surface-ink)]">{title}</h2>
          ) : null}
          {description ? (
            <p className="m-0 mt-1 text-[12px] leading-[17px] text-[var(--surface-ink-2)]">
              {description}
            </p>
          ) : null}
        </div>
      ) : null}
      <fieldset disabled={busy} className="m-0 min-w-0 border-0 p-0">
        <ComputerDispatchFields
          note={note}
          title={title}
          framed={framed}
          busy={busy}
          onNoteChange={setNote}
        />
      </fieldset>
      {error ? (
        <div className={framed ? "border-t border-[var(--surface-divider)] px-5 py-2.5" : "py-2.5"}>
          <p role="alert" className="m-0 type-meta text-[var(--state-danger)]">
            {error}
          </p>
        </div>
      ) : null}
      {dirty ? (
        <div
          data-dirty="true"
          className={`dokod-settings-save-bar flex items-center justify-between gap-3 py-2.5 ${framed ? "px-5" : "dokod-settings-save-bar--plain"}`}
        >
          <span className="inline-flex items-center gap-1.5 text-[12px] text-[var(--text-secondary)]">
            <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-[var(--save-dirty-dot)]" />
            <span>{t("workspaces.dispatch.unsavedChanges")}</span>
          </span>
          <div className="flex shrink-0 items-center gap-2">
            <Button type="button" variant="ghost" size="xs" disabled={busy} onClick={handleReset}>
              {t("workspaces.dispatch.cancel")}
            </Button>
            <Button
              type="button"
              variant="default"
              size="xs"
              disabled={busy}
              unsaved={dirty && !busy}
              onClick={() => void handleSave()}
            >
              <CheckIcon aria-hidden size={13} />
              {t("workspaces.dispatch.save")}
            </Button>
          </div>
        </div>
      ) : null}
    </section>
  );
}
