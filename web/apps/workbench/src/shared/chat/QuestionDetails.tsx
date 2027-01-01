import { useId, useState } from "react";
import { Button } from "@dokod/ui-system/components/button";
import { ChevronRightIcon } from "@dokod/ui-system/icons";
import { useDokodI18n } from "../../i18n";
import { AgentMessageMarkdown } from "./ChatMarkdown";

/** A question's longer details, collapsed until asked for. Key it by question so each one starts collapsed. */
export function QuestionDetails({
  content,
  onLinkClick,
}: {
  readonly content: string;
  readonly onLinkClick?: (href: string) => void;
}) {
  const { t } = useDokodI18n();
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <div className="dokod-question-card__details">
      <Button
        type="button"
        variant="ghost"
        size="xs"
        className="dokod-question-card__details-toggle"
        data-agent-transcript-scroll-away-intent
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((value) => !value)}
      >
        <ChevronRightIcon size={14} aria-hidden />
        {open ? t("common.handoffs.hideDetails") : t("common.handoffs.showDetails")}
      </Button>
      <div id={id} className="dokod-reveal-grid" data-open={open} inert={!open}>
        <div className="dokod-reveal-clip">
          <div className="dokod-question-card__body dokod-question-card__details-body">
            <AgentMessageMarkdown content={content} onLinkClick={onLinkClick} />
          </div>
        </div>
      </div>
    </div>
  );
}
