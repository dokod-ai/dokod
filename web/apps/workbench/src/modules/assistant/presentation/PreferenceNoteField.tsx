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

export const PREFERENCE_NOTE_RESIZE_EVENT = "dokod-preference-note-resize";

/** A preference note's text box. Its height is set by `usePreferenceNoteAutosize`, which the settings page uses to share the free height. */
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
  useLayoutEffect(() => {
    textareaRef.current?.dispatchEvent(new CustomEvent(PREFERENCE_NOTE_RESIZE_EVENT, { bubbles: true }));
  }, [input.value]);
  return (
    <div className="relative">
      <Textarea
        {...props}
        ref={textareaRef}
        data-preference-note="true"
        className="field-sizing-fixed min-h-[102px] resize-none px-3 py-2.5 text-[13px] leading-[20px]"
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

const NOTE_MIN_HEIGHT = 102;

/**
 * Sizes every preference note text box in `container` to its text, capped so the page fits `scroller`. Boxes share the
 * free height: a short one keeps what it needs and the others may grow. Below the minimum heights the page scrolls.
 */
export function usePreferenceNoteAutosize(
  containerRef: RefObject<HTMLElement | null>,
  scrollerRef: RefObject<HTMLElement | null>,
) {
  useLayoutEffect(() => {
    const container = containerRef.current;
    const scroller = container?.closest<HTMLElement>(".dokod-settings-pane-body") ?? scrollerRef.current;
    if (!container || !scroller) return;
    const layout = () => {
      const boxes = Array.from(container.querySelectorAll<HTMLTextAreaElement>("textarea[data-preference-note]"));
      if (boxes.length === 0) return;
      const scrollTop = scroller.scrollTop;
      const boxScroll = boxes.map(box => box.scrollTop);
      const metrics = boxes.map(box => {
        const style = getComputedStyle(box);
        const borderY = parseFloat(style.borderTopWidth) + parseFloat(style.borderBottomWidth);
        const line = parseFloat(style.lineHeight) || 20;
        const chrome = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom) + borderY;
        return { borderY, line, chrome };
      });
      const bottomPad = parseFloat(getComputedStyle(scroller, "::after").height) || 0;
      for (const box of boxes) {
        box.style.height = "0px";
      }
      const needs = boxes.map((box, i) => Math.max(NOTE_MIN_HEIGHT, box.scrollHeight + metrics[i]!.borderY));
      for (const box of boxes) {
        box.style.height = `${NOTE_MIN_HEIGHT}px`;
      }
      const scrollerRect = scroller.getBoundingClientRect();
      const containerRect = container.getBoundingClientRect();
      const top = containerRect.top - scrollerRect.top + scroller.scrollTop;
      const free = scroller.clientHeight - top - bottomPad - containerRect.height;
      const extra = needs.map(need => need - NOTE_MIN_HEIGHT);
      // Water-fill: find the share L such that sum(min(extra, L)) fits in the free height.
      let level = Infinity;
      if (extra.reduce((a, b) => a + b, 0) > free) {
        const sorted = [...extra].sort((a, b) => a - b);
        let remaining = Math.max(0, free);
        level = 0;
        for (let i = 0; i < sorted.length; i += 1) {
          const share = remaining / (sorted.length - i);
          if (sorted[i] <= share) remaining -= sorted[i];
          else {
            level = share;
            break;
          }
          level = sorted[i];
        }
      }
      for (let i = 0; i < boxes.length; i += 1) {
        let height = NOTE_MIN_HEIGHT + Math.min(extra[i]!, level);
        if (height < needs[i]!) {
          // Capped: show whole lines so none is cut in half at the bottom border.
          const { line, chrome } = metrics[i]!;
          height = Math.max(NOTE_MIN_HEIGHT, Math.floor((height - chrome) / line) * line + chrome);
        }
        boxes[i]!.style.height = `${Math.floor(height)}px`;
      }
      for (let i = 0; i < boxes.length; i += 1) {
        boxes[i]!.scrollTop = boxScroll[i]!;
      }
      scroller.scrollTop = scrollTop;
    };
    layout();
    container.addEventListener(PREFERENCE_NOTE_RESIZE_EVENT, layout);
    // Save bars and error messages can change the available space without a keystroke.
    let frame = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(layout);
    });
    observer.observe(scroller);
    observer.observe(container);
    return () => {
      container.removeEventListener(PREFERENCE_NOTE_RESIZE_EVENT, layout);
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [containerRef, scrollerRef]);
}
