import {
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import { useSnapshot } from "valtio";
import { useService } from "@dokod/infra/di";
import { Button } from "@dokod/ui-system/components/button";
import { ConfirmationDialog } from "@dokod/ui-system/components/confirmation-dialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@dokod/ui-system/components/dialog";
import { Input } from "@dokod/ui-system/components/input";
import { RadioIndicator } from "@dokod/ui-system/components/radio-indicator";
import { Separator } from "@dokod/ui-system/components/separator";
import { Skeleton } from "@dokod/ui-system/components/skeleton";
import { toast } from "@dokod/ui-system/components/sonner";
import { Textarea } from "@dokod/ui-system/components/textarea";
import { QuickTooltip } from "@dokod/ui-system/components/tooltip";
import { AddIcon, CheckIcon, ChevronDownIcon } from "@dokod/ui-system/icons/system-icons";
import { playUiSound } from "@dokod/ui-system/sound";
import { cn, preventImeSubmit } from "@dokod/ui-system/utils";
import { useDokodI18n } from "../../../i18n";
import {
  IAssistantPersonas,
  type AssistantCustomPersona,
  type AssistantPersonaPreset,
} from "../contract";
import { personaExamplePrompt, personaExampleReply } from "../domain/personaExamples";
import {
  MAX_CUSTOM_PERSONAS,
  MAX_PERSONA_NAME_RUNES,
  MAX_PERSONA_PROMPT_RUNES,
  personaPromptPreview,
  validateCustomPersonaDraft,
  type PersonaFieldError,
} from "../domain/personas";
import { personaPresetText } from "../domain/personaPresetText";
import { PersonaSettingsIcon } from "./PersonaSettingsIcon";

interface PersonaDraft {
  readonly name: string;
  readonly prompt: string;
}

/** The name a changed official preset is saved under. */
function presetCopyName(name: string, suffix: string): string {
  const separator = suffix.startsWith("（") ? "" : " ";
  return Array.from(`${name}${separator}${suffix}`).slice(0, MAX_PERSONA_NAME_RUNES).join("").trim();
}

function PersonaListSkeleton() {
  return (
    <div aria-busy="true">
      {Array.from({ length: 6 }, (_, index) => (
        <div key={index} className="flex items-start gap-3 py-3">
          <Skeleton className="size-10 shrink-0 rounded-[var(--radius-card)]" />
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <Skeleton className="h-3.5 w-1/3" />
            <Skeleton className="h-3.5 w-4/5" />
          </div>
        </div>
      ))}
    </div>
  );
}

function fieldErrorText(
  error: PersonaFieldError | null,
  t: (key: string, params?: Record<string, string | number>) => string,
  maxRunes: number,
): string {
  if (!error) return "";
  if (error === "required") return t("assistant.personas.validation.required");
  if (error === "tooLong") return t("assistant.personas.validation.tooLong", { max: maxRunes });
  return t("assistant.personas.validation.invalidControl");
}

/**
 * One persona. Choosing a reply only previews it; the Edit button opens its prompt without
 * previewing. A draft survives collapsing the editor and is dropped on cancel or save.
 */
function PersonaChoice({
  id,
  testId,
  name,
  description,
  example,
  preview,
  prompt,
  current,
  selected,
  tabbable,
  expanded,
  saving,
  saveHint,
  saveNote,
  saveBlocked,
  onSelect,
  onToggleExpanded,
  onSave,
  onDelete,
  onPoint,
}: {
  readonly id: string;
  readonly testId: string;
  readonly name: string;
  readonly description?: string;
  /** This persona's written answer to the shared example question. */
  readonly example?: string;
  readonly preview?: string;
  readonly prompt: string;
  /** In use now, as last confirmed by the server. */
  readonly current: boolean;
  /** Chosen in the list. It differs from `current` while another persona is previewed. */
  readonly selected: boolean;
  /** The one choice that Tab reaches; arrow keys reach the others. */
  readonly tabbable: boolean;
  readonly expanded: boolean;
  readonly saving: boolean;
  readonly saveHint?: string;
  readonly saveNote?: string;
  readonly saveBlocked?: boolean;
  readonly onSelect: () => void;
  readonly onToggleExpanded: () => void;
  readonly onSave: (draft: PersonaDraft) => Promise<boolean>;
  /** Only custom personas can be renamed and deleted. */
  readonly onDelete?: () => void;
  /** The choice is pointed at, or its choice has keyboard focus. */
  readonly onPoint?: (pointed: boolean) => void;
}) {
  const { t } = useDokodI18n();
  const [draft, setDraft] = useState<PersonaDraft | null>(null);
  const value = draft ?? { name, prompt };
  const dirty =
    (onDelete !== undefined && value.name.trim() !== name.trim()) || value.prompt.trim() !== prompt.trim();
  const validation = validateCustomPersonaDraft(value);
  const invalidText =
    fieldErrorText(validation.nameError, t, MAX_PERSONA_NAME_RUNES) ||
    fieldErrorText(validation.promptError, t, MAX_PERSONA_PROMPT_RUNES);
  const canSave = dirty && validation.valid && !saving && !saveBlocked;
  const promptRef = useRef<HTMLTextAreaElement>(null);
  const labelId = useId();
  const editLabel = t("common.actions.edit");
  const collapseLabel = t("common.actions.collapse");
  // Official presets are cards; custom personas stay rows.
  const official = onDelete === undefined;
  const dirtyStatus = dirty && !expanded ? (
    <span id={`${labelId}-dirty`} className="type-small text-[var(--state-warning)]">
      {t("assistant.taskPreference.statusDirty")}
    </span>
  ) : null;

  // Focus only an open editor. Reveal its actions too when the draft first changes.
  useEffect(() => {
    if (expanded) promptRef.current?.focus({ preventScroll: true });
  }, [expanded]);
  useEffect(() => {
    if (expanded) promptRef.current?.form?.scrollIntoView?.({ block: "nearest" });
  }, [expanded, dirty, invalidText]);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (canSave && (await onSave(value))) {
      setDraft(null);
      if (onDelete && document.activeElement === document.body) promptRef.current?.focus();
    }
  };

  return (
    <div
      data-testid={testId}
      data-selected={selected ? "true" : "false"}
      data-current={current}
      className="dokod-persona-entry group/persona"
      onPointerEnter={onPoint && (() => onPoint(true))}
      onPointerLeave={onPoint && (() => onPoint(false))}
    >
      <div className="dokod-persona-message">
        <button
          type="button"
          role="radio"
          aria-checked={selected}
          aria-labelledby={`${labelId}-name`}
          aria-describedby={[
            current && `${labelId}-current`,
            dirty && !expanded && `${labelId}-dirty`,
            description && `${labelId}-description`,
            (example || (!expanded && preview)) && `${labelId}-about`,
          ].filter(Boolean).join(" ") || undefined}
          tabIndex={tabbable ? 0 : -1}
          data-testid={`persona-radio-${id}`}
          onClick={onSelect}
          onFocus={onPoint && ((event) => event.currentTarget.matches(":focus-visible") && onPoint(true))}
          onBlur={onPoint && (() => onPoint(false))}
          className="dokod-persona-choice"
        >
          <PersonaSettingsIcon personaId={id} size={official ? 36 : 40} />
          <span className="dokod-persona-speech">
            <span className="dokod-persona-byline">
              <span className="inline-flex flex-wrap items-baseline gap-x-2">
                <span id={`${labelId}-name`} className="font-semibold text-[var(--text-primary)]">{name}</span>
                {current ? (
                  <span id={`${labelId}-current`} className="dokod-persona-confirmed" data-testid={`persona-in-use-${id}`}>
                    {official ? null : <CheckIcon aria-hidden size={13} />}
                    {t("assistant.personas.currentBadge")}
                  </span>
                ) : null}
                {official ? dirtyStatus : null}
              </span>
              {official ? null : dirtyStatus}
              {description ? <span id={`${labelId}-description`} className="type-small">{description}</span> : null}
            </span>
            {example ? <span id={`${labelId}-about`} className="dokod-persona-answer">{example}</span> : null}
            {expanded || !preview ? null : <span id={`${labelId}-about`} className="whitespace-pre-wrap">{preview}</span>}
          </span>
          {official ? <RadioIndicator checked={selected} /> : null}
        </button>
        <div className="dokod-persona-edit">
          <Button
            type="button"
            variant={official ? "outline" : "ghost"}
            size="xs"
            aria-expanded={expanded}
            aria-label={`${expanded ? collapseLabel : editLabel} ${name}`}
            data-visible={selected || expanded || dirty ? "true" : undefined}
            data-testid={`persona-edit-${id}`}
            tabIndex={selected || expanded ? 0 : -1}
            onClick={onToggleExpanded}
            className="opacity-0 group-hover/persona:opacity-100 group-has-[:focus-visible]/persona:opacity-100 data-[visible=true]:opacity-100 [@media(hover:none)]:opacity-100"
          >
            {/* Both labels share one cell, so the button keeps its width when they swap. */}
            <span className="grid justify-items-center [&>span]:col-start-1 [&>span]:row-start-1">
              <span className={expanded ? "invisible" : undefined}>{editLabel}</span>
              <span className={expanded ? undefined : "invisible"}>{collapseLabel}</span>
            </span>
          </Button>
        </div>
      </div>

      <div hidden={!expanded} className="dokod-persona-editor">
        <form
          className="dokod-persona-form flex flex-col gap-2"
          data-testid={`persona-editor-${id}`}
          onKeyDown={preventImeSubmit}
          onSubmit={(event) => void handleSubmit(event)}
          noValidate
        >
          {onDelete ? (
            <Input
              aria-label={t("assistant.personas.fields.nameLabel")}
              value={value.name}
              placeholder={t("assistant.personas.fields.namePlaceholder")}
              onChange={(event) => setDraft({ ...value, name: event.target.value })}
              disabled={saving}
              data-testid={`persona-name-${id}`}
            />
          ) : null}
          <Textarea
            ref={promptRef}
            aria-label={t("assistant.personas.fields.promptLabel")}
            value={value.prompt}
            placeholder={t("assistant.personas.fields.promptPlaceholder")}
            onChange={(event) => setDraft({ ...value, prompt: event.target.value })}
            disabled={saving}
            className="field-sizing-content max-h-60 min-h-24 resize-none overflow-y-auto"
            data-testid={`persona-prompt-${id}`}
          />
          {dirty && invalidText ? (
            <p role="alert" className="m-0 text-[12px] text-[var(--state-danger)]">
              {invalidText}
            </p>
          ) : null}
          {dirty && saveNote ? (
            <p className="m-0 type-small text-[var(--text-secondary)]">{saveNote}</p>
          ) : null}
          {onDelete || dirty ? (
            <div className="flex flex-wrap items-center justify-end gap-2">
              {onDelete ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  className="-ml-1.5"
                  disabled={saving}
                  onClick={onDelete}
                  data-testid={`persona-delete-${id}`}
                >
                  {t("assistant.personas.deleteAction")}
                </Button>
              ) : null}
              {dirty ? (
                <>
                  <span className="min-w-0 flex-[1_1_160px] type-small text-[var(--text-secondary)]">
                    {saveHint}
                  </span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    disabled={saving}
                    onClick={() => {
                      setDraft(null);
                      promptRef.current?.focus({ preventScroll: true });
                    }}
                    data-testid={`persona-cancel-${id}`}
                  >
                    {t("assistant.documents.cancel")}
                  </Button>
                  <Button
                    type="submit"
                    size="xs"
                    disabled={!canSave}
                    data-testid={`persona-save-${id}`}
                  >
                    {t("assistant.documents.save")}
                  </Button>
                </>
              ) : null}
            </div>
          ) : null}
        </form>
      </div>
    </div>
  );
}

/**
 * Names the previewed persona and applies it. The bar follows the list while scrolling, and its
 * status line stays mounted so that screen readers hear each change.
 */
function PersonaPreviewBar({
  personaId,
  targetName,
  status,
  error,
  applying,
  retrying,
  actionable,
  onCancel,
  onApply,
}: {
  readonly personaId: string;
  readonly targetName: string;
  readonly status: string;
  readonly error: string;
  readonly applying: boolean;
  readonly retrying: boolean;
  readonly actionable: boolean;
  readonly onCancel: () => void;
  readonly onApply: () => void;
}) {
  const { t } = useDokodI18n();
  const visible = Boolean(status || error);
  const applyLabel = retrying ? t("assistant.settings.retry") : t("assistant.personas.preview.apply");
  // aria-disabled, unlike disabled, keeps keyboard focus here while the switch is being saved.
  const waitingClass = "aria-disabled:cursor-default aria-disabled:opacity-50";
  const barRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const bar = barRef.current;
    const pane = bar?.closest<HTMLElement>(".dokod-assistant-settings-pane-body");
    if (!visible || !bar || !pane || typeof ResizeObserver === "undefined") return;
    const update = () => {
      pane.style.setProperty("--persona-preview-height", `${bar.offsetHeight}px`);
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(bar);
    return () => {
      observer.disconnect();
      pane.style.removeProperty("--persona-preview-height");
    };
  }, [visible]);
  return (
    <div
      ref={barRef}
      data-testid="persona-preview-bar"
      data-visible={visible ? "true" : "false"}
      className={cn(
        "flex flex-wrap items-center gap-x-3 gap-y-2",
        visible &&
          "sticky bottom-0 z-[2] mt-4 border-t border-[var(--border-1)] bg-[var(--popover)] py-2",
      )}
    >
      {/* A failure for a persona other than the one previewed below gets its own row. */}
      {error && !retrying ? (
        <p
          role="alert"
          className="m-0 basis-full border-b border-[var(--border-1)] pb-2 text-[12.5px] leading-[18px] text-[var(--state-danger)] [overflow-wrap:anywhere]"
          data-testid="persona-apply-error"
        >
          {error}
        </p>
      ) : null}
      {visible ? <PersonaSettingsIcon personaId={personaId} size={28} /> : null}
      <div className="min-w-0 flex-[1_1_200px] text-[12.5px] leading-[18px] [overflow-wrap:anywhere]">
        <p role="status" className="m-0 text-[var(--text-primary)]" data-testid="persona-preview-status">
          {status}
        </p>
        {error && retrying ? (
          <p role="alert" className="m-0 text-[var(--state-danger)]" data-testid="persona-apply-error">
            {error}
          </p>
        ) : null}
      </div>
      {visible && actionable ? (
        <div className="ml-auto flex shrink-0 items-center gap-2">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-disabled={applying}
            className={waitingClass}
            onClick={applying ? undefined : onCancel}
            data-testid="persona-preview-cancel"
          >
            {t("assistant.documents.cancel")}
          </Button>
          <Button
            type="button"
            size="sm"
            aria-disabled={applying}
            aria-label={`${applyLabel} ${targetName}`}
            className={waitingClass}
            onClick={applying ? undefined : onApply}
            data-testid="persona-apply"
          >
            {applyLabel}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

/**
 * The persona part of the identity area: a summary of the current persona that opens the list.
 * `requested` means a persona link opened settings, so the list starts open and focused.
 */
export function PersonaSettingsDisclosure({ requested, onPointPreset, portrait, identity }: {
  readonly portrait?: ReactNode;
  readonly identity?: ReactNode;
  readonly requested: boolean;
  readonly onPointPreset?: (personaId: string) => void;
}) {
  const { t, locale } = useDokodI18n();
  const state = useSnapshot(useService(IAssistantPersonas).store);
  const [open, setOpen] = useState(requested);
  // The list mounts on first use, then stays so that collapsing keeps unsaved edits.
  const [opened, setOpened] = useState(requested);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const id = useId();
  const { activePersonaId, presets, customPersonas } = state.data;
  const active = presets.find((item) => item.id === activePersonaId);
  const preset = active && personaPresetText(active, locale);
  const name = preset?.name ?? customPersonas.find((item) => item.id === activePersonaId)?.name;
  const loadError = state.loaded ? "" : state.error;

  useEffect(() => {
    if (!requested) return;
    setOpen(true);
    setOpened(true);
    // Runs after the dialog has placed its own opening focus.
    const frame = requestAnimationFrame(() => triggerRef.current?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(frame);
  }, [requested]);

  return (
    <div data-testid="persona-disclosure" className="dokod-persona">
      <div className="dokod-persona-profile">
        {portrait}
        <h3 className="m-0 min-w-0">
          <button
            ref={triggerRef}
            type="button"
            aria-expanded={open}
            aria-controls={`${id}-panel`}
            aria-labelledby={`${id}-title ${id}-name`}
            aria-describedby={`${id}-about`}
            data-testid="persona-disclosure-trigger"
            className="dokod-persona-disclosure"
            onClick={() => {
              setOpen(!open);
              setOpened(true);
            }}
          >
            <span className="dokod-persona-summary">
              <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                {identity}
                <span
                  id={`${id}-name`}
                  className="dokod-persona-active-name"
                  data-persona={activePersonaId}
                  data-testid="persona-current-name"
                >
                  {name}
                </span>
              </span>
              <span id={`${id}-about`} className="type-small text-[var(--text-secondary)]">
                {loadError || preset?.description || t("assistant.settings.settingsDialog.descriptions.persona")}
              </span>
            </span>
            <span className="dokod-persona-browse">
              <PersonaSettingsIcon personaId={activePersonaId} size={22} />
              <span id={`${id}-title`}>{t("assistant.settings.tabs.persona")}</span>
              <ChevronDownIcon aria-hidden size={14} />
            </span>
          </button>
        </h3>
      </div>
      <div
        id={`${id}-panel`}
        className="dokod-reveal-grid dokod-persona-reveal"
        data-open={open}
        aria-hidden={!open}
        inert={!open}
      >
        <div className="dokod-reveal-clip">
          {opened ? (
            <PersonaSettingsSection onPointPreset={onPointPreset} />
          ) : null}
        </div>
      </div>
    </div>
  );
}

export function PersonaSettingsSection({ onPointPreset }: {
  /** The official persona pointed at, or "" when none is. */
  readonly onPointPreset?: (personaId: string) => void;
} = {}) {
  const { t, locale } = useDokodI18n();
  const personasService = useService(IAssistantPersonas);
  const state = useSnapshot(personasService.store);

  const [expandedId, setExpandedId] = useState<string>("");
  const [editor, setEditor] = useState<PersonaDraft | null>(null);
  const [editorError, setEditorError] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [deletingTarget, setDeletingTarget] = useState<AssistantCustomPersona | null>(null);
  const [draftId, setDraftId] = useState("");
  const [appliedId, setAppliedId] = useState("");
  const [failure, setFailure] = useState<{ readonly id: string; readonly message: string; readonly uncertain?: boolean } | null>(null);
  const [focusRequest, setFocusRequest] = useState(0);
  const choicesRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!personasService.store.loaded && !personasService.store.loading) {
      void personasService.refresh();
    }
  }, [personasService]);

  useEffect(() => () => onPointPreset?.(""), [onPointPreset]);

  const activeId = state.data.activePersonaId;
  const presets = state.data.presets;
  const customPersonas = state.data.customPersonas;
  const customLimitReached = customPersonas.length >= MAX_CUSTOM_PERSONAS;

  const personaName = (id: string) => {
    const preset = presets.find((item) => item.id === id);
    if (preset) return personaPresetText(preset, locale).name;
    return customPersonas.find((item) => item.id === id)?.name ?? "";
  };
  const applyingId = state.selectingId;
  const previewId = draftId !== activeId && personaName(draftId) ? draftId : "";
  const selectedId = previewId || activeId;
  const tabbableId = personaName(selectedId) ? selectedId : (presets[0] ?? customPersonas[0])?.id;
  const failed = failure && failure.id !== activeId && personaName(failure.id) ? failure : null;
  // A failed switch can still be retried after going back to the current persona.
  const targetId = previewId || failed?.id || "";

  let previewStatus = "";
  if (applyingId) {
    previewStatus = t("assistant.personas.preview.applying", { name: personaName(applyingId) });
  } else if (previewId && previewId !== failed?.id) {
    previewStatus = t("assistant.personas.preview.draft", { name: personaName(previewId) });
  } else if (appliedId && appliedId === activeId) {
    previewStatus = t("assistant.personas.preview.applied", { name: personaName(appliedId) });
  }
  let applyError = "";
  if (failed && !applyingId) {
    applyError = t(failed.uncertain ? "assistant.personas.preview.uncertain" : "assistant.personas.preview.failed", {
      name: personaName(failed.id),
      current: personaName(activeId),
    });
    if (!failed.uncertain && failed.message) {
      applyError += ` ${failed.message}`;
    }
  }

  // The sticky actions take up space on first selection. Keep a reply near the
  // bottom of the pane in view, without repositioning replies already in view.
  useEffect(() => {
    if (!previewId) return;
    const frame = requestAnimationFrame(() => {
      const choice = choicesRef.current?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]');
      choice?.scrollIntoView?.({ block: "nearest" });
    });
    return () => cancelAnimationFrame(frame);
  }, [previewId]);

  /** Restore focus only if the previous control disappeared during the action. */
  const restoreFocus = () => setFocusRequest((count) => count + 1);
  // After the commit, so a control that the action removed has already lost focus.
  useEffect(() => {
    if (!focusRequest) return;
    const active = document.activeElement;
    if (active && active !== document.body && !active.matches('[role="dialog"]') && !active.closest("[hidden]")) return;
    const choice = choicesRef.current?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]');
    choice?.focus({ preventScroll: true });
    choice?.scrollIntoView?.({ block: "nearest" });
  }, [focusRequest]);

  /** Only previews: doko keeps its current persona until Apply. */
  const handlePreview = (personaId: string) => {
    if (personaId === selectedId && !expandedId) return;
    playUiSound("tick");
    setExpandedId("");
    setDraftId(personaId);
    setFailure(null);
    setAppliedId("");
  };

  const handleApply = async (personaId: string) => {
    if (!personaId || personasService.store.selectingId) return;
    playUiSound("tick");
    setFailure(null);
    setAppliedId("");
    const result = await personasService.select(personaId);
    if (result.ok) {
      setAppliedId(personaId);
      setDraftId((id) => (id === personaId ? "" : id));
      restoreFocus();
    } else if (result.error) {
      const message = result.error === t("assistant.personas.errors.selectFailed") ? "" : result.error;
      setFailure({ id: personaId, message, uncertain: result.uncertain });
    }
  };

  const handleCancelPreview = () => {
    setDraftId("");
    setFailure(null);
    restoreFocus();
  };

  const handleChoiceKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const forward = event.key === "ArrowDown" || event.key === "ArrowRight";
    if (!forward && event.key !== "ArrowUp" && event.key !== "ArrowLeft") return;
    const choices = [...event.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]')];
    const index = choices.indexOf(event.target as HTMLElement);
    if (index < 0) return;
    event.preventDefault();
    const next = choices[(index + (forward ? 1 : -1) + choices.length) % choices.length]!;
    next.focus();
    next.click();
  };

  const openCreateEditor = () => {
    if (customLimitReached) {
      toast.error(t("assistant.personas.errors.limitReached", { max: MAX_CUSTOM_PERSONAS }));
      return;
    }
    playUiSound("tick");
    setEditor({ name: "", prompt: "" });
    setEditorError("");
    setSubmitted(false);
  };

  const validation = editor ? validateCustomPersonaDraft(editor) : null;

  const handleSaveEditor = async (event: FormEvent) => {
    event.preventDefault();
    if (!editor || !validation) return;
    setSubmitted(true);
    if (!validation.valid) return;
    setEditorError("");
    const result = await personasService.saveCustom(editor);
    if (!result.ok) {
      setEditorError(result.error || t("assistant.personas.errors.saveFailed"));
      return;
    }
    toast.success(t("assistant.personas.toasts.created"));
    setEditor(null);
  };

  const handleSaveCustom = async (id: string, draft: PersonaDraft) => {
    const result = await personasService.saveCustom({ id, ...draft });
    if (!result.ok) {
      toast.error(result.error || t("assistant.personas.errors.saveFailed"));
      return false;
    }
    toast.success(t("assistant.personas.toasts.updated"));
    return true;
  };

  // Presets are read-only, so an edited preset becomes a new custom persona. It
  // replaces the preset only where the preset was in use and still is after saving.
  const handleSavePreset = async (preset: AssistantPersonaPreset, prompt: string) => {
    const { activePersonaId, customPersonas: before } = personasService.store.data;
    const knownIds = new Set(before.map((item) => item.id));
    const result = await personasService.saveCustom({
      name: presetCopyName(preset.name, t("assistant.personas.duplicateNameSuffix")),
      prompt,
    });
    if (!result.ok) {
      toast.error(result.error || t("assistant.personas.errors.saveFailed"));
      return false;
    }
    toast.success(t("assistant.personas.toasts.created"));
    const created = personasService.store.data.customPersonas.find(
      (item) => !knownIds.has(item.id),
    );
    if (created) {
      // Keep an explicit preview attached to the edited copy, without applying it.
      const wasPreviewed = previewId === preset.id;
      setExpandedId((current) => (current === preset.id ? (wasPreviewed ? "" : created.id) : current));
      if (wasPreviewed) {
        setDraftId((id) => (id === preset.id ? created.id : id));
        setFailure((error) => error?.id === preset.id ? null : error);
        restoreFocus();
      }
      if (
        activePersonaId === preset.id &&
        personasService.store.data.activePersonaId === preset.id
      ) {
        await handleApply(created.id);
      }
    }
    return true;
  };

  const handleConfirmDelete = async () => {
    if (!deletingTarget) return;
    const target = deletingTarget;
    setDeletingTarget(null);
    const result = await personasService.deleteCustom(target.id);
    if (!result.ok) {
      toast.error(result.error || t("assistant.personas.errors.deleteFailed"));
      return;
    }
    if (expandedId === target.id) {
      setExpandedId("");
    }
    toast.success(t("assistant.personas.toasts.deleted"));
  };

  if (!state.loaded && state.loading) {
    return <PersonaListSkeleton />;
  }

  if (!state.loaded && state.error) {
    return (
      <div className="flex items-center justify-between gap-3" data-testid="persona-load-error">
        <p role="alert" className="m-0 text-[12.5px] text-[var(--state-danger)]">
          {state.error}
        </p>
        <Button
          type="button"
          variant="outline"
          size="xs"
          onClick={() => void personasService.refresh()}
        >
          {t("assistant.settings.retry")}
        </Button>
      </div>
    );
  }

  return (
    <div className="@container" data-testid="persona-settings-section">
      <div
        ref={choicesRef}
        role="radiogroup"
        aria-label={t("assistant.settings.tabs.persona")}
        className="flex flex-col gap-4"
        onKeyDown={handleChoiceKeyDown}
      >
        <section data-testid="persona-presets-section" className="dokod-persona-dialogue">
          <div className="dokod-persona-intro">
            <h4 className="m-0 type-body-strong">{t("assistant.personas.presetsTitle")}</h4>
            <p className="dokod-persona-question" data-testid="persona-example-prompt">
              <span className="font-semibold text-[var(--text-primary)]">{t("assistant.personas.exampleLabel")}</span>
              <span>{personaExamplePrompt(locale)}</span>
            </p>
          </div>
          <div className="dokod-persona-cards">
            {presets.map(preset => (
              <PersonaChoice
                key={preset.id}
                id={preset.id}
                testId={`persona-preset-${preset.id}`}
                {...personaPresetText(preset, locale)}
                example={personaExampleReply(preset.id, locale)}
                prompt={preset.prompt}
                current={activeId === preset.id}
                selected={selectedId === preset.id}
                tabbable={tabbableId === preset.id}
                expanded={expandedId === preset.id}
                onSelect={() => handlePreview(preset.id)}
                onToggleExpanded={() => setExpandedId(expandedId === preset.id ? "" : preset.id)}
                saving={state.saving}
                saveHint={
                  customLimitReached
                    ? t("assistant.personas.errors.limitReached", { max: MAX_CUSTOM_PERSONAS })
                    : t("assistant.personas.presetSaveHint")
                }
                saveNote={t("assistant.personas.customCatNote")}
                saveBlocked={customLimitReached}
                onSave={(draft) => handleSavePreset(preset, draft.prompt)}
                onPoint={(pointed) => onPointPreset?.(pointed ? preset.id : "")}
              />
            ))}
          </div>
        </section>

        <Separator />

        <section className="flex flex-col gap-2.5" data-testid="persona-custom-section">
          <div className="flex items-center justify-between gap-2">
            <h4 className="m-0 flex min-w-0 items-baseline gap-2 type-body-strong text-[var(--text-primary)]">
              <span className="min-w-0">{t("assistant.personas.customTitle")}</span>
              <span className="shrink-0 text-[12px] font-normal text-[var(--text-tertiary)] tabular-nums">
                {customPersonas.length} / {MAX_CUSTOM_PERSONAS}
              </span>
            </h4>

            <QuickTooltip
              label={
                customLimitReached
                  ? t("assistant.personas.errors.limitReached", { max: MAX_CUSTOM_PERSONAS })
                  : t("assistant.personas.createAction")
              }
            >
              <Button
                type="button"
                variant="ghost"
                size="xs"
                className="-mr-1.5 shrink-0"
                disabled={customLimitReached}
                onClick={openCreateEditor}
                data-testid="persona-create-button"
              >
                <AddIcon aria-hidden size={13} />
                <span>{t("assistant.personas.createAction")}</span>
              </Button>
            </QuickTooltip>
          </div>

          <p className="m-0 type-small text-[var(--text-secondary)]">
            {t("assistant.personas.customCatNote")}
          </p>
          {customPersonas.length === 0 ? (
            <p
              className="m-0 type-small text-[var(--text-secondary)]"
              data-testid="persona-custom-empty"
            >
              {t("assistant.personas.emptyCustomDescription")}
            </p>
          ) : (
            <div className="dokod-persona-replies">
              {customPersonas.map(custom => (
                <PersonaChoice
                  key={custom.id}
                  id={custom.id}
                  testId={`persona-custom-${custom.id}`}
                  name={custom.name}
                  preview={personaPromptPreview(custom.prompt)}
                  prompt={custom.prompt}
                  current={activeId === custom.id}
                  selected={selectedId === custom.id}
                  tabbable={tabbableId === custom.id}
                  expanded={expandedId === custom.id}
                  onSelect={() => handlePreview(custom.id)}
                  onToggleExpanded={() => setExpandedId(expandedId === custom.id ? "" : custom.id)}
                  saving={state.saving}
                  onSave={(draft) => handleSaveCustom(custom.id, draft)}
                  onDelete={() => setDeletingTarget(custom)}
                />
              ))}
            </div>
          )}
        </section>
      </div>

      <PersonaPreviewBar
        personaId={applyingId || targetId || appliedId}
        targetName={personaName(applyingId || targetId)}
        status={expandedId && !applyingId && !failed ? "" : previewStatus}
        error={applyError}
        applying={applyingId !== ""}
        retrying={failed !== null && failed.id === targetId}
        actionable={applyingId !== "" || targetId !== ""}
        onCancel={handleCancelPreview}
        onApply={() => void handleApply(targetId)}
      />

      <Dialog
        open={editor !== null}
        onOpenChange={(nextOpen) => {
          if (!nextOpen && !state.saving) {
            setEditor(null);
            setEditorError("");
          }
        }}
      >
        <DialogContent
          layer="nested"
          closeLabel={t("settings.closeLabel")}
          className="flex max-h-[min(86dvh,680px)] flex-col overflow-hidden sm:max-w-[540px]"
          data-testid="persona-editor-dialog"
        >
          <DialogHeader className="shrink-0">
            <DialogTitle>
              {t("assistant.personas.editor.createTitle")}
            </DialogTitle>
            <DialogDescription>
              {t("assistant.personas.editor.description")} {t("assistant.personas.customCatNote")}
            </DialogDescription>
          </DialogHeader>

          {editor && validation ? (
            <form
              className="flex min-h-0 flex-1 flex-col gap-4"
              onKeyDown={preventImeSubmit}
              onSubmit={(event) => void handleSaveEditor(event)}
              noValidate
            >
              <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-0.5 py-0.5">
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="persona-name-input"
                    className="text-[12.5px] font-medium text-[var(--text-primary)]"
                  >
                    {t("assistant.personas.fields.nameLabel")}
                  </label>
                  <span
                    className={`text-[11px] tabular-nums ${
                      validation.nameRunes > MAX_PERSONA_NAME_RUNES
                        ? "text-[var(--state-danger)]"
                        : "text-[var(--text-tertiary)]"
                    }`}
                    data-testid="persona-name-counter"
                  >
                    {validation.nameRunes} / {MAX_PERSONA_NAME_RUNES}
                  </span>
                </div>
                <Input
                  id="persona-name-input"
                  value={editor.name}
                  placeholder={t("assistant.personas.fields.namePlaceholder")}
                  onChange={(event) =>
                    setEditor((prev) => (prev ? { ...prev, name: event.target.value } : prev))
                  }
                  disabled={state.saving}
                  data-testid="persona-name-input"
                />
                {submitted && validation.nameError ? (
                  <p role="alert" className="m-0 text-[11.5px] text-[var(--state-danger)]">
                    {fieldErrorText(validation.nameError, t, MAX_PERSONA_NAME_RUNES)}
                  </p>
                ) : null}
              </div>

              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="persona-prompt-input"
                    className="text-[12.5px] font-medium text-[var(--text-primary)]"
                  >
                    {t("assistant.personas.fields.promptLabel")}
                  </label>
                  <span
                    className={`text-[11px] tabular-nums ${
                      validation.promptRunes > MAX_PERSONA_PROMPT_RUNES
                        ? "text-[var(--state-danger)]"
                        : "text-[var(--text-tertiary)]"
                    }`}
                    data-testid="persona-prompt-counter"
                  >
                    {validation.promptRunes} / {MAX_PERSONA_PROMPT_RUNES}
                  </span>
                </div>
                <Textarea
                  id="persona-prompt-input"
                  rows={8}
                  className="max-h-[280px] min-h-[160px] resize-y overflow-y-auto"
                  value={editor.prompt}
                  placeholder={t("assistant.personas.fields.promptPlaceholder")}
                  onChange={(event) =>
                    setEditor((prev) => (prev ? { ...prev, prompt: event.target.value } : prev))
                  }
                  disabled={state.saving}
                  data-testid="persona-prompt-input"
                />
                {submitted && validation.promptError ? (
                  <p role="alert" className="m-0 text-[11.5px] text-[var(--state-danger)]">
                    {fieldErrorText(validation.promptError, t, MAX_PERSONA_PROMPT_RUNES)}
                  </p>
                ) : null}
              </div>

              {editorError ? (
                <p role="alert" className="m-0 text-[12px] text-[var(--state-danger)]">
                  {editorError}
                </p>
              ) : null}
              </div>

              <DialogFooter className="shrink-0">
                <Button
                  type="button"
                  variant="ghost"
                  disabled={state.saving}
                  onClick={() => setEditor(null)}
                >
                  {t("assistant.documents.cancel")}
                </Button>
                <Button
                  type="submit"
                  disabled={state.saving || !validation.valid}
                  data-testid="persona-editor-save"
                >
                  {state.saving ? t("assistant.documents.saving") : t("assistant.documents.save")}
                </Button>
              </DialogFooter>
            </form>
          ) : null}
        </DialogContent>
      </Dialog>

      <ConfirmationDialog
        layer="nested"
        tone="destructive"
        open={deletingTarget !== null}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setDeletingTarget(null);
        }}
        title={t("assistant.personas.deleteConfirmTitle")}
        description={t("assistant.personas.deleteConfirmDescription", {
          name: deletingTarget?.name ?? "",
        })}
        cancelLabel={t("assistant.documents.cancel")}
        confirmLabel={t("assistant.personas.deleteAction")}
        onConfirm={() => void handleConfirmDelete()}
      />
    </div>
  );
}
