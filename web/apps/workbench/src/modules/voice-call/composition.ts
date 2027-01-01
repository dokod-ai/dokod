import { ServiceOwnership, type ServiceRegistry } from "@dokod/infra/di";
import { createVoiceCallTransport, type DokodClient } from "@dokod/sdk";
import { toast } from "@dokod/ui-system/components/sonner";

import { t } from "../../i18n";
import { retryDynamicImport } from "../../shared/preloadableLazy";
import { holdMicrophone } from "../../shared/voiceInput/microphoneHold";
import { desktopVoiceInputBridge } from "../../shared/voiceInput/voiceInputSupport";
import { desktopWindowChromeBridge } from "../desktop-window/contract";
import type { SettingsService } from "../settings/contract";
import { VoiceCall, type VoiceCallNotice } from "./application/voiceCall";
import { IVoiceCall } from "./contract";

const NOTICES = {
  "no-conversation": "common.voiceCall.noConversation",
  "not-connected": "common.voiceCall.notConnected",
  interrupted: "common.voiceCall.interrupted",
  unavailable: "common.voiceCall.unavailable",
  "answer-failed": "common.voiceCall.answerFailed",
  "microphone-denied": "common.chat.composer.voice.notice.microphoneDenied",
  "microphone-missing": "common.chat.composer.voice.notice.microphoneMissing",
  "microphone-failed": "common.voiceCall.microphoneFailed",
} as const satisfies Record<VoiceCallNotice, string>;

export function registerVoiceCallServices(
  registry: ServiceRegistry,
  dokod: DokodClient,
  settings: Pick<SettingsService, "store">,
): void {
  let shown: string | number | undefined;
  const call = new VoiceCall({
    transport: createVoiceCallTransport((url) => new WebSocket(url), globalThis.location.origin),
    openAudio: async (...args) => {
      const { openCallAudio } = await retryDynamicImport(() => import("./infrastructure/web/callAudio"));
      return openCallAudio(...args);
    },
    readVoice: () => settings.store.preferences.callVoice,
    answerApproval: ({ threadId, runId, id }, optionId, signal) =>
      dokod.assistant.answerVoiceInteraction(threadId, runId, id, { optionId }, signal),
    holdMicrophone,
    notify(notice) {
      // Not one notice updated in place: one that is just fading out would take the new text with it.
      if (shown !== undefined) toast.dismiss(shown);
      shown = undefined;
      if (!notice) return;
      // In the desktop app the operating system decides, not a browser.
      const message = t(
        notice === "microphone-denied" && desktopVoiceInputBridge()
          ? "common.voiceCall.microphoneDeniedDesktop"
          : NOTICES[notice],
      );
      if (notice === "no-conversation") {
        shown = toast.info(message);
        return;
      }
      const redial = notice === "not-connected" || notice === "interrupted";
      shown = toast.error(message, {
        action: redial ? { label: t("common.voiceCall.redial"), onClick: () => call.start() } : undefined,
      });
    },
    onPageLeave(leave) {
      window.addEventListener("pagehide", leave);
      const releaseWindow = desktopWindowChromeBridge()?.onClose?.(leave);
      return () => {
        window.removeEventListener("pagehide", leave);
        releaseWindow?.();
      };
    },
  });
  registry.registerInstance(IVoiceCall, call, { ownership: ServiceOwnership.Owned });
}
