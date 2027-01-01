import { memo, useEffect, useRef } from "react";
import { Button } from "@dokod/ui-system/components/button";
import { SparklesLinedIcon } from "@dokod/ui-system/icons/linear-icons";
import {
  ArrowUpRightIcon,
  PaperclipIcon,
  SettingsIcon,
  SuccessLinedIcon,
} from "@dokod/ui-system/icons/system-icons";
import { prefersReducedMotion } from "@dokod/ui-system/motion";
import { useDokodI18n } from "../../../i18n";
import type {
  PrimaryRouterFocusTarget,
  PrimaryRouterGuidanceConversation,
  PrimaryRouterSendBlock,
} from "../domain/primaryRouterSendGate";

export interface AssistantPrimarySetupGuideProps {
  readonly guidance: PrimaryRouterGuidanceConversation;
  /** Current live block state; null once the user has configured or signed in a ready primary. */
  readonly block: PrimaryRouterSendBlock | null;
  /** Only show the "Sign in" CTA on unavailable targets when that target actually needs login. */
  readonly showUnavailableLoginAction?: boolean;
  readonly onOpenAuth: (target: PrimaryRouterFocusTarget | null) => void;
  readonly onOpenSettings?: () => void;
  readonly onPreloadSettings?: () => void;
  readonly onResendLatest?: (text: string) => void;
}

/**
 * In-stream local guidance turn rendered when the user sends a message while
 * doko's primary Agent is unconfigured or has no usable model source.
 * Reuses `.dokod-light-trial` conversational bubble tokens so it blends into
 * both empty and historical conversations without waking sandboxes or showing
 * raw error cards.
 */
export const AssistantPrimarySetupGuide = memo(function AssistantPrimarySetupGuide({
  guidance,
  block,
  showUnavailableLoginAction = true,
  onOpenAuth,
  onOpenSettings,
  onPreloadSettings,
  onResendLatest,
}: AssistantPrimarySetupGuideProps) {
  const { t } = useDokodI18n();
  const rootRef = useRef<HTMLDivElement>(null);
  const latestTurnId = guidance.turns[guidance.turns.length - 1]?.id ?? "";

  useEffect(() => {
    if (!latestTurnId) return;
    const node = rootRef.current;
    if (!node || typeof node.scrollIntoView !== "function") return;
    node.scrollIntoView({
      block: "end",
      behavior: prefersReducedMotion() ? "auto" : "smooth",
    });
  }, [latestTurnId]);

  const isReady = block === null;

  return (
    <div
      ref={rootRef}
      className="dokod-light-trial dokod-primary-setup-guide"
      aria-live="polite"
      data-testid="assistant-primary-setup-guide"
      data-ready={isReady ? "true" : undefined}
    >
      {guidance.turns.map((turn, index) => {
        const isLast = index === guidance.turns.length - 1;
        const effectiveReason = block?.reason ?? turn.reason;
        const replyText =
          effectiveReason === "needs_auth"
            ? t("assistant.primarySetupGuide.needsAuthReply")
            : effectiveReason === "unconfigured"
              ? t("assistant.primarySetupGuide.unconfiguredReply")
              : t("assistant.primarySetupGuide.unavailableReply");
        const hintText = isReady
          ? t("assistant.primarySetupGuide.readyHint")
          : effectiveReason === "needs_auth"
            ? t("assistant.primarySetupGuide.needsAuthHint")
            : effectiveReason === "unconfigured"
              ? t("assistant.primarySetupGuide.unconfiguredHint")
              : t("assistant.primarySetupGuide.unavailableHint");
        const canResend = Boolean(isReady && onResendLatest && turn.userText.trim());

        return (
          <div
            key={turn.id}
            className="dokod-light-trial__turn"
            data-testid={`assistant-primary-setup-turn-${index}`}
            data-reason={effectiveReason}
          >
            <div className="dokod-light-trial__user-row">
              <div
                className="dokod-light-trial__user-bubble"
                data-testid="assistant-primary-setup-user-message"
              >
                {turn.userText ? (
                  <p className="dokod-light-trial__user-text">{turn.userText}</p>
                ) : null}
                {turn.attachmentNames.length > 0 ? (
                  <div className="dokod-light-trial__attachments">
                    {turn.attachmentNames.map((name, attIdx) => (
                      <span
                        key={`${turn.id}-att-${attIdx}`}
                        className="dokod-light-trial__attachment-chip"
                      >
                        <PaperclipIcon size={11} aria-hidden />
                        <span className="dokod-light-trial__attachment-name">
                          {name}
                        </span>
                      </span>
                    ))}
                  </div>
                ) : null}
              </div>
            </div>

            <div className="dokod-light-trial__assistant-row">
              <div className="dokod-light-trial__body">
                <div className="dokod-light-trial__bubble">
                  <div
                    className="dokod-light-trial__reply-content"
                    data-testid="assistant-primary-setup-reply"
                  >
                    <p className="dokod-light-trial__reply-text">{replyText}</p>
                  </div>

                  {isLast ? (
                    <div
                      className="dokod-light-trial-hint"
                      role="status"
                      data-testid="assistant-primary-setup-hint"
                      data-ready={isReady ? "true" : undefined}
                    >
                      <div className="dokod-light-trial-hint__lead">
                        {isReady ? (
                          <SuccessLinedIcon
                            size={14}
                            aria-hidden
                            className="dokod-light-trial-hint__icon dokod-light-trial-hint__icon--ready"
                          />
                        ) : (
                          <SparklesLinedIcon
                            size={14}
                            aria-hidden
                            className="dokod-light-trial-hint__icon dokod-light-trial-hint__icon--info"
                          />
                        )}
                        <span className="dokod-light-trial-hint__text">
                          {hintText}
                        </span>
                      </div>

                      <div className="dokod-light-trial-hint__actions">
                        {isReady ? (
                          canResend ? (
                            <Button
                              type="button"
                              variant="default"
                              size="xs"
                              className="dokod-light-trial-hint__action"
                              data-testid="assistant-primary-setup-resend"
                              onClick={() => onResendLatest?.(turn.userText)}
                            >
                              <span>{t("assistant.primarySetupGuide.resendAction")}</span>
                            </Button>
                          ) : null
                        ) : effectiveReason === "needs_auth" ? (
                          <Button
                            type="button"
                            variant="default"
                            size="xs"
                            className="dokod-light-trial-hint__action"
                            data-testid="assistant-primary-setup-open-auth"
                            onClick={() => onOpenAuth(block.focusTarget)}
                          >
                            <span>{t("assistant.primarySetupGuide.loginAction")}</span>
                            <ArrowUpRightIcon size={11} aria-hidden />
                          </Button>
                        ) : effectiveReason === "unconfigured" ? (
                          <Button
                            type="button"
                            variant="default"
                            size="xs"
                            className="dokod-light-trial-hint__action"
                            data-testid="assistant-primary-setup-configure"
                            onMouseEnter={onOpenSettings ? onPreloadSettings : undefined}
                            onFocus={onOpenSettings ? onPreloadSettings : undefined}
                            onPointerDown={onOpenSettings ? onPreloadSettings : undefined}
                            onClick={() => {
                              if (onOpenSettings) onOpenSettings();
                              else onOpenAuth(block.focusTarget);
                            }}
                          >
                            <SettingsIcon size={12} aria-hidden />
                            <span>{t("assistant.primarySetupGuide.configureAction")}</span>
                          </Button>
                        ) : (
                          <>
                            {showUnavailableLoginAction && block.focusTarget ? (
                              <Button
                                type="button"
                                variant="outline"
                                size="xs"
                                className="dokod-light-trial-hint__action"
                                data-testid="assistant-primary-setup-open-auth"
                                onClick={() => onOpenAuth(block.focusTarget)}
                              >
                                <span>{t("assistant.primarySetupGuide.loginAction")}</span>
                                <ArrowUpRightIcon size={11} aria-hidden />
                              </Button>
                            ) : null}
                            <Button
                              type="button"
                              variant="default"
                              size="xs"
                              className="dokod-light-trial-hint__action"
                              data-testid="assistant-primary-setup-switch"
                              onMouseEnter={onOpenSettings ? onPreloadSettings : undefined}
                              onFocus={onOpenSettings ? onPreloadSettings : undefined}
                              onPointerDown={onOpenSettings ? onPreloadSettings : undefined}
                              onClick={() => {
                                if (onOpenSettings) onOpenSettings();
                                else onOpenAuth(block.focusTarget);
                              }}
                            >
                              <SettingsIcon size={12} aria-hidden />
                              <span>{t("assistant.primarySetupGuide.switchAction")}</span>
                            </Button>
                          </>
                        )}
                      </div>
                    </div>
                  ) : null}
                </div>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
});
