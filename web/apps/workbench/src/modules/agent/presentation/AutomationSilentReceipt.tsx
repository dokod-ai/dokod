import "./automationBubble.css";
import { QuickTooltip } from "@dokod/ui-system/components/tooltip";
import { SuccessFilledIcon } from "@dokod/ui-system/icons/system-icons";
import { useDokodI18n } from "../../../i18n";
import {
  formatCompactMessageTimestamp,
  formatFullMessageTimestamp,
} from "../../../shared/chat/messageTimestamp";
import type { ConversationMessage } from "../contract";

/** The line under an automation bubble whose Run finished without a reply. */
export function AutomationSilentReceipt({ message }: { message: ConversationMessage }) {
  const { t, locale } = useDokodI18n();
  const triggeredAt = message.occurredAtUnixMs || message.createdAtUnixMs;
  return (
    <div className="dokod-automation-receipt" data-agent-annotation-exclude="true">
      <QuickTooltip label={formatFullMessageTimestamp(triggeredAt, locale) || undefined}>
        <span className="dokod-automation-receipt__ran">
          <SuccessFilledIcon size={12} aria-hidden />
          <span>
            {t("agent.conversation.automationReceipt.ran", {
              time: formatCompactMessageTimestamp(triggeredAt, locale),
            })}
          </span>
          <span className="dokod-automation-receipt__separator" aria-hidden />
        </span>
      </QuickTooltip>
      <span>{t("agent.conversation.automationReceipt.noActionNeeded")}</span>
    </div>
  );
}
