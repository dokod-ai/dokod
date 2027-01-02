import { useShortcuts } from "../../../shared/useShortcuts";
import { type CSSProperties, useEffect, useId, useMemo, useRef, useState } from "react";
import { useComposedInputValue } from "@dokod/ui-react-hooks";
import { Button } from "@dokod/ui-system/components/button";
import { RadioIndicator } from "@dokod/ui-system/components/radio-indicator";
import { Spinner } from "@dokod/ui-system/components/spinner";
import { Switch } from "@dokod/ui-system/components/switch";
import { WarningLinedIcon } from "@dokod/ui-system/icons/system-icons";
import { isImeKeyboardEvent } from "@dokod/ui-system/utils";
import { playUiSound } from "@dokod/ui-system/sound";
import { useSurfaceBootReady } from "../../../shared/useSurfaceBootReady";
import { useDokodI18n } from "../../../i18n";
import { SoftWrapText } from "@dokod/ui-system/components/soft-wrap-text";
import { MAX_AUTOMATION_PROMPT_LENGTH } from "../domain/models";
import { browserTimezone } from "../domain/schedule";
import { extractUnfilledTemplatePlaceholders } from "../domain/templates";
import { AutomationPromptEditor } from "./AutomationPromptEditor";
import { AutomationTriggerFields } from "./AutomationTriggerFields";
import { Problem, Timestamp, useAutomations } from "./shared";

function hasOpenFloatingLayer(): boolean {
  if (typeof document === "undefined") return false;
  return Boolean(
    document.querySelector(
      '[data-slot="popover-content"]:not([data-state="closed"]), ' +
        '[data-slot="select-content"]:not([data-state="closed"]), ' +
        '[data-slot="dropdown-menu-content"]:not([data-state="closed"]), ' +
        '[data-slot="dialog-content"]:not([data-state="closed"]), ' +
        '[data-slot="alert-dialog-content"]:not([data-state="closed"]), ' +
        '[data-slot="drawer-content"][data-modal="true"]:not([data-state="closed"]), ' +
        '[data-slot="command-list"], ' +
        '[role="listbox"], ' +
        '[role="menu"]',
    ),
  );
}

export function AutomationEditor({
  paused,
  discardConfirmOpen,
  onRequestDiscard,
}: {
  paused: boolean;
  discardConfirmOpen: boolean;
  onRequestDiscard: () => void;
}) {
  const { t } = useDokodI18n();
  const { state, service } = useAutomations();
  useSurfaceBootReady(true);
  const id = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const titleInputRef = useRef<HTMLInputElement>(null);
  const errorRef = useRef<HTMLDivElement>(null);
  const escapeBlockedInCaptureRef = useRef(false);
  const draft = state.draft!;
  const [titleTouched, setTitleTouched] = useState(false);
  const titleInput = useComposedInputValue({
    value: draft.title,
    onCommit: (nextTitle) => service.changeDraft({ title: nextTitle }),
  });
  const creating = !draft.id;
  const githubOnly =
    draft.triggers.length > 0 &&
    draft.triggers.every((entry) => entry.type === "github");

  const scheduleEntries = draft.triggers.filter((entry) => entry.type === "schedule");
  const cronZones = new Set(
    scheduleEntries
      .filter(
        (entry) =>
          entry.schedule.spec.kind !== "interval" &&
          entry.schedule.spec.kind !== "once",
      )
      .map((entry) => entry.schedule.timezone)
      .filter(Boolean),
  );
  const hasNonCronTime = scheduleEntries.some(
    (entry) =>
      entry.schedule.spec.kind === "interval" ||
      entry.schedule.spec.kind === "once",
  );
  const previewTimezone =
    cronZones.size === 1 && !hasNonCronTime
      ? (cronZones.values().next().value ?? browserTimezone())
      : browserTimezone();
  const showPreviewTimezone =
    cronZones.size > 1 || (cronZones.size === 1 && hasNonCronTime);
  const preview = state.preview;

  const titleError = useMemo(() => {
    const trimmed = draft.title.trim();
    if ([...trimmed].length > 120) {
      return t("automations.service.validation.titleTooLong");
    }
    if (/\p{Cc}/u.test(draft.title)) {
      return t("automations.service.validation.titleControlChars");
    }
    if (titleTouched && !trimmed) {
      return t("automations.service.validation.titleRequired");
    }
    return "";
  }, [draft.title, t, titleTouched]);

  const unfilledPlaceholders = useMemo(
    () => extractUnfilledTemplatePlaceholders(draft.prompt),
    [draft.prompt],
  );

  const promptFieldError = useMemo(() => {
    if ([...draft.prompt.trim()].length > MAX_AUTOMATION_PROMPT_LENGTH) {
      return t("automations.service.validation.promptTooLong");
    }
    if (state.attachments.some((a) => a.status !== "ready")) {
      return t("automations.service.validation.attachmentsPending");
    }
    if (state.attachments.length > 16) {
      return t("automations.service.validation.tooManyAttachments");
    }
    return "";
  }, [draft.prompt, state.attachments, t]);

  useEffect(() => {
    setTitleTouched(false);
    if (creating) {
      titleInputRef.current?.focus({ preventScroll: true });
    } else {
      headingRef.current?.focus({ preventScroll: true });
    }
  }, [draft.key, creating]);

  const shortcuts = useShortcuts();
  useEffect(() => {
    const handleCaptureKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      escapeBlockedInCaptureRef.current =
        isImeKeyboardEvent(event) ||
        discardConfirmOpen ||
        hasOpenFloatingLayer();
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        const blocked = escapeBlockedInCaptureRef.current;
        escapeBlockedInCaptureRef.current = false;
        if (blocked || event.defaultPrevented || isImeKeyboardEvent(event)) {
          return;
        }
        if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
        if (service.store.saving) return;
        event.preventDefault();
        if (service.isDraftDirty()) {
          onRequestDiscard();
        } else {
          service.closeEditor();
        }
        return;
      }
      if (isImeKeyboardEvent(event)) return;
      if (shortcuts.action(event) === "saveAutomation") {
        if (event.defaultPrevented || discardConfirmOpen || hasOpenFloatingLayer()) return;
        event.preventDefault();
        if (!service.store.saving && !service.store.saveBlocked) {
          void service.save();
        }
      }
    };
    window.addEventListener("keydown", handleCaptureKeyDown, true);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleCaptureKeyDown, true);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [shortcuts, discardConfirmOpen, onRequestDiscard, service]);

  useEffect(() => {
    if (!state.draftError) return;
    const reduce =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    errorRef.current?.scrollIntoView({
      behavior: reduce ? "auto" : "smooth",
      block: "nearest",
    });
  }, [state.draftError]);

  return (
    <section
      data-automation-v2
      aria-labelledby={`${id}-heading`}
      className="automation-editor-shell"
    >
      <h2
        id={`${id}-heading`}
        ref={headingRef}
        tabIndex={-1}
        className="sr-only outline-none"
      >
        {creating
          ? t("automations.editor.headingCreate")
          : t("automations.editor.headingEdit")}
      </h2>
      <div ref={errorRef}>
        <Problem message={state.draftError} />
      </div>
      <fieldset
        disabled={state.saving}
        className="automation-editor-grid"
        style={
          {
            "--automation-step1-accent": "var(--dokod-brand)",
          } as CSSProperties
        }
      >
        <div className="automation-editor-main">
          <div className="automation-editor-card">
            <div className="automation-editor-field">
              <label
                htmlFor={`${id}-title`}
                className="type-small-strong text-[var(--text-primary)]"
              >
                {t("automations.editor.nameAria")}
              </label>
              <input
                ref={titleInputRef}
                id={`${id}-title`}
                type="text"
                required
                maxLength={120}
                disabled={state.saving}
                aria-label={t("automations.editor.nameAria")}
                aria-invalid={titleError ? true : undefined}
                aria-describedby={titleError ? `${id}-title-error` : undefined}
                className="automation-editor-title-input"
                placeholder={t("automations.editor.namePlaceholder")}
                value={titleInput.value}
                onBlur={(event) => {
                  titleInput.onBlur(event);
                  setTitleTouched(true);
                }}
                onChange={titleInput.onChange}
                onCompositionStart={titleInput.onCompositionStart}
                onCompositionEnd={titleInput.onCompositionEnd}
              />
              {titleError ? (
                <p
                  id={`${id}-title-error`}
                  role="alert"
                  className="automation-field-error"
                >
                  {titleError}
                </p>
              ) : null}
            </div>
            <div className="automation-editor-divider" />
            <AutomationTriggerFields />
          </div>

          <section
            aria-labelledby={`${id}-then`}
            className="automation-editor-card"
            style={
              { "--automation-step-accent": "var(--dokod-brand)" } as CSSProperties
            }
          >
            <div className="automation-editor-step-head">
              <div className="automation-editor-step-title">
                <span className="automation-editor-step-badge" aria-hidden>
                  2
                </span>
                <h3 id={`${id}-then`} className="type-small-strong">
                  {t("automations.editor.stepThenTitle")}
                </h3>
              </div>
              <span className="type-meta text-[var(--text-secondary)]">
                {t("automations.editor.stepThenHint")}
              </span>
            </div>
            {unfilledPlaceholders.length > 0 ? (
              <div className="automation-placeholder-callout" role="status">
                <div className="flex items-start gap-2">
                  <WarningLinedIcon
                    size={14}
                    aria-hidden
                    className="mt-0.5 shrink-0 text-[var(--status-warning-strong)]"
                  />
                  <div className="grid gap-1.5 min-w-0">
                    <span className="type-meta font-medium text-[var(--status-warning-strong)]">
                      {t("automations.service.validation.unfilledPlaceholder")}
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {unfilledPlaceholders.map((token) => (
                        <code key={token} className="automation-placeholder-chip">
                          {token}
                        </code>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            ) : null}
            <div data-schedule-composer className="automation-prompt-bar">
              <AutomationPromptEditor key={draft.key} />
            </div>
            {promptFieldError ? (
              <p role="alert" className="automation-field-error">
                {promptFieldError}
              </p>
            ) : null}
          </section>
        </div>

        <aside
          className="automation-editor-aside automation-editor-card"
          aria-labelledby={`${id}-execution-settings`}
        >
          <h3
            id={`${id}-execution-settings`}
            className="type-small-strong text-[var(--text-primary)]"
          >
            {t("automations.editor.settingsTitle")}
          </h3>

          <div
            role="radiogroup"
            aria-labelledby={`${id}-execution-settings`}
            className="automation-mode-group"
          >
            {(["main", "project"] as const).map((mode) => {
              const selected = draft.executionMode === mode;
              return (
                <label
                  key={mode}
                  className="automation-mode-card"
                  data-selected={selected || undefined}
                >
                  <input
                    type="radio"
                    className="sr-only"
                    name={`${id}-execution-mode`}
                    checked={selected}
                    disabled={state.saving}
                    onChange={() => {
                      playUiSound("detent");
                      service.changeDraft({ executionMode: mode });
                    }}
                  />
                  <RadioIndicator
                    checked={selected}
                    disabled={state.saving}
                    className="mt-0.5"
                  />
                  <span className="grid min-w-0 flex-1 gap-0.5">
                    <span className="type-small-strong text-[var(--text-primary)]">
                      {mode === "main"
                        ? t("automations.editor.mainConversation")
                        : t("automations.editor.independentProject")}
                    </span>
                    <span className="type-meta text-[var(--text-secondary)]">
                      {mode === "main"
                        ? t("automations.editor.mainConversationDesc")
                        : t("automations.editor.independentProjectDesc")}
                    </span>
                  </span>
                </label>
              );
            })}
          </div>

          <label className="automation-editor-inbox">
            <span className="type-small text-[var(--text-primary)]">
              {t("automations.editor.publishToInboxTitle")}
            </span>
            <Switch
              size="compact"
              checked={draft.publishToInbox}
              onCheckedChange={(publishToInbox) =>
                service.changeDraft({ publishToInbox })
              }
            />
            <span className="col-span-full type-meta text-pretty text-[var(--text-secondary)]">
              {t("automations.editor.publishToInboxDesc")}
            </span>
          </label>

          <div className="automation-editor-next-runs" role="status">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
              <span className="type-small-strong text-[var(--text-primary)]">
                {paused
                  ? t("automations.editor.pausedPreview")
                  : t("automations.detail.nextRunLabel")}
              </span>
              {showPreviewTimezone && preview.times.length > 0 ? (
                <span className="type-meta font-mono text-balance">
                  <SoftWrapText text={previewTimezone} />
                </span>
              ) : null}
            </div>
            {preview.loading ? (
              <div className="flex items-center gap-2 type-meta">
                <Spinner size={14} />
                <span>{t("automations.trigger.calculatingNextRuns")}</span>
              </div>
            ) : preview.error ? (
              <div className="flex flex-wrap items-center gap-2 type-meta">
                <span>{t(preview.error)}</span>
                <Button
                  type="button"
                  variant="link"
                  size="sm"
                  className="h-auto p-0"
                  onClick={() => void service.preview()}
                >
                  {t("automations.trigger.recalculate")}
                </Button>
              </div>
            ) : preview.times.length > 0 ? (
              <ol className="automation-editor-schedule type-small tabular-nums">
                {preview.times.map((time) => (
                  <li key={time}>
                    <Timestamp value={time} timezone={previewTimezone} full />
                  </li>
                ))}
              </ol>
            ) : (
              <p className="type-meta">
                {githubOnly
                  ? t("automations.detail.waitingForGitHubEvents")
                  : t("automations.detail.noUpcomingRuns")}
              </p>
            )}
          </div>
        </aside>
      </fieldset>
    </section>
  );
}
