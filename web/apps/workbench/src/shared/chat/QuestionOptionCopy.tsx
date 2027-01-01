import type { HandoffQuestionOption } from "@dokod/sdk";
import { useDokodI18n } from "../../i18n";
import { stripMarkdownForPlainText } from "./textPreview";

/** An option's label, its "Recommended" mark, and the line on what it leads to. */
export function QuestionOptionCopy({ option }: { readonly option: HandoffQuestionOption }) {
  const { t } = useDokodI18n();
  const label = stripMarkdownForPlainText(option.label, { stripFencedCode: false }) || option.label;
  return (
    <span className="dokod-inline-card__option-copy">
      <span className="dokod-inline-card__option-label">
        {label}
        {option.recommended ? (
          <>
            {" "}
            <span
              className="dokod-inline-card__pill dokod-inline-card__option-badge"
              data-tone="brand"
              data-agent-annotation-exclude="true"
            >
              {t("common.handoffs.recommended")}
            </span>
          </>
        ) : null}
      </span>
      {option.description ? (
        <span className="dokod-inline-card__option-desc">{option.description}</span>
      ) : null}
    </span>
  );
}
