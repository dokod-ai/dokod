import type { VoiceCallRecord } from "@dokod/sdk";
import { PhoneLinedIcon } from "@dokod/ui-system/icons/system-icons";
import { useDokodI18n } from "../../i18n";
import { useCopyFeedback } from "../useCopyFeedback";
import { AssistantMessageFooter } from "./AssistantMessageFooter";
import { useReferenceRowAttributes } from "./ConversationMessagesContext";
import { messageCopyFeedback } from "./MessageActionTooltip";
import { QuoteSource } from "./QuoteSource";
import { callClock, callDurationInWords } from "./voiceCallRecord";

/** An ended call on the owner's side of the conversation: how long it was, then what came of it. */
export function VoiceCallRecordRow({ call, createdAt }: { call: VoiceCallRecord; createdAt: string }) {
  const { t, locale } = useDokodI18n();
  const { copied, copy } = useCopyFeedback();
  const row = useReferenceRowAttributes();
  const clock = callClock(call.durationSeconds);
  const ended = t("common.voiceCall.ended");
  const copyText = [`${clock} ${ended}`, call.summary].filter(Boolean).join("\n\n");
  return (
    <div {...row} className="chat-row chat-user" data-message-role="user">
      <div className="chat-message-anchor">
        <QuoteSource role="user" className="chat-voice-call">
          <div className="chat-voice-call__head">
            <PhoneLinedIcon size={14} aria-hidden className="rotate-[135deg]" />
            <span className="sr-only">
              {t("common.voiceCall.endedAfter", { duration: callDurationInWords(call.durationSeconds, locale) })}
            </span>
            <span aria-hidden className="tabular-nums">{clock}</span>
            <span aria-hidden>{ended}</span>
          </div>
          {call.summary ? (
            <p className="chat-voice-call__summary">{call.summary}</p>
          ) : call.summarizing ? (
            <div className="chat-voice-call__writing" role="status" aria-label={t("common.voiceCall.summarizing")}>
              <span /><span /><span />
            </div>
          ) : null}
        </QuoteSource>
        <AssistantMessageFooter
          copy={{
            label: t("common.chat.messages.copyMessage"),
            copied,
            onCopy: (anchor) => void copy(copyText, messageCopyFeedback(anchor)),
          }}
          createdAt={createdAt}
        />
      </div>
    </div>
  );
}
