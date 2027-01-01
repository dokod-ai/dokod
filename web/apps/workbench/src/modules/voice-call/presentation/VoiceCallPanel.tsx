import "./voiceCall.css";
import { memo, useState } from "react";
import { useService } from "@dokod/infra/di";

import { useDokodI18n } from "../../../i18n";
import { stripMarkdownForPlainText } from "../../../shared/chat/textPreview";
import { usePaneSnapshot } from "../../../shared/useVisibleSnapshot";
import { IVoiceCall, type VoiceCallCaption } from "../contract";
import { VoiceCallApprovalCard } from "./VoiceCallApprovalCard";

const Caption = memo(function Caption({ speaker, text }: Pick<VoiceCallCaption, "speaker" | "text">) {
  const { t } = useDokodI18n();
  return (
    <p data-speaker={speaker}>
      {/* The side a line stands on names its speaker to the eye. */}
      <span className="sr-only">{speaker === "doko" ? "doko" : t("common.voiceCall.you")}</span>{" "}
      {speaker === "doko" ? stripMarkdownForPlainText(text, { stripFencedCode: false }) : text}
    </p>
  );
});

/** What was said last. Not a live region: a screen reader would talk over the call word by word. */
function Captions() {
  const { t } = useDokodI18n();
  const call = usePaneSnapshot(useService(IVoiceCall).store);
  // The end of a call clears it at once; what it showed last leaves with the panel.
  const [shown, setShown] = useState(call);
  if (call.active && call !== shown) setShown(call);
  const { phase, muted, captions } = shown;
  return (
    <div className="dokod-voice-call__captions" data-stale={phase === "reconnecting" || undefined}>
      {captions.length > 0 ? (
        <div>
          {captions.map(({ id, speaker, text }) => (
            <Caption key={id} speaker={speaker} text={text} />
          ))}
        </div>
      ) : phase === "live" ? (
        <p key={String(muted)}>{t(`common.voiceCall.${muted ? "captionMuted" : "captionEmpty"}`)}</p>
      ) : null}
    </div>
  );
}

/** Under doko during a call: the captions, whose room never changes, and below them what doko waits for. */
export default function VoiceCallPanel() {
  const { active } = usePaneSnapshot(useService(IVoiceCall).store);
  return (
    <div className="dokod-voice-call__panel" aria-hidden={!active} inert={!active}>
      <Captions />
      <VoiceCallApprovalCard />
    </div>
  );
}
