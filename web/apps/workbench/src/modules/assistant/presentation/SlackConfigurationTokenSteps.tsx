import { useState } from "react";
import { Button } from "@dokod/ui-system/components/button";
import { CopyStateIcon } from "@dokod/ui-system/components/copy-feedback";
import { Input } from "@dokod/ui-system/components/input";
import { SegmentBar } from "@dokod/ui-system/components/segment-bar";
import { CheckIcon, CopyIcon, OpenLinkLinedIcon } from "@dokod/ui-system/icons/system-icons";
import { useDokodI18n } from "../../../i18n";
import { useCopyFeedback } from "../../../shared/useCopyFeedback";
import { SLACK_APP_CONFIGURATION_URL } from "../domain/slack";
import { SlackSetupStep } from "./SlackSetupStep";

export type SlackTokenCreateMode = "ai" | "manual";

const CARD =
  "flex min-w-0 flex-col gap-3 rounded-[var(--radius-control)] border border-[var(--border-1)] bg-[var(--background-soft)] p-4";

/**
 * The two steps that get an App Configuration Refresh Token into dokod: obtain it
 * (by handing a prompt to a browser AI, or by hand in Slack) and paste it.
 * Shared by the setup dialog and the App update dialog.
 */
export function SlackConfigurationTokenSteps({
  inputId,
  token,
  onTokenChange,
  error,
  framed = false,
  initialCreateMode = "ai",
}: {
  inputId: string;
  token: string;
  onTokenChange: (value: string) => void;
  /** Shown under the input; omit when the caller shows errors elsewhere. */
  error?: string;
  /** Each step gets its own card instead of sitting in the caller's container. */
  framed?: boolean;
  initialCreateMode?: SlackTokenCreateMode;
}) {
  const { t } = useDokodI18n();
  const [createMode, setCreateMode] = useState<SlackTokenCreateMode>(initialCreateMode);
  const { isCopied, copy } = useCopyFeedback({
    copiedLabel: t("assistant.channels.slack.agentPromptCopiedToast"),
    failedLabel: t("assistant.channels.slack.copyFailedToast"),
  });
  const tokenEntered = Boolean(token.trim());
  const actionVariant = tokenEntered ? "outline" : "default";
  const wrap = framed ? CARD : "contents";

  return (
    <>
      <div className={wrap}>
        <SlackSetupStep
          step={1}
          done={tokenEntered}
          active={!tokenEntered}
          title={t("assistant.channels.slack.setupGenerateTitle")}
          aside={
            <SegmentBar
              ariaLabel={t("assistant.channels.slack.createModeAria")}
              role="tablist"
              size="compact"
              value={createMode}
              onValueChange={setCreateMode}
              segments={[
                { value: "ai", label: t("assistant.channels.slack.createModeAi") },
                { value: "manual", label: t("assistant.channels.slack.createModeManual") },
              ]}
            />
          }
        >
          {createMode === "ai" ? (
            <Button
              type="button"
              variant={actionVariant}
              size="dialog"
              className="w-full"
              onClick={(event) =>
                void copy(
                  t("assistant.channels.slack.agentPrompt", { url: SLACK_APP_CONFIGURATION_URL }),
                  { key: "prompt", anchor: event.currentTarget },
                )
              }
            >
              <CopyStateIcon
                copied={isCopied("prompt")}
                idleIcon={<CopyIcon aria-hidden size={14} />}
                copiedIcon={<CheckIcon aria-hidden size={14} />}
              />
              {isCopied("prompt")
                ? t("assistant.channels.slack.copied")
                : t("assistant.channels.slack.copyAgentPrompt")}
            </Button>
          ) : (
            <>
              <Button asChild variant={actionVariant} size="dialog" className="w-full">
                <a
                  href={SLACK_APP_CONFIGURATION_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-open-external
                >
                  <OpenLinkLinedIcon aria-hidden size={14} />
                  {t("assistant.channels.slack.openTokenPage")}
                </a>
              </Button>
              <ol className="m-0 flex flex-col gap-0.5 pl-4 type-meta text-[var(--text-secondary)]">
                <li>{t("assistant.channels.slack.manualStepFind")}</li>
                <li>{t("assistant.channels.slack.manualStepWorkspace")}</li>
                <li>{t("assistant.channels.slack.manualStepCopy")}</li>
              </ol>
            </>
          )}
        </SlackSetupStep>
      </div>
      <div className={wrap}>
        <SlackSetupStep
          step={2}
          active={tokenEntered}
          title={t("assistant.channels.slack.setupPasteTitle")}
        >
          <label htmlFor={inputId} className="sr-only">
            {t("assistant.channels.slack.configurationTokenLabel")}
          </label>
          <Input
            id={inputId}
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={token}
            placeholder="xoxe-1-…"
            aria-invalid={Boolean(error) || undefined}
            onChange={(e) => onTokenChange(e.target.value)}
          />
          {error ? (
            <p role="alert" className="m-0 type-meta text-[var(--state-danger)]">
              {t(error)}
            </p>
          ) : (
            <p className="m-0 type-meta text-[var(--text-tertiary)]">
              {t("assistant.channels.slack.tokenStoredNote")}
            </p>
          )}
        </SlackSetupStep>
      </div>
    </>
  );
}
