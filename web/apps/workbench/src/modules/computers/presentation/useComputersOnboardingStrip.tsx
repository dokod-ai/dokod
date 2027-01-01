import { NoticeBanner } from "../../../shared/NoticeBanner";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Snapshot } from "valtio";
import { Button } from "@dokod/ui-system/components/button";
import { OverflowTooltip } from "@dokod/ui-system/components/tooltip";
import {
  ArrowUpRightIcon,
  CheckIcon,
  SuccessLinedIcon,
} from "@dokod/ui-system/icons/system-icons";
import {
  actionPending,
  isInstalled,
  type AgentManagementState,
} from "../../agent-management/contract";
import type { AgentWorkbenchService } from "../../agent/contract";
import type { ComputersState } from "../contract";
import { computerBooting, type ComputerIdentity } from "../domain/computer";
import type { DokodTranslateFn } from "../../../i18n";

/**
 * First-time setup strip above the computers: the three steps, the "ready" notice and the way
 * back to a setup started from the conversation. Its dismissed state lives in the page that
 * calls it, so it survives wherever the page's child mounts the strip.
 */
export function useComputersOnboardingStrip({
  workbench,
  computers,
  pendingComputer,
  orderedCards,
  agentsByComputer,
  directoryReady,
  readyAgentCount,
  chatSetup,
  t,
}: {
  readonly workbench: Pick<AgentWorkbenchService, "account" | "navigate">;
  readonly computers: readonly ComputerIdentity[];
  readonly pendingComputer: Snapshot<ComputersState>["pendingComputer"];
  readonly orderedCards: readonly { readonly computerId: string; readonly agentKey: string }[];
  readonly agentsByComputer: Snapshot<AgentManagementState>["agentsByComputer"];
  readonly directoryReady: boolean;
  readonly readyAgentCount: number;
  readonly chatSetup: Snapshot<ComputersState>["chatSetup"];
  readonly t: DokodTranslateFn;
}): ReactNode {
  const [onboardingReadyDismissed, setOnboardingReadyDismissed] = useState(false);
  const observedUnreadyOnboardingRef = useRef(false);
  useEffect(() => {
    observedUnreadyOnboardingRef.current = false;
    setOnboardingReadyDismissed(false);
  }, [workbench.account.id]);
  const hasAnyComputerOrPendingOnPage = computers.length > 0 || Boolean(pendingComputer);
  const hasReadyComputerOnPage = computers.some((computer) => !computerBooting(computer));
  const hasInstalledAgentForStep = useMemo(() => {
    for (const card of orderedCards) {
      const entry = agentsByComputer[card.computerId]?.[card.agentKey];
      if (!entry || !isInstalled(entry.management.state)) continue;
      if (entry.operation.phase !== "idle" || actionPending(entry.action)) continue;
      return true;
    }
    return false;
  }, [orderedCards, agentsByComputer]);
  useEffect(() => {
    if (directoryReady && readyAgentCount === 0 && hasAnyComputerOrPendingOnPage) {
      observedUnreadyOnboardingRef.current = true;
    }
  }, [directoryReady, hasAnyComputerOrPendingOnPage, readyAgentCount]);

  const returnsToChat = chatSetup?.phase === "sign_in" || chatSetup?.phase === "starting";
  const chatRequest = chatSetup?.request ?? "";
  const [dismissedStep, setDismissedStep] = useState("");
  const currentStep = returnsToChat ? "return" : hasInstalledAgentForStep ? "login" : hasReadyComputerOnPage ? "install" : "create";
  const firstTimeOnboardingStrip = (() => {
    if (dismissedStep === currentStep && (returnsToChat || readyAgentCount === 0)) return null;
    if (returnsToChat) {
      return (
        <NoticeBanner tone="info" onDismiss={() => setDismissedStep(currentStep)} role="status" data-testid="computers-chat-setup-return">
          <OverflowTooltip label={chatRequest || undefined}>
            <span className="dokod-computer-onboarding-strip__request">
              {chatRequest
                ? t("assistant.chatSetup.returnStrip", { request: chatRequest })
                : t("assistant.chatSetup.returnStripPlain")}
            </span>
          </OverflowTooltip>
          <Button
            type="button"
            variant="link"
            size="xs"
            data-testid="computers-chat-setup-return-btn"
            onClick={() => workbench.navigate("home")}
          >
            {t("assistant.chatSetup.returnAction")}
          </Button>
        </NoticeBanner>
      );
    }
    if (!directoryReady || !hasAnyComputerOrPendingOnPage) return null;
    if (readyAgentCount === 0) {
      const step1State: "active" | "done" = hasReadyComputerOnPage ? "done" : "active";
      const step2State: "pending" | "active" | "done" =
        hasInstalledAgentForStep ? "done" : hasReadyComputerOnPage ? "active" : "pending";
      const step3State: "pending" | "active" =
        hasInstalledAgentForStep ? "active" : "pending";
      const steps = [
        {
          id: "create-computer",
          label: t("computers.management.card.onboardingStepCreateComputer"),
          state: step1State,
        },
        {
          id: "install-agent",
          label: t("computers.management.card.onboardingStepInstallAgent"),
          state: step2State,
        },
        {
          id: "login-agent",
          label: t("computers.management.card.onboardingStepLoginAgent"),
          state: step3State,
        },
      ] as const;
      return (
        <NoticeBanner tone="info" onDismiss={() => setDismissedStep(currentStep)}
          role="status" data-testid="computers-onboarding-progress"
        >
          <div className="dokod-computer-onboarding-strip__steps">
            {steps.map((step, index) => (
              <span
                key={step.id}
                className="inline-flex items-center gap-2"
              >
                {index > 0 ? (
                  <span
                    className="dokod-computer-onboarding-strip__sep"
                    aria-hidden="true"
                  >
                    →
                  </span>
                ) : null}
                <span
                  className="dokod-computer-onboarding-strip__step"
                  data-state={step.state}
                  data-testid={`computers-onboarding-step-${step.id}`}
                >
                  {step.state === "done" ? (
                    <CheckIcon
                      size={12}
                      aria-hidden
                      className="dokod-computer-onboarding-strip__check"
                    />
                  ) : null}
                  <span>{step.label}</span>
                </span>
              </span>
            ))}
          </div>
        </NoticeBanner>
      );
    }
    if (observedUnreadyOnboardingRef.current && !onboardingReadyDismissed) {
      return (
        <NoticeBanner tone="success" icon={<SuccessLinedIcon size={14} aria-hidden />}
          role="status" data-testid="computers-onboarding-return-doko"
          closeLabel={t("computers.management.card.onboardingDismissAria")}
          onDismiss={() => setOnboardingReadyDismissed(true)}>
          <span className="chat-recovery__text">{t("computers.management.card.onboardingReadyReturnText")}</span>
          <div className="dokod-computer-onboarding-strip__actions">
            <Button
              type="button"
              variant="link"
              size="xs"
              data-testid="computers-onboarding-return-btn"
              onClick={() => {
                setOnboardingReadyDismissed(true);
                workbench.navigate("home");
              }}
            >
              <span>{t("computers.management.card.returnToDoko")}</span>
              <ArrowUpRightIcon size={11} aria-hidden />
            </Button>
          </div>
        </NoticeBanner>
      );
    }
    return null;
  })();

  return firstTimeOnboardingStrip;
}
