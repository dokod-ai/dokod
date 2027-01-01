import type { HandoffQuestionOption } from "@dokod/sdk";
import { CheckIcon } from "@dokod/ui-system/icons";
import { AgentMessageMarkdown } from "./ChatMarkdown";
import { QuestionOptionCopy } from "./QuestionOptionCopy";

function ReceiptMark({ picked }: { picked: boolean }) {
  return (
    <span className="dokod-question-receipt__option-mark" aria-hidden>
      {picked ? <CheckIcon size={12} /> : <span className="dokod-question-receipt__option-dot" />}
    </span>
  );
}

/** A settled question as it was asked: the prompt, every option with the picked ones marked, and the written answer. */
export function QuestionReceipt({
  prompt,
  context = [],
  options,
  pickedIds,
  writtenAnswer,
  onLinkClick,
}: {
  prompt: string;
  context?: readonly string[];
  options: readonly HandoffQuestionOption[];
  pickedIds: readonly string[];
  writtenAnswer?: string;
  onLinkClick?: (href: string) => void;
}) {
  return (
    <div className="dokod-question-receipt">
      {prompt ? (
        <div className="dokod-question-receipt__prompt">
          <AgentMessageMarkdown content={prompt} onLinkClick={onLinkClick} />
        </div>
      ) : null}
      {context.filter(Boolean).map((content, index) => (
        <div key={index} className="dokod-question-receipt__context">
          <AgentMessageMarkdown content={content} onLinkClick={onLinkClick} />
        </div>
      ))}
      {options.length > 0 || writtenAnswer ? (
        <div className="dokod-question-receipt__options">
          {options.map((option) => {
            const picked = pickedIds.includes(option.id);
            return (
              <div
                key={option.id}
                className="dokod-question-receipt__option"
                data-picked={picked ? "true" : undefined}
              >
                <ReceiptMark picked={picked} />
                <QuestionOptionCopy option={{ ...option, recommended: false }} />
              </div>
            );
          })}
          {writtenAnswer ? (
            <div className="dokod-question-receipt__option" data-picked="true">
              <ReceiptMark picked />
              <div className="dokod-question-receipt__custom-answer">
                <AgentMessageMarkdown content={writtenAnswer} plainFormatting onLinkClick={onLinkClick} />
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
