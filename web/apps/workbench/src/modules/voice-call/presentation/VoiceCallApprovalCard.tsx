import { useService } from "@dokod/infra/di";
import { Button } from "@dokod/ui-system/components/button";
import { CheckIcon } from "@dokod/ui-system/icons";

import { useDokodI18n } from "../../../i18n";
import { InteractiveCard } from "../../../shared/chat/InteractiveCard";
import { stripMarkdownForPlainText } from "../../../shared/chat/textPreview";
import { usePaneSnapshot } from "../../../shared/useVisibleSnapshot";
import { IVoiceCall } from "../contract";

/** The title is Markdown, of which only the command it names matters here. */
function Title({ title }: { readonly title: string }) {
  return title
    .split(/`([^`]+)`/u)
    .map((part, index) => (index % 2 ? <code key={index}>{part}</code> : part));
}

/** The request doko waits on, as the main conversation shows it. */
export function VoiceCallApprovalCard() {
  const { t } = useDokodI18n();
  const call = useService(IVoiceCall);
  const { approval, answering, phase, muted } = usePaneSnapshot(call.store);
  if (!approval) return null;
  const label = t("agent.interaction.approvalTitle");
  return (
    <div className="dokod-voice-call__approval">
      <InteractiveCard
        cardId={`voice-call-${approval.id}`}
        status="pending"
        label={label}
        statusLabel={label}
        summary={label}
        footer={approval.options.map((option, index) => (
          <Button
            key={option.optionId}
            type="button"
            size="sm"
            variant={index === 0 ? "default" : "secondary"}
            disabled={answering}
            onClick={() => call.answer(option.optionId)}
          >
            {index === 0 ? <CheckIcon aria-hidden size={14} /> : null}
            {stripMarkdownForPlainText(option.label)}
          </Button>
        ))}
      >
        <Title title={approval.title} />
      </InteractiveCard>
      {phase === "live" && !muted ? <p>{t("common.voiceCall.answerByVoice")}</p> : null}
    </div>
  );
}
