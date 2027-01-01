import "./assistant.css";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { signalBootReady } from "../../../host/bootLoader";
import { useDokodI18n } from "../../../i18n";
import { AgentComposerDock, AgentTimelineViewport } from "../../../shared/chat/ChatLayout";
import { AgentPromptComposer, type PromptComposerLabels } from "../../../shared/chat/PromptEditor";
import {
  appendLightTrialTurn,
  resolveLightTrialContinuation,
  type LightTrialConversation,
  type LightTrialStarterId,
} from "../domain/lightTrialConversation";
import {
  clearSignedOutAssistantDraft,
  markCasualChatOpeningSeen,
  peekSignedOutAssistantDraft,
  peekSignedOutLightTrialTurns,
  writeSignedOutAssistantDraft,
  writeSignedOutLightTrialTurns,
  writeSignedOutPostLoginIntent,
} from "../../../shared/signedOutAssistantDraft";
import { AssistantEmptyOpening } from "./AssistantEmptyOpening";
import { AssistantHomeLayout } from "./AssistantHomeLayout";

export function SignedOutAssistantPage({
  onRequireSignIn,
  onDraftStagedChange,
  stageDraftRef,
}: {
  onRequireSignIn(): void;
  onDraftStagedChange?: (staged: boolean) => void;
  stageDraftRef?: { current: () => boolean };
}) {
  const { t } = useDokodI18n();
  const [draftText, setDraftText] = useState(() => peekSignedOutAssistantDraft() ?? "");
  const [lightTrial, setLightTrial] = useState<LightTrialConversation | null>(() => {
    const restored = peekSignedOutLightTrialTurns();
    if (!restored || restored.length === 0) return null;
    return {
      accountId: "",
      scopeKey: "signed-out",
      routerId: "",
      turns: restored.map((turn) => ({ ...turn, settled: true })),
    };
  });
  const draftTextRef = useRef(draftText);
  draftTextRef.current = draftText;
  const lightTrialRef = useRef(lightTrial);
  lightTrialRef.current = lightTrial;
  const lightTrialSeqRef = useRef(lightTrial?.turns.length ?? 0);
  const stagedInStorageRef = useRef(Boolean(draftText.trim()));

  useEffect(() => {
    onDraftStagedChange?.(stagedInStorageRef.current);
  }, [onDraftStagedChange]);

  const stageDraft = useCallback((): boolean => {
    const liveDraft = draftTextRef.current;
    const textToStage = liveDraft.trim()
      ? liveDraft
      : (() => {
          const continuation = resolveLightTrialContinuation(lightTrialRef.current);
          return continuation.mode === "text" ? continuation.text : "";
        })();
    const ok = writeSignedOutAssistantDraft(textToStage);
    stagedInStorageRef.current = ok;
    onDraftStagedChange?.(ok);
    return ok;
  }, [onDraftStagedChange]);

  useEffect(() => {
    if (!stageDraftRef) return;
    stageDraftRef.current = stageDraft;
    return () => {
      stageDraftRef.current = () => false;
    };
  }, [stageDraft, stageDraftRef]);

  const handleDraftChange = useCallback(
    (next: string) => {
      draftTextRef.current = next;
      setDraftText(next);
      if (!next.trim()) {
        clearSignedOutAssistantDraft();
        stagedInStorageRef.current = false;
        onDraftStagedChange?.(false);
        return;
      }
      if (stagedInStorageRef.current) {
        const ok = writeSignedOutAssistantDraft(next);
        stagedInStorageRef.current = ok;
        onDraftStagedChange?.(ok);
      }
    },
    [onDraftStagedChange],
  );

  const stageDraftAndRequireSignIn = useCallback(() => {
    stageDraft();
    onRequireSignIn();
  }, [onRequireSignIn, stageDraft]);

  const stageSetupIntentAndRequireSignIn = useCallback(() => {
    writeSignedOutPostLoginIntent("setup-computer");
    stageDraftAndRequireSignIn();
  }, [stageDraftAndRequireSignIn]);

  const recordLightTrialTurn = useCallback(
    (input: {
      readonly userText: string;
      readonly source: "starter" | "manual";
      readonly starterId?: LightTrialStarterId;
    }) => {
      lightTrialSeqRef.current += 1;
      const next = appendLightTrialTurn(lightTrialRef.current, {
        id: `signed-out-trial-${lightTrialSeqRef.current}`,
        accountId: "",
        scopeKey: "signed-out",
        routerId: "",
        userText: input.userText,
        source: input.source,
        starterId: input.starterId,
      });
      lightTrialRef.current = next;
      setLightTrial(next);
      writeSignedOutLightTrialTurns(next.turns);
      if (input.starterId === "casual-chat") {
        markCasualChatOpeningSeen();
      }
    },
    [],
  );

  const handleSelectStarter = useCallback(
    (prompt: string, starterId: LightTrialStarterId): boolean => {
      if (starterId === "setup-agent") {
        stageSetupIntentAndRequireSignIn();
        return false;
      }
      if (starterId === "github-repo") {
        stageDraftAndRequireSignIn();
        return false;
      }
      const trimmed = prompt.trim();
      if (!trimmed) return false;
      recordLightTrialTurn({
        userText: trimmed,
        source: "starter",
        starterId,
      });
      return true;
    },
    [recordLightTrialTurn, stageDraftAndRequireSignIn, stageSetupIntentAndRequireSignIn],
  );

  const handleSend = useCallback((): boolean => {
    const trimmed = draftTextRef.current.trim();
    if (!trimmed) return false;
    recordLightTrialTurn({
      userText: trimmed,
      source: "manual",
    });
    draftTextRef.current = "";
    setDraftText("");
    return true;
  }, [recordLightTrialTurn]);

  const labels = useMemo<PromptComposerLabels>(
    () => ({
      input: t("assistant.composer.inputLabel"),
      placeholder: t("assistant.composer.signedOutPlaceholder"),
      attach: t("assistant.composer.attach"),
      send: t("assistant.composer.send"),
      sending: t("assistant.composer.sending"),
      cancel: t("assistant.composer.cancel"),
      removeAttachment: (name) => t("assistant.composer.removeAttachment", { name }),
      attachmentStatus: (status) =>
        ({ pending: "", uploading: "", ready: "", failed: t("agent.composer.uploadFailed") })[
          status
        ] ?? status,
    }),
    [t],
  );
  useEffect(() => {
    signalBootReady();
  }, []);

  return (
    <AssistantHomeLayout hideRightRail inbox={null} tasks={null}>
      <AgentTimelineViewport>
        <AssistantEmptyOpening
          resetKey="signed-out"
          signedOut
          lightTrial={lightTrial}
          lightTrialReadiness="needs_install"
          onConfigureLightTrial={stageSetupIntentAndRequireSignIn}
          onSelectStarter={handleSelectStarter}
        />
      </AgentTimelineViewport>
      <AgentComposerDock>
        <AgentPromptComposer
          layout="dock"
          controlsPlacement="prompt-input"
          composerLayout="two-row"
          value={draftText}
          onChange={handleDraftChange}
          onSend={handleSend}
          onCancel={() => {}}
          onFiles={stageDraftAndRequireSignIn}
          longPasteAsText
          onRemoveAttachment={() => {}}
          attachments={[]}
          submitting={false}
          labels={labels}
        />
      </AgentComposerDock>
    </AssistantHomeLayout>
  );
}
