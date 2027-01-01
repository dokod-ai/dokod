import { useLayoutEffect, useRef, useState, type ComponentProps, type RefObject } from "react";
import type { useComposedInputValue } from "@dokod/ui-react-hooks";
import { Textarea } from "@dokod/ui-system/components/textarea";
import { useActionPreview } from "../../../shared/actionPreview";
import {
  appendPreferenceTemplateLine,
  hasPreferenceTemplateLine,
  previewPreferenceTemplateLine,
} from "../domain/preferenceNote";

type TemplatePreview = ReturnType<typeof previewPreferenceTemplateLine>;
type ShowTemplatePreview = (preview: TemplatePreview) => void;

/** What a preference note's text box and its template buttons share. */
export function usePreferenceNoteField(input: ReturnType<typeof useComposedInputValue>) {
  const showPreviewRef = useRef<ShowTemplatePreview | null>(null);
  /** Set by a template button until the text box has shown the line it added. */
  const insertedRef = useRef(false);
  return { input, showPreviewRef, insertedRef };
}

type PreferenceNoteField = ReturnType<typeof usePreferenceNoteField>;

/** A preference note's text box. Its height is fixed, so neither a template nor its preview moves the buttons below. */
export function PreferenceNoteTextarea({
  field: { input, showPreviewRef, insertedRef },
  ...props
}: { field: PreferenceNoteField } & Pick<ComponentProps<typeof Textarea>, "aria-label" | "disabled" | "placeholder">) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    if (!insertedRef.current || !textareaRef.current) return;
    insertedRef.current = false;
    textareaRef.current.scrollTop = textareaRef.current.scrollHeight;
  }, [input.value, insertedRef]);
  return (
    <div className="relative">
      <Textarea
        {...props}
        ref={textareaRef}
        className="field-sizing-fixed h-[102px] resize-none px-3 py-2.5 text-[13px] leading-[20px]"
        value={input.value}
        onChange={input.onChange}
        onCompositionStart={input.onCompositionStart}
        onCompositionEnd={input.onCompositionEnd}
        onBlur={input.onBlur}
      />
      <TemplatePreviewLayer showRef={showPreviewRef} />
    </div>
  );
}

/**
 * Lies over the text inside the box's border, set the same way, so only the added line looks new. It keeps its own
 * state: words arriving in the text box end the preview, and rendering the box at that moment would undo them.
 */
function TemplatePreviewLayer({ showRef }: { showRef: RefObject<ShowTemplatePreview | null> }) {
  const [preview, setPreview] = useState<TemplatePreview>(null);
  const layerRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    showRef.current = setPreview;
    return () => {
      showRef.current = null;
    };
  }, [showRef]);
  useLayoutEffect(() => {
    if (preview && layerRef.current) layerRef.current.scrollTop = layerRef.current.scrollHeight;
  }, [preview]);
  return preview ? (
    <div
      ref={layerRef}
      aria-hidden
      className="type-body-long pointer-events-none absolute inset-px overflow-y-auto rounded-[calc(var(--radius-input)-1px)] bg-[var(--field-bg)] px-3 py-2.5 text-[13px] font-normal leading-[20px] wrap-break-word whitespace-pre-wrap text-[var(--text-primary)]"
    >
      {preview.kept}
      <span className="animate-in fade-in border-b border-[color-mix(in_srgb,var(--text-secondary)_48%,transparent)] text-[var(--text-secondary)] duration-[var(--duration-tactile)] motion-reduce:animate-none">
        {preview.added}
      </span>
    </div>
  ) : null;
}

/** Adds a template line to the note; pointed at, it first shows that line in the text box. */
export function PreferenceTemplateButton({
  field: { input, showPreviewRef, insertedRef },
  note,
  label,
  text,
  disabled,
  onInsert,
}: {
  field: PreferenceNoteField;
  note: string;
  label: string;
  text: string;
  disabled: boolean;
  onInsert: (next: string) => void;
}) {
  const unavailable = disabled || hasPreferenceTemplateLine(note, text);
  const preview = useActionPreview(
    unavailable
      ? null
      : () => {
          const next = input.isComposing ? null : previewPreferenceTemplateLine(note, text);
          if (!next) return undefined;
          showPreviewRef.current?.(next);
          return () => showPreviewRef.current?.(null);
        },
  );
  return (
    <button
      type="button"
      disabled={unavailable}
      {...preview}
      onClick={() => {
        const next = appendPreferenceTemplateLine(note, text);
        insertedRef.current = next !== note;
        onInsert(next);
      }}
      className="dokod-chip-press cursor-pointer rounded-full border border-[var(--border-1)] bg-transparent px-2.5 py-0.5 text-[12px] leading-[18px] text-[var(--text-secondary)] transition-colors enabled:hover:border-[var(--control-border-hover)] enabled:hover:bg-[var(--background-hover)] enabled:hover:text-[var(--text-primary)] disabled:cursor-not-allowed disabled:opacity-50"
    >
      {label}
    </button>
  );
}
