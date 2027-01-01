import "./voiceCall.css";
import { useEffect, useReducer, useState } from "react";
import { useService } from "@dokod/infra/di";
import { BareIconButton } from "@dokod/ui-system/components/bare-icon-button";
import { Popover, PopoverContent, PopoverTrigger } from "@dokod/ui-system/components/popover";
import { ChevronDownIcon, MicIcon, MicOffIcon, PhoneLinedIcon } from "@dokod/ui-system/icons";

import { useDokodI18n } from "../../../i18n";
import { QuickTooltip } from "../../../shared/QuickTooltip";
import { usePaneSnapshot, usePaneVisibility } from "../../../shared/useVisibleSnapshot";
import { AssistantProfileAvatar } from "../../assistant/presentation/AssistantAvatar";
import { IVoiceCall } from "../contract";
import { VoiceCallApprovalCard } from "./VoiceCallApprovalCard";

function CallTime({ since }: { readonly since: number }) {
  const visible = usePaneVisibility();
  const [, tick] = useReducer((count: number) => count + 1, 0);
  const elapsed = Math.max(0, Date.now() - since);
  useEffect(() => {
    if (!visible) return;
    const timer = setTimeout(tick, 1_000 - (elapsed % 1_000));
    return () => clearTimeout(timer);
  });
  const seconds = Math.floor(elapsed / 1_000);
  return (
    <span role="timer" className="tabular-nums">
      {String(Math.floor(seconds / 60)).padStart(2, "0")}:{String(seconds % 60).padStart(2, "0")}
    </span>
  );
}

/** Opens and closes the request under the topbar. A new request opens by itself. */
function ApprovalPopover({ approvalId }: { readonly approvalId: string }) {
  const { t } = useDokodI18n();
  const [closedId, setClosedId] = useState("");
  return (
    <Popover open={closedId !== approvalId} onOpenChange={(open) => setClosedId(open ? "" : approvalId)}>
      <PopoverTrigger asChild>
        <button type="button" className="dokod-voice-call__waiting">
          {t("common.voiceCall.waiting")}
          <ChevronDownIcon aria-hidden size={12} />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        className="w-[324px] p-[10px]"
        // The caller goes on with what they were doing; only the trigger or an answer closes it.
        onOpenAutoFocus={(event) => event.preventDefault()}
        onInteractOutside={(event) => event.preventDefault()}
      >
        <VoiceCallApprovalCard />
      </PopoverContent>
    </Popover>
  );
}

/** Mute, time and hang up: spread out under the avatar in the rail, one small bar in the topbar. */
export default function VoiceCallControls({ placement }: { readonly placement: "rail" | "topbar" }) {
  const { t } = useDokodI18n();
  const call = useService(IVoiceCall);
  const { phase, connectedAt, speaking, working, muted, approval } = usePaneSnapshot(call.store);
  const rail = placement === "rail";
  const live = phase === "live";
  const voice = !live
    ? "quiet"
    : speaking
      ? "speaking"
      : working && !approval
        ? "working"
        : muted
          ? "quiet"
          : "listening";
  const muteLabel = t(muted ? "common.voiceCall.unmute" : "common.voiceCall.mute");
  const status = !live ? phase : approval ? "waiting" : muted ? "muted" : "connected";
  const time = connectedAt ? <CallTime since={connectedAt} /> : null;

  const mute = (
    <QuickTooltip label={muteLabel}>
      <BareIconButton
        aria-label={muteLabel}
        data-muted={muted || undefined}
        className={`dokod-voice-call__mute rounded-full ${rail ? "size-8" : "size-6"}`}
        onClick={() => call.toggleMuted()}
      >
        {muted ? <MicOffIcon aria-hidden className="size-4" /> : <MicIcon aria-hidden className="size-4" />}
      </BareIconButton>
    </QuickTooltip>
  );
  const hangUp = (
    <QuickTooltip label={t("common.voiceCall.hangUp")}>
      <BareIconButton
        aria-label={t("common.voiceCall.hangUp")}
        className={`dokod-voice-call__hang-up rounded-full ${rail ? "size-8" : "size-6"}`}
        onClick={() => call.hangUp()}
      >
        <PhoneLinedIcon aria-hidden className={`rotate-[135deg] ${rail ? "size-4" : "size-3.5"}`} />
      </BareIconButton>
    </QuickTooltip>
  );

  return (
    <div
      role="group"
      aria-label={t("common.voiceCall.label")}
      className={`dokod-voice-call dokod-voice-call--${placement}`}
    >
      {/* Turns change every few seconds, so only what the user has to know is read out. */}
      <span role="status" className="sr-only">
        {t(`common.voiceCall.${status}`)}
      </span>
      {rail ? (
        <>
          {mute}
          <span className="dokod-voice-call__state">
            <span aria-hidden className="dokod-voice-call__voice" data-voice={voice}>
              <i /><i /><i /><i /><i />
            </span>
            {live ? null : <span aria-hidden className="truncate">{t(`common.voiceCall.${phase}`)}</span>}
          </span>
          {time}
          {hangUp}
        </>
      ) : (
        <>
          <AssistantProfileAvatar size={22} animated={false} className="size-[22px]" />
          {live ? time : <span aria-hidden>{t(`common.voiceCall.${phase}`)}</span>}
          {approval ? <ApprovalPopover approvalId={approval.id} /> : null}
          <span aria-hidden className="dokod-voice-call__divider" />
          {mute}
          {hangUp}
        </>
      )}
    </div>
  );
}
