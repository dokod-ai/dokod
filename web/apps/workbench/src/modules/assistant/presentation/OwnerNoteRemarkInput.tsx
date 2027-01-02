import { useCallback, useEffect, useRef, useState } from "react";
import { Textarea } from "@dokod/ui-system/components/textarea";
import { toast } from "@dokod/ui-system/components/sonner";
import { isImeKeyboardEvent } from "@dokod/ui-system/utils";
import { useDokodI18n } from "../../../i18n";
import { WorkbenchError } from "../../../shared/WorkbenchError";

const MAX_NOTE_REMARK_CHARS = 4000;

export function OwnerNoteRemarkInput({
  itemId,
  savedBody,
  onSave,
}: {
  readonly itemId: string;
  readonly savedBody: string;
  readonly onSave: (body: string) => Promise<{ readonly ok: boolean; readonly error?: string }>;
}) {
  const { t } = useDokodI18n();
  const [draft, setDraft] = useState(savedBody);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const lastSavedRef = useRef(savedBody);
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const cancelNextBlurRef = useRef(false);
  const mountedRef = useRef(true);

  const focusTextareaAtEnd = useCallback(() => {
    const el = textareaRef.current;
    if (!el || el.disabled) return;
    el.focus();
    const end = el.value.length;
    el.setSelectionRange(end, end);
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    const prevSaved = lastSavedRef.current;
    lastSavedRef.current = savedBody;
    if (draftRef.current === prevSaved) {
      setDraft(savedBody);
      setError("");
    }
  }, [itemId, savedBody]);

  const commit = useCallback(async () => {
    const trimmed = draftRef.current.trim();
    if (trimmed === lastSavedRef.current) {
      setDraft(trimmed);
      setError("");
      return;
    }
    setSaving(true);
    setError("");
    const result = await onSave(trimmed);
    if (!mountedRef.current) {
      if (!result.ok && result.error) {
        toast.error(result.error);
      }
      return;
    }
    setSaving(false);
    if (result.ok) {
      lastSavedRef.current = trimmed;
      setDraft(trimmed);
    } else if (result.error) {
      setError(result.error);
    }
  }, [onSave]);

  return (
    <div
      className="dokod-inbox-note-remark"
      data-saving={saving ? "true" : undefined}
      onMouseDown={(event) => {
        if (event.target !== event.currentTarget || event.button !== 0 || saving) return;
        event.preventDefault();
        focusTextareaAtEnd();
      }}
      onClick={(event) => {
        if (event.target !== event.currentTarget || saving) return;
        if (document.activeElement !== textareaRef.current) {
          focusTextareaAtEnd();
        }
      }}
    >
      <Textarea
        ref={textareaRef}
        value={draft}
        rows={1}
        maxLength={MAX_NOTE_REMARK_CHARS}
        disabled={saving}
        placeholder={t("assistant.inbox.noteRemarkPlaceholder")}
        aria-label={t("assistant.inbox.noteRemarkAria")}
        data-has-value={draft.trim() ? "true" : undefined}
        className="dokod-inbox-note-remark-input"
        onFocus={() => {
          cancelNextBlurRef.current = false;
        }}
        onChange={(event) => {
          setDraft(event.target.value);
          if (error) setError("");
        }}
        onBlur={() => {
          if (cancelNextBlurRef.current) {
            cancelNextBlurRef.current = false;
            return;
          }
          void commit();
        }}
        onKeyDown={(event) => {
          if (isImeKeyboardEvent(event)) return;
          if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            event.currentTarget.blur();
          } else if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            cancelNextBlurRef.current = true;
            setDraft(lastSavedRef.current);
            setError("");
            event.currentTarget.blur();
          }
        }}
      />
      {error ? (
        <WorkbenchError layout="compact" scene="mail" message={error} />
      ) : null}
    </div>
  );
}
