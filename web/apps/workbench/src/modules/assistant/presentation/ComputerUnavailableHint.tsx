import type { ReactElement } from "react";
import { QuickTooltip } from "@dokod/ui-system/components/tooltip";
import { useDokodI18n } from "../../../i18n";
import type { ComputerUnavailable } from "../../computer-directory/contract";

/** What to do about a computer that cannot be chosen now; undefined for one that can. */
export function useComputerUnavailableText(): (reason: ComputerUnavailable | null) => string | undefined {
  const { t } = useDokodI18n();
  return (reason) => (reason ? t(`assistant.computerUnavailable.${reason}`) : undefined);
}

/** Explains a disabled choice on hover. The wrapper takes the pointer: a disabled control gets no pointer events. */
export function ComputerUnavailableHint({ text, children }: { text: string | undefined; children: ReactElement }) {
  if (!text) return children;
  return (
    <QuickTooltip label={text} side="right" onceKey={false}>
      <div className="min-w-0 cursor-not-allowed [&>*]:pointer-events-none">{children}</div>
    </QuickTooltip>
  );
}
