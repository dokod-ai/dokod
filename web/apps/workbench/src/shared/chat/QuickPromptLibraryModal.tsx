import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@dokod/ui-system/components/button";
import { RollingNumber } from "@dokod/ui-system/components/rolling-number";
import { ConfirmationDialog } from "@dokod/ui-system/components/confirmation-dialog";
import { CopyStateIcon } from "@dokod/ui-system/components/copy-feedback";
import { playUiSound } from "@dokod/ui-system/sound";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@dokod/ui-system/components/dialog";
import { Input } from "@dokod/ui-system/components/input";
import { SearchInput } from "@dokod/ui-system/components/search-input";
import { SegmentBar } from "@dokod/ui-system/components/segment-bar";
import {
  Sortable,
  SortableContent,
  SortableItem,
} from "@dokod/ui-system/components/sortable";
import { Textarea } from "@dokod/ui-system/components/textarea";
import { QuickTooltip } from "@dokod/ui-system/components/tooltip";
import { isImeKeyboardEvent, preventImeSubmit } from "@dokod/ui-system/utils";
import {
  AddLinedIcon,
  ArrowLeftIcon,
  CheckIcon,
  CopyIcon,
  DeleteIcon,
  EditIcon,
  FileTextIcon,
  GripVerticalIcon,
} from "@dokod/ui-system/icons/system-icons";
import { useDokodI18n } from "../../i18n";
import { useAssistantDispatchPreferencesDialog } from "../AssistantRoutingInlineLink";
import { useCopyFeedback } from "../useCopyFeedback";
import {
  QUICK_PROMPT_CONTENT_MAX_BYTES,
  QUICK_PROMPT_TITLE_MAX_LENGTH,
  filterQuickPrompts,
  getUtf8ByteLength,
  localQuickPromptRepository,
  readOnlyEmptyQuickPromptRepository,
  useQuickPrompts,
  validateQuickPromptDraft,
  type QuickPromptItem,
} from "./quickPromptsStore";
import {
  createQuickPromptLibraryOpenState,
  syncQuickPromptLibraryOpenState,
  type QuickPromptLibraryEntryMode,
  type QuickPromptLibraryOpenState,
  type QuickPromptLibraryTab,
} from "./quickPromptLibraryState";
import {
  getQuickPromptTemplateGroups,
  getQuickPromptTemplates,
} from "./quickPromptTemplates";

export type { QuickPromptLibraryEntryMode, QuickPromptLibraryTab };

const PREFERENCES_LINK_TOKEN = "{{preferencesLink}}";

function renderSlashHint(text: string) {
  const index = text.indexOf("/");
  if (index < 0) return text;
  return (
    <>
      {text.slice(0, index)}
      <kbd className="quick-prompt-kbd">/</kbd>
      {text.slice(index + 1)}
    </>
  );
}

export interface QuickPromptLibraryModalProps {
  open: boolean;
  initialMode?: QuickPromptLibraryEntryMode;
  /** Restricts the modal to browsing public templates without reading or mutating personal quick prompts. */
  templatesOnly?: boolean;
  /** Called when a signed-out visitor attempts to save a template in `templatesOnly` mode. */
  onRequireSignIn?(): void;
  onOpenChange(open: boolean): void;
  onSelectPrompt?(prompt: QuickPromptItem): void;
  onCloseRestoreFocus?(): void;
}

export function QuickPromptLibraryModal({
  open,
  initialMode,
  templatesOnly = false,
  onRequireSignIn,
  onOpenChange,
  onSelectPrompt,
  onCloseRestoreFocus,
}: QuickPromptLibraryModalProps) {
  const { t } = useDokodI18n();
  const dispatchPreferences = useAssistantDispatchPreferencesDialog();
  const {
    prompts,
    createPrompt,
    updatePrompt,
    removePrompt,
    reorderPrompts,
    addTemplate,
  } = useQuickPrompts(
    templatesOnly
      ? readOnlyEmptyQuickPromptRepository
      : localQuickPromptRepository,
  );
  const [modalState, setModalState] = useState<QuickPromptLibraryOpenState>(
    () =>
      createQuickPromptLibraryOpenState({
        open,
        promptCount: prompts.length,
        initialMode,
        templatesOnly,
      }),
  );

  if (
    modalState.open !== open ||
    (templatesOnly &&
      (modalState.tab !== "templates" || modalState.editor !== null))
  ) {
    setModalState(
      syncQuickPromptLibraryOpenState(modalState, {
        open,
        promptCount: prompts.length,
        initialMode,
        templatesOnly,
      }),
    );
  }

  const { tab, query, editor, errorCode } = modalState;
  const {
    isCopied: isTemplateCopied,
    copy: copyTemplate,
    reset: resetCopiedTemplate,
  } = useCopyFeedback({
    failedLabel: t("common.chat.composer.promptLibrary.copyFailed"),
  });
  const [deleteTarget, setDeleteTarget] = useState<QuickPromptItem | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const draggingRef = useRef(false);
  const lastDragEndAtRef = useRef(0);
  const lastDragCancelAtRef = useRef(0);
  const suppressCloseAutoFocusRef = useRef(false);

  useEffect(() => {
    draggingRef.current = false;
    setDraggingId(null);
    setDeleteTarget(null);
    resetCopiedTemplate();
    if (open) {
      suppressCloseAutoFocusRef.current = false;
    }
  }, [open, resetCopiedTemplate]);

  useEffect(() => {
    resetCopiedTemplate();
  }, [tab, resetCopiedTemplate]);

  const setTab = (nextTab: QuickPromptLibraryTab) => {
    setModalState((current) =>
      current.tab === nextTab ? current : { ...current, tab: nextTab },
    );
  };

  const setQuery = (nextQuery: string) => {
    setModalState((current) =>
      current.query === nextQuery ? current : { ...current, query: nextQuery },
    );
  };

  const templates = useMemo(() => getQuickPromptTemplates(t), [t]);
  const templateGroups = useMemo(() => getQuickPromptTemplateGroups(t), [t]);
  const canTryTemplateDirectly = !templatesOnly && Boolean(onSelectPrompt);
  const addedIds = useMemo(
    () => new Set(prompts.map((item) => item.id)),
    [prompts],
  );
  const isSearching = query.trim().length > 0;
  const canReorder = !isSearching && prompts.length > 1;
  const promptIds = useMemo(() => prompts.map((item) => item.id), [prompts]);
  const promptById = useMemo(
    () => new Map(prompts.map((item) => [item.id, item])),
    [prompts],
  );
  const filteredPrompts = useMemo(
    () => filterQuickPrompts(prompts, query),
    [prompts, query],
  );

  const labelForPromptId = (id: string | number) => {
    const key = String(id);
    return promptById.get(key)?.title ?? key;
  };

  const stopDragPointer = (event: { stopPropagation(): void }) => {
    event.stopPropagation();
  };

  const stopSortableKeyActivation = (event: React.KeyboardEvent) => {
    if (event.key === " " || event.key === "Enter") {
      event.stopPropagation();
    }
  };

  const suppressPostDragClick = (event: React.MouseEvent) => {
    if (Date.now() - lastDragEndAtRef.current < 250) {
      event.preventDefault();
      event.stopPropagation();
    }
  };

  const openCreate = () => {
    setModalState((current) => ({
      ...current,
      errorCode: null,
      editor: {
        mode: "create",
        title: "",
        content: "",
        openedDirectly: false,
      },
    }));
  };

  const openEdit = (prompt: QuickPromptItem) => {
    setModalState((current) => ({
      ...current,
      errorCode: null,
      editor: {
        mode: "edit",
        id: prompt.id,
        title: prompt.title,
        content: prompt.content,
        initialTitle: prompt.title,
        initialContent: prompt.content,
        openedDirectly: false,
      },
    }));
  };

  const closeEditor = () => {
    setModalState((current) => ({
      ...current,
      errorCode: null,
      editor: null,
    }));
  };

  const draftValidation = editor
    ? validateQuickPromptDraft({
        title: editor.title,
        content: editor.content,
      })
    : null;
  const isUnchangedEdit = Boolean(
    editor &&
      editor.mode === "edit" &&
      draftValidation?.ok &&
      draftValidation.title === (editor.initialTitle ?? "").trim() &&
      draftValidation.content === (editor.initialContent ?? "").trim(),
  );
  const canSaveEditor = Boolean(draftValidation?.ok && !isUnchangedEdit);

  const handleSave = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!editor) return;
    const checked = validateQuickPromptDraft({
      title: editor.title,
      content: editor.content,
    });
    if (!checked.ok) {
      setModalState((current) => ({ ...current, errorCode: checked.error }));
      return;
    }
    if (
      editor.mode === "edit" &&
      checked.title === (editor.initialTitle ?? "").trim() &&
      checked.content === (editor.initialContent ?? "").trim()
    ) {
      return;
    }
    const result =
      editor.mode === "edit" && editor.id
        ? updatePrompt(editor.id, {
            title: checked.title,
            content: checked.content,
          })
        : createPrompt({
            title: checked.title,
            content: checked.content,
          });
    if (!result.ok) {
      setModalState((current) => ({ ...current, errorCode: result.error }));
      return;
    }
    setModalState((current) => ({
      ...current,
      errorCode: null,
      editor: null,
      tab: "mine",
      query: "",
    }));
  };

  const handleSelectPrompt = (prompt: QuickPromptItem) => {
    playUiSound("tick");
    if (onSelectPrompt) {
      onSelectPrompt(prompt);
    } else {
      onOpenChange(false);
    }
  };

  const errorMessage = errorCode
    ? t(`common.chat.composer.promptLibrary.errors.${errorCode}`)
    : null;

  const contentBytes = editor ? getUtf8ByteLength(editor.content) : 0;
  const contentByteLimitKiB = Math.round(QUICK_PROMPT_CONTENT_MAX_BYTES / 1024);
  const contentSizeKiB = (contentBytes / 1024).toFixed(1);
  const showContentBytes = contentBytes >= 1024;
  const contentOverLimit = contentBytes > QUICK_PROMPT_CONTENT_MAX_BYTES;

  const openPreferencesAction = dispatchPreferences?.openPreferences
    ? () => {
        suppressCloseAutoFocusRef.current = true;
        onOpenChange(false);
        dispatchPreferences.openPreferences!();
      }
    : templatesOnly && onRequireSignIn
      ? () => {
          suppressCloseAutoFocusRef.current = true;
          onRequireSignIn();
        }
      : undefined;

  const preloadPreferencesAction = dispatchPreferences?.preloadPreferences;

  const renderBrowserSubtitle = () => {
    if (!openPreferencesAction) {
      return renderSlashHint(t("common.chat.composer.promptLibrary.subtitle"));
    }
    const text = t("common.chat.composer.promptLibrary.subtitleWithPreferences");
    if (!text.includes(PREFERENCES_LINK_TOKEN)) {
      return renderSlashHint(text);
    }
    const parts = text.split(PREFERENCES_LINK_TOKEN);
    const linkLabel = t("assistant.settings.tabs.preferences");
    return parts.map((part, index) => (
      <Fragment key={index}>
        {renderSlashHint(part)}
        {index < parts.length - 1 ? (
          <button
            type="button"
            className="quick-prompt-dialog__pref-link"
            data-testid="quick-prompt-preferences-link"
            onMouseEnter={preloadPreferencesAction}
            onFocus={preloadPreferencesAction}
            onClick={openPreferencesAction}
          >
            {linkLabel}
          </button>
        ) : null}
      </Fragment>
    ));
  };

  return (
    <>
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        data-testid="quick-prompt-library-modal"
        closeLabel={t("common.actions.close")}
        className="quick-prompt-dialog sm:max-w-[620px]"
        onOpenAutoFocus={(event) => {
          if (editor) return;
          event.preventDefault();
          (event.currentTarget as HTMLElement | null)?.focus({ preventScroll: true });
        }}
        onEscapeKeyDown={(event) => {
          if (
            isImeKeyboardEvent(event) ||
            draggingRef.current ||
            Date.now() - lastDragCancelAtRef.current < 100
          ) {
            event.preventDefault();
            return;
          }
          if (editor && !editor.openedDirectly) {
            event.preventDefault();
            closeEditor();
          }
        }}
        onCloseAutoFocus={(event) => {
          if (suppressCloseAutoFocusRef.current) {
            suppressCloseAutoFocusRef.current = false;
            event.preventDefault();
            return;
          }
          if (!onCloseRestoreFocus) return;
          event.preventDefault();
          onCloseRestoreFocus();
        }}
      >
        {editor ? (
          <form className="quick-prompt-form" onKeyDown={preventImeSubmit} onSubmit={handleSave} noValidate>
            <DialogHeader className="quick-prompt-dialog__header quick-prompt-dialog__header--divided">
              <div className="quick-prompt-dialog__title-row">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  className="quick-prompt-dialog__back"
                  aria-label={t("common.chat.composer.promptLibrary.backToList")}
                  onClick={closeEditor}
                >
                  <ArrowLeftIcon size={14} aria-hidden />
                </Button>
                <DialogTitle>
                  {editor.mode === "create"
                    ? t("common.chat.composer.promptLibrary.createTitle")
                    : t("common.chat.composer.promptLibrary.editTitle")}
                </DialogTitle>
              </div>
              <DialogDescription className="quick-prompt-dialog__desc">
                {renderSlashHint(
                  t("common.chat.composer.promptLibrary.formSubtitle"),
                )}
              </DialogDescription>
            </DialogHeader>

            <div className="quick-prompt-form__body">
              <label className="quick-prompt-field">
                <span className="quick-prompt-field__header">
                  <span className="quick-prompt-field__label">
                    {t("common.chat.composer.promptLibrary.titleLabel")}
                  </span>
                  <span className="quick-prompt-field__counter">
                    <RollingNumber
                      value={editor.title.length}
                      identityKey={editor.mode === "edit" ? editor.id : "create"}
                    />/{QUICK_PROMPT_TITLE_MAX_LENGTH}
                  </span>
                </span>
                <Input
                  autoFocus
                  data-testid="quick-prompt-title-input"
                  value={editor.title}
                  maxLength={QUICK_PROMPT_TITLE_MAX_LENGTH}
                  aria-invalid={
                    errorCode === "titleRequired" || errorCode === "titleTooLong"
                      ? true
                      : undefined
                  }
                  placeholder={t(
                    "common.chat.composer.promptLibrary.titlePlaceholder",
                  )}
                  onChange={(event) => {
                    const value = event.currentTarget.value;
                    setModalState((current) => {
                      if (!current.editor) return current;
                      const clearError =
                        current.errorCode === "titleRequired" ||
                        current.errorCode === "titleTooLong";
                      return {
                        ...current,
                        editor: { ...current.editor, title: value },
                        errorCode: clearError ? null : current.errorCode,
                      };
                    });
                  }}
                />
              </label>

              <label className="quick-prompt-field quick-prompt-field--grow">
                <span className="quick-prompt-field__header">
                  <span className="quick-prompt-field__label">
                    {t("common.chat.composer.promptLibrary.contentLabel")}
                  </span>
                  {showContentBytes ? (
                    <span
                      className={
                        contentOverLimit
                          ? "quick-prompt-field__counter quick-prompt-field__counter--error"
                          : "quick-prompt-field__counter"
                      }
                    >
                      <RollingNumber
                        value={contentSizeKiB}
                        identityKey={editor.mode === "edit" ? editor.id : "create"}
                      /> / {contentByteLimitKiB} KiB
                    </span>
                  ) : null}
                </span>
                <Textarea
                  data-testid="quick-prompt-content-input"
                  value={editor.content}
                  aria-invalid={
                    errorCode === "contentRequired" ||
                    errorCode === "contentTooLarge"
                      ? true
                      : undefined
                  }
                  placeholder={t(
                    "common.chat.composer.promptLibrary.contentPlaceholder",
                  )}
                  className="quick-prompt-form__textarea"
                  onChange={(event) => {
                    const value = event.currentTarget.value;
                    setModalState((current) => {
                      if (!current.editor) return current;
                      const clearError =
                        current.errorCode === "contentRequired" ||
                        current.errorCode === "contentTooLarge";
                      return {
                        ...current,
                        editor: { ...current.editor, content: value },
                        errorCode: clearError ? null : current.errorCode,
                      };
                    });
                  }}
                />
              </label>

              {errorMessage ? (
                <p role="alert" className="quick-prompt-form__error">
                  {errorMessage}
                </p>
              ) : null}
            </div>

            <div className="quick-prompt-form__footer">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  if (editor.openedDirectly) {
                    onOpenChange(false);
                  } else {
                    closeEditor();
                  }
                }}
              >
                {t("common.actions.cancel")}
              </Button>
              <Button
                type="submit"
                variant="default"
                size="sm"
                disabled={!canSaveEditor}
                unsaved={canSaveEditor}
                data-testid="quick-prompt-save-button"
              >
                {t("common.actions.save")}
              </Button>
            </div>
          </form>
        ) : (
          <div className="quick-prompt-browser">
            <DialogHeader
              className={
                templatesOnly
                  ? "quick-prompt-dialog__header quick-prompt-dialog__header--divided"
                  : "quick-prompt-dialog__header"
              }
            >
              <div className="quick-prompt-dialog__title-row">
                <DialogTitle>
                  {templatesOnly
                    ? t("common.chat.composer.promptLibrary.tabs.templates")
                    : t("common.chat.composer.promptLibrary.title")}
                </DialogTitle>
                {templatesOnly ? (
                  <span className="quick-prompt-count" aria-hidden="true">
                    <RollingNumber value={templates.length} />
                  </span>
                ) : null}
              </div>
              <DialogDescription className="quick-prompt-dialog__desc quick-prompt-dialog__description">
                {renderBrowserSubtitle()}
              </DialogDescription>
            </DialogHeader>

            {!templatesOnly ? (
              <div className="quick-prompt-toolbar">
                <SegmentBar<QuickPromptLibraryTab>
                  size="compact"
                  width="auto"
                  value={tab}
                  onValueChange={setTab}
                  ariaLabel={t("common.chat.composer.promptLibrary.tabsAria")}
                  segments={[
                    {
                      value: "mine",
                      label: t("common.chat.composer.promptLibrary.tabs.mine"),
                      count: prompts.length > 0 ? prompts.length : undefined,
                      testId: "quick-prompt-tab-mine",
                    },
                    {
                      value: "templates",
                      label: t(
                        "common.chat.composer.promptLibrary.tabs.templates",
                      ),
                      count: templates.length,
                      testId: "quick-prompt-tab-templates",
                    },
                  ]}
                />
                <Button
                  type="button"
                  variant="default"
                  size="sm"
                  data-testid="quick-prompt-create-button"
                  onClick={openCreate}
                >
                  <AddLinedIcon size={14} aria-hidden />
                  <span>
                    {t("common.chat.composer.promptLibrary.newPrompt")}
                  </span>
                </Button>
              </div>
            ) : null}

            {!templatesOnly && tab === "mine" && prompts.length > 0 ? (
              <div className="quick-prompt-search">
                <SearchInput
                  size="sm"
                  data-testid="quick-prompt-search-input"
                  value={query}
                  onValueChange={setQuery}
                  clearLabel={t("common.actions.clear")}
                  placeholder={t(
                    "common.chat.composer.promptLibrary.searchPlaceholder",
                  )}
                />
              </div>
            ) : null}

            <div className="quick-prompt-list-scroll">
              {tab === "mine" ? (
                prompts.length === 0 ? (
                  <div className="quick-prompt-empty">
                    <span className="quick-prompt-empty__icon" aria-hidden>
                      <FileTextIcon size={18} />
                    </span>
                    <p className="quick-prompt-empty__title">
                      {t("common.chat.composer.promptLibrary.emptyMineTitle")}
                    </p>
                    <p className="quick-prompt-empty__desc">
                      {t("common.chat.composer.promptLibrary.emptyMineDesc")}
                    </p>
                    <div className="quick-prompt-empty__actions">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => setTab("templates")}
                      >
                        {t(
                          "common.chat.composer.promptLibrary.browseTemplates",
                        )}
                      </Button>
                    </div>
                  </div>
                ) : filteredPrompts.length === 0 ? (
                  <div className="quick-prompt-empty quick-prompt-empty--compact">
                    <p className="quick-prompt-empty__desc">
                      {t("common.chat.composer.promptLibrary.emptySearch")}
                    </p>
                  </div>
                ) : canReorder ? (
                  <Sortable<string>
                    orientation="vertical"
                    flatCursor
                    value={promptIds}
                    onDragStart={(event) => {
                      draggingRef.current = true;
                      setDraggingId(String(event.active.id));
                    }}
                    onDragEnd={() => {
                      draggingRef.current = false;
                      setDraggingId(null);
                      lastDragEndAtRef.current = Date.now();
                    }}
                    onDragCancel={() => {
                      draggingRef.current = false;
                      setDraggingId(null);
                      lastDragEndAtRef.current = Date.now();
                      lastDragCancelAtRef.current = Date.now();
                    }}
                    onValueChange={reorderPrompts}
                    accessibility={{
                      announcements: {
                        onDragStart: ({ active }) =>
                          t("common.sortable.pickedUp", {
                            id: labelForPromptId(active.id),
                          }),
                        onDragOver: ({ active, over }) =>
                          over
                            ? t("common.sortable.movedOver", {
                                id: labelForPromptId(active.id),
                                over: labelForPromptId(over.id),
                              })
                            : undefined,
                        onDragEnd: ({ active, over }) =>
                          over
                            ? t("common.sortable.dropped", {
                                id: labelForPromptId(active.id),
                              })
                            : t("common.sortable.cancelled", {
                                id: labelForPromptId(active.id),
                              }),
                        onDragCancel: ({ active }) =>
                          t("common.sortable.reorderCancelled", {
                            id: labelForPromptId(active.id),
                          }),
                      },
                      screenReaderInstructions: {
                        draggable: t("common.sortable.instructions"),
                      },
                    }}
                  >
                    <SortableContent asChild>
                      <div
                        className="quick-prompt-list"
                        role="list"
                        aria-label={t(
                          "common.chat.composer.promptLibrary.tabs.mine",
                        )}
                        data-dragging-list={draggingId ? "true" : undefined}
                      >
                        {prompts.map((prompt) => (
                          <SortableItem
                            key={prompt.id}
                            value={prompt.id}
                            asChild
                            asHandle
                          >
                            <div
                              role="listitem"
                              className="quick-prompt-row quick-prompt-row--sortable"
                              data-testid={`quick-prompt-row-${prompt.id}`}
                              data-reorderable="true"
                              aria-label={t(
                                "common.sortable.dragHandleAriaLabel",
                                { title: prompt.title },
                              )}
                              onClickCapture={suppressPostDragClick}
                            >
                              <span
                                className="quick-prompt-row__handle"
                                data-testid={`quick-prompt-drag-handle-${prompt.id}`}
                                aria-hidden="true"
                              >
                                <GripVerticalIcon size={12} aria-hidden />
                              </span>
                              <span
                                className="quick-prompt-row__anchor"
                                aria-hidden="true"
                              >
                                /
                              </span>
                              <button
                                type="button"
                                className="quick-prompt-row__main"
                                onKeyDown={stopSortableKeyActivation}
                                onClick={() => handleSelectPrompt(prompt)}
                              >
                                <span className="quick-prompt-row__title">
                                  {prompt.title}
                                </span>
                                <span className="quick-prompt-row__content">
                                  {prompt.content}
                                </span>
                              </button>
                              <div
                                className="quick-prompt-row__actions"
                                onMouseDown={stopDragPointer}
                                onPointerDown={stopDragPointer}
                                onTouchStart={stopDragPointer}
                                onKeyDown={stopSortableKeyActivation}
                              >
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon-xs"
                                  aria-label={t(
                                    "common.chat.composer.promptLibrary.editAria",
                                    { title: prompt.title },
                                  )}
                                  onClick={() => openEdit(prompt)}
                                >
                                  <EditIcon size={14} aria-hidden />
                                </Button>
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon-xs"
                                  className="quick-prompt-row__delete"
                                  aria-label={t(
                                    "common.chat.composer.promptLibrary.deleteAria",
                                    { title: prompt.title },
                                  )}
                                  onClick={() => setDeleteTarget(prompt)}
                                >
                                  <DeleteIcon size={14} aria-hidden />
                                </Button>
                              </div>
                            </div>
                          </SortableItem>
                        ))}
                      </div>
                    </SortableContent>
                  </Sortable>
                ) : (
                  <div
                    className="quick-prompt-list"
                    role="list"
                    aria-label={t(
                      "common.chat.composer.promptLibrary.tabs.mine",
                    )}
                  >
                    {filteredPrompts.map((prompt) => (
                      <div
                        key={prompt.id}
                        role="listitem"
                        className="quick-prompt-row"
                        data-testid={`quick-prompt-row-${prompt.id}`}
                      >
                        <span
                          className="quick-prompt-row__anchor"
                          aria-hidden="true"
                        >
                          /
                        </span>
                        <button
                          type="button"
                          className="quick-prompt-row__main"
                          onClick={() => handleSelectPrompt(prompt)}
                        >
                          <span className="quick-prompt-row__title">
                            {prompt.title}
                          </span>
                          <span className="quick-prompt-row__content">
                            {prompt.content}
                          </span>
                        </button>
                        <div className="quick-prompt-row__actions">
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-xs"
                            aria-label={t(
                              "common.chat.composer.promptLibrary.editAria",
                              { title: prompt.title },
                            )}
                            onClick={() => openEdit(prompt)}
                          >
                            <EditIcon size={14} aria-hidden />
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-xs"
                            className="quick-prompt-row__delete"
                            aria-label={t(
                              "common.chat.composer.promptLibrary.deleteAria",
                              { title: prompt.title },
                            )}
                            onClick={() => setDeleteTarget(prompt)}
                          >
                            <DeleteIcon size={14} aria-hidden />
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                )
              ) : (
                <div className="quick-prompt-template-groups">
                  {templateGroups.map((group) => (
                    <section
                      key={group.id}
                      className="quick-prompt-template-group"
                      aria-label={group.label}
                    >
                      <h3 className="quick-prompt-group__title">
                        {group.label}
                      </h3>
                      <div className="quick-prompt-list" role="list">
                        {group.items.map((template) => {
                          const isAdded = addedIds.has(template.id);
                          const copied = isTemplateCopied(template.id);
                          return (
                            <div
                              key={template.id}
                              role="listitem"
                              className={
                                canTryTemplateDirectly
                                  ? "quick-prompt-row quick-prompt-row--template quick-prompt-row--clickable"
                                  : "quick-prompt-row quick-prompt-row--template"
                              }
                              data-testid={`quick-prompt-template-${template.id}`}
                            >
                              <span
                                className="quick-prompt-row__anchor"
                                aria-hidden="true"
                              >
                                /
                              </span>
                              {canTryTemplateDirectly ? (
                                <button
                                  type="button"
                                  className="quick-prompt-row__main"
                                  data-testid={`quick-prompt-try-${template.id}`}
                                  onClick={() => handleSelectPrompt(template)}
                                >
                                  <span className="quick-prompt-row__title-line">
                                    <span className="quick-prompt-row__title">
                                      {template.title}
                                    </span>
                                    {template.skillTags?.map((tag) => (
                                      <span
                                        key={tag}
                                        className="quick-prompt-row__skill-tag"
                                      >
                                        {tag}
                                      </span>
                                    ))}
                                  </span>
                                  <span
                                    className={
                                      template.description
                                        ? "quick-prompt-row__content quick-prompt-row__content--detailed"
                                        : "quick-prompt-row__content"
                                    }
                                  >
                                    {template.description ?? template.content}
                                  </span>
                                </button>
                              ) : (
                                <div className="quick-prompt-row__body">
                                  <span className="quick-prompt-row__title-line">
                                    <span className="quick-prompt-row__title">
                                      {template.title}
                                    </span>
                                    {template.skillTags?.map((tag) => (
                                      <span
                                        key={tag}
                                        className="quick-prompt-row__skill-tag"
                                      >
                                        {tag}
                                      </span>
                                    ))}
                                  </span>
                                  <span
                                    className={
                                      template.description
                                        ? "quick-prompt-row__content quick-prompt-row__content--detailed"
                                        : "quick-prompt-row__content"
                                    }
                                  >
                                    {template.description ?? template.content}
                                  </span>
                                </div>
                              )}
                              <div className="quick-prompt-row__trailing">
                                <QuickTooltip
                                  label={
                                    copied
                                      ? t("common.actions.copied")
                                      : t("common.actions.copy")
                                  }
                                >
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="icon-xs"
                                    sound={false}
                                    className={
                                      copied
                                        ? "quick-prompt-row__copy quick-prompt-row__copy--copied"
                                        : "quick-prompt-row__copy"
                                    }
                                    data-testid={`quick-prompt-copy-${template.id}`}
                                    data-copied={copied ? "true" : undefined}
                                    aria-label={t(
                                      "common.chat.composer.promptLibrary.copyAria",
                                      { title: template.title },
                                    )}
                                    onClick={(event) => {
                                      event.stopPropagation();
                                      void copyTemplate(template.content, {
                                        key: template.id,
                                        anchor: event.currentTarget,
                                      });
                                    }}
                                  >
                                    <CopyStateIcon
                                      copied={copied}
                                      idleIcon={<CopyIcon size={14} aria-hidden />}
                                      copiedIcon={<CheckIcon size={14} aria-hidden />}
                                    />
                                  </Button>
                                </QuickTooltip>
                                {isAdded ? (
                                  <span
                                    className="quick-prompt-added-state"
                                    data-testid={`quick-prompt-added-${template.id}`}
                                  >
                                    <CheckIcon size={13} aria-hidden />
                                    <span>
                                      {t("common.chat.composer.promptLibrary.added")}
                                    </span>
                                  </span>
                                ) : (
                                  <Button
                                    type="button"
                                    variant="outline"
                                    size="xs"
                                    className="quick-prompt-row__add"
                                    data-testid={`quick-prompt-add-${template.id}`}
                                    onClick={(event) => {
                                      event.stopPropagation();
                                      if (templatesOnly) {
                                        if (onRequireSignIn) {
                                          onRequireSignIn();
                                        } else {
                                          onOpenChange(false);
                                        }
                                        return;
                                      }
                                      addTemplate(template);
                                    }}
                                  >
                                    <AddLinedIcon size={12} aria-hidden />
                                    <span>
                                      {t(
                                        "common.chat.composer.promptLibrary.addToMine",
                                      )}
                                    </span>
                                  </Button>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </section>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
    <ConfirmationDialog
      layer="nested"
      tone="destructive"
      open={deleteTarget !== null}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) setDeleteTarget(null);
      }}
      title={
        deleteTarget
          ? t("common.chat.composer.promptLibrary.deleteConfirmTitle", {
              title: deleteTarget.title,
            })
          : ""
      }
      description={t("common.chat.composer.promptLibrary.deleteConfirmDesc")}
      cancelLabel={t("common.actions.cancel")}
      confirmLabel={t("common.actions.delete")}
      onConfirm={() => {
        if (!deleteTarget) return;
        removePrompt(deleteTarget.id);
        setDeleteTarget(null);
      }}
    />
    </>
  );
}
