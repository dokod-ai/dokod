import { OverflowTooltip } from "@dokod/ui-system/components/tooltip";
import { shortModelLabel } from "./compactModelLabel";

/** Only the visible text is shortened. A parent tooltip can supply the title instead. */
export function ModelLabel({ label, display = shortModelLabel(label), title, className }: {
  label: string;
  display?: string;
  title?: string | null;
  className?: string;
}) {
  const hover = title === undefined ? label : title ?? undefined;
  const content = display === label ? (
    <span className={className}>{label}</span>
  ) : (
    <span
      className={className}
      onCopy={event => {
        // Leave partial selections and copies spanning other content alone.
        const selection = window.getSelection();
        if (!selection || !event.currentTarget.contains(selection.anchorNode) ||
            !event.currentTarget.contains(selection.focusNode) || selection.toString() !== display) return;
        event.clipboardData.setData("text/plain", label);
        event.preventDefault();
      }}
    >
      <span aria-hidden="true">{display}</span>
      <span className="sr-only select-none">{label}</span>
    </span>
  );
  if (!hover) return content;
  return (
    <OverflowTooltip label={hover} alwaysShow={hover !== display}>
      {content}
    </OverflowTooltip>
  );
}
