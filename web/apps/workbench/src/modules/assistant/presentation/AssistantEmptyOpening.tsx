import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useDokodI18n } from "../../../i18n";
import { ChatInlineChoiceButton } from "../../../shared/chat/ChatInlineChoiceButton";
import {
  hasSeenCasualChatOpening,
  markCasualChatOpeningSeen,
} from "../../../shared/signedOutAssistantDraft";
import type { AssistantSettingsSection, IAssistantService } from "../contract";
import {
  EMPTY_OPENING_STARTER_IDS,
  type EmptyOpeningStarterId,
  type LightTrialConversation,
  type LightTrialStarterId,
} from "../domain/lightTrialConversation";
import type { AssistantAgentInstall } from "./AssistantAgentInstall";
import type { AssistantChatSetup } from "./useAssistantChatSetup";
import { AssistantEmptyConfigChip } from "./AssistantEmptyConfigChip";
import {
  AssistantLightTrialView,
  type LightTrialHostReadiness,
} from "./AssistantLightTrialView";

export { EMPTY_OPENING_STARTER_IDS, type EmptyOpeningStarterId };

const STARTER_TRANSLATION_KEYS: Readonly<Record<EmptyOpeningStarterId, string>> = {
  "casual-chat": "assistant.opening.starters.casualChat",
  "setup-agent": "assistant.opening.starters.setupAgent",
};

type EmptyOpeningStage =
  | "signed_out"
  | "needs_install"
  | "needs_auth"
  | "ready";

const GREETING_TRANSLATION_KEYS: Readonly<Record<EmptyOpeningStage, string>> = {
  signed_out: "assistant.opening.greetingSignedOut",
  needs_install: "assistant.opening.greetingNeedsSetup",
  needs_auth: "assistant.opening.greetingNeedsAuth",
  ready: "assistant.opening.greeting",
};

function resolveLightTrialReadiness(
  agentInstall: AssistantAgentInstall,
): LightTrialHostReadiness {
  if (agentInstall.computerSetupStage !== "idle") return "installing";
  if (agentInstall.installation !== "installed") return "needs_install";
  return agentInstall.agentReady ? "ready" : "needs_auth";
}

function resolveEmptyOpeningStage({
  signedOut,
  agentInstall,
  lightTrialReadiness,
}: {
  readonly signedOut?: boolean;
  readonly agentInstall?: AssistantAgentInstall;
  readonly lightTrialReadiness?: LightTrialHostReadiness;
}): EmptyOpeningStage {
  if (signedOut) return "signed_out";
  if (agentInstall) {
    if (agentInstall.installation === "unknown") return "ready";
    if (agentInstall.installation === "installed") {
      return agentInstall.agentReady ? "ready" : "needs_auth";
    }
    return "needs_install";
  }
  if (
    lightTrialReadiness === "needs_install" ||
    lightTrialReadiness === "installing"
  ) {
    return "needs_install";
  }
  if (lightTrialReadiness === "needs_auth") {
    return "needs_auth";
  }
  return "ready";
}

/**
 * In-stream conversational light opening for empty Assistant conversations.
 * Adapts greeting copy and starter pills to auth & computer/Agent readiness,
 * and omits the one-time casual-chat introduction once the user has seen it.
 */
export function AssistantEmptyOpening({
  resetKey,
  prelude = false,
  signedOut = false,
  casualChatSeen,
  disabled = false,
  configSlot,
  configProps,
  lightTrial,
  lightTrialReadiness,
  agentInstall,
  chatSetup,
  onConfigureLightTrial,
  onPreloadConfigureLightTrial,
  onSelectStarter,
}: {
  readonly resetKey?: string;
  /** Read-only prelude rendered above real conversation messages after light-trial handoff. */
  readonly prelude?: boolean;
  readonly signedOut?: boolean;
  readonly casualChatSeen?: boolean;
  readonly disabled?: boolean;
  readonly configSlot?: ReactNode;
  readonly configProps?: {
    readonly service: IAssistantService;
    readonly onOpenSettings: (section?: AssistantSettingsSection) => void;
    readonly onPreloadSettings?: () => void;
  };
  readonly lightTrial?: LightTrialConversation | null;
  readonly lightTrialReadiness?: LightTrialHostReadiness;
  readonly agentInstall?: AssistantAgentInstall;
  readonly chatSetup?: AssistantChatSetup | null;
  readonly onConfigureLightTrial?: () => void;
  readonly onPreloadConfigureLightTrial?: () => void;
  readonly onSelectStarter?: (
    prompt: string,
    starterId: LightTrialStarterId,
  ) => boolean | Promise<boolean>;
}) {
  const { t } = useDokodI18n();
  const mountedRef = useRef(true);
  const [dismissedIds, setDismissedIds] = useState<ReadonlySet<EmptyOpeningStarterId>>(
    () => new Set(),
  );
  const [storedCasualChatSeen, setStoredCasualChatSeen] = useState<boolean>(() =>
    hasSeenCasualChatOpening(),
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const openingStage = prelude
    ? "ready"
    : resolveEmptyOpeningStage({
        signedOut,
        agentInstall,
        lightTrialReadiness,
      });
  const effectiveLightTrialReadiness = prelude
    ? "ready"
    : agentInstall
      ? resolveLightTrialReadiness(agentInstall)
      : lightTrialReadiness;
  const hasLightTrial = Boolean(lightTrial && effectiveLightTrialReadiness);
  const prevHasLightTrialRef = useRef(hasLightTrial);

  // Reset per-pill dismissal when switching conversation scopes, and refresh
  // the persisted casual-chat-seen flag across signed-out -> signed-in transitions.
  useEffect(() => {
    setDismissedIds(new Set());
    setStoredCasualChatSeen(hasSeenCasualChatOpening());
  }, [resetKey]);

  // Exiting light trial restores remaining starter pills cleanly for the empty view.
  useEffect(() => {
    const wasInLightTrial = prevHasLightTrialRef.current;
    prevHasLightTrialRef.current = hasLightTrial;
    if (wasInLightTrial && !hasLightTrial) {
      setDismissedIds(new Set());
      setStoredCasualChatSeen(hasSeenCasualChatOpening());
    }
  }, [hasLightTrial]);

  const effectiveDismissedIds = useMemo(() => {
    if (!lightTrial?.turns.length) return dismissedIds;
    const merged = new Set<EmptyOpeningStarterId>(dismissedIds);
    for (const turn of lightTrial.turns) {
      if (
        turn.starterId === "casual-chat" ||
        turn.starterId === "setup-agent"
      ) {
        merged.add(turn.starterId);
      }
    }
    return merged;
  }, [dismissedIds, lightTrial?.turns]);

  const effectiveCasualChatSeen =
    casualChatSeen ?? (storedCasualChatSeen || effectiveDismissedIds.has("casual-chat"));
  const hideSetupAfterCasualChat =
    effectiveDismissedIds.has("casual-chat") || hasLightTrial;

  const visibleStarters = useMemo(() => {
    if (hasLightTrial || openingStage === "ready") return [];
    if (openingStage === "needs_auth") {
      return effectiveDismissedIds.has("setup-agent")
        ? []
        : [
            {
              id: "setup-agent" as const,
              label: t("assistant.opening.trial.completeSetupAction"),
            },
          ];
    }
    const orderedIds: readonly EmptyOpeningStarterId[] =
      openingStage === "needs_install"
        ? ["setup-agent", "casual-chat"]
        : EMPTY_OPENING_STARTER_IDS;
    return orderedIds
      .filter((id) => {
        if (effectiveDismissedIds.has(id)) return false;
        if (
          id === "casual-chat" &&
          openingStage !== "signed_out" &&
          effectiveCasualChatSeen
        ) {
          return false;
        }
        if (id === "setup-agent" && hideSetupAfterCasualChat) return false;
        return true;
      })
      .map((id) => ({
        id,
        label: t(STARTER_TRANSLATION_KEYS[id]),
      }));
  }, [
    effectiveCasualChatSeen,
    effectiveDismissedIds,
    hasLightTrial,
    hideSetupAfterCasualChat,
    openingStage,
    t,
  ]);

  const handlePickStarter = useCallback(
    (id: EmptyOpeningStarterId, prompt: string) => {
      if (disabled || effectiveDismissedIds.has(id) || !onSelectStarter) return;
      // "setup-agent" opens a setup modal/page rather than sending a chat turn;
      // keep the pill visible so canceling the modal never leaves a dead end.
      if (id === "setup-agent") {
        void Promise.resolve(onSelectStarter(prompt, id));
        return;
      }
      setDismissedIds((prev) => {
        if (prev.has(id)) return prev;
        const next = new Set(prev);
        next.add(id);
        return next;
      });
      void Promise.resolve(onSelectStarter(prompt, id))
        .then((accepted) => {
          if (accepted) {
            if (id === "casual-chat") {
              markCasualChatOpeningSeen();
              if (mountedRef.current) setStoredCasualChatSeen(true);
            }
          } else if (mountedRef.current) {
            setDismissedIds((prev) => {
              if (!prev.has(id)) return prev;
              const next = new Set(prev);
              next.delete(id);
              return next;
            });
          }
        })
        .catch(() => {
          if (mountedRef.current) {
            setDismissedIds((prev) => {
              if (!prev.has(id)) return prev;
              const next = new Set(prev);
              next.delete(id);
              return next;
            });
          }
        });
    },
    [disabled, effectiveDismissedIds, onSelectStarter],
  );

  const preloadSetupAgent = useCallback(() => {
    onPreloadConfigureLightTrial?.();
    agentInstall?.preloadInstallDialog?.();
  }, [agentInstall, onPreloadConfigureLightTrial]);

  return (
    <>
      <div
        className="dokod-assistant-opening"
        data-has-light-trial={hasLightTrial ? "true" : undefined}
        data-prelude={prelude ? "true" : undefined}
        data-testid={prelude ? "assistant-opening-prelude" : "assistant-empty-opening"}
      >
        <div className="dokod-assistant-opening__thread">
          <div
            className="dokod-assistant-opening__bubble"
            data-testid="assistant-opening-message"
          >
            <p className="dokod-assistant-opening__greeting">
              {t(GREETING_TRANSLATION_KEYS[openingStage])}
            </p>
          </div>
          {!prelude && visibleStarters.length > 0 ? (
            <div className="chat-inline-choices-wrap dokod-assistant-opening__choices-wrap">
              <div
                className="chat-inline-choices dokod-assistant-opening__choices"
                role="group"
                aria-label={t("assistant.ux.startersHeading")}
                data-testid="assistant-empty-ideas"
              >
                {visibleStarters.map(({ id, label }, index) => (
                  <ChatInlineChoiceButton
                    key={id}
                    index={index}
                    label={label}
                    action={id === "setup-agent" ? "open" : "send"}
                    data-testid={`assistant-opening-choice-${id}`}
                    disabled={disabled}
                    onMouseEnter={id === "setup-agent" ? preloadSetupAgent : undefined}
                    onFocus={id === "setup-agent" ? preloadSetupAgent : undefined}
                    onPointerDown={id === "setup-agent" ? preloadSetupAgent : undefined}
                    onClick={() => handlePickStarter(id, label)}
                  />
                ))}
              </div>
            </div>
          ) : null}
          {!prelude && !hasLightTrial && (configSlot || configProps) ? (
            <div className="dokod-assistant-opening__meta">
              {configSlot ??
                (configProps ? (
                  <AssistantEmptyConfigChip
                    service={configProps.service}
                    onOpenSettings={configProps.onOpenSettings}
                    onPreloadSettings={configProps.onPreloadSettings}
                  />
                ) : null)}
            </div>
          ) : null}
        </div>
      </div>
      {lightTrial && effectiveLightTrialReadiness ? (
        <AssistantLightTrialView
          trial={lightTrial}
          readiness={effectiveLightTrialReadiness}
          prelude={prelude}
          continuingTask={Boolean(!prelude && agentInstall?.firstInstallSendPending)}
          chatSetup={prelude ? null : chatSetup}
          onConfigureAgent={
            prelude
              ? undefined
              : (onConfigureLightTrial ?? (() => agentInstall?.openInstallAgentDialog()))
          }
          onCompleteAgentSetup={prelude ? undefined : agentInstall?.openAgentAuthSetup}
          onPreloadConfigure={
            prelude
              ? undefined
              : (onPreloadConfigureLightTrial ?? agentInstall?.preloadInstallDialog)
          }
          onSelectFollowUpStarter={prelude ? undefined : onSelectStarter}
        />
      ) : null}
    </>
  );
}
