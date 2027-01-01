import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useSnapshot } from "valtio";
import type { SlackClient } from "@dokod/sdk";
import { Button } from "@dokod/ui-system/components/button";
import { ConfirmationDialog } from "@dokod/ui-system/components/confirmation-dialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@dokod/ui-system/components/dialog";
import { Skeleton } from "@dokod/ui-system/components/skeleton";
import { StatusBadge } from "@dokod/ui-system/components/status-badge";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  CheckIcon,
  ConnectorLinedIcon,
  OpenLinkLinedIcon,
  RefreshIcon,
  RetryLinedIcon,
  SlackBrandIcon,
} from "@dokod/ui-system/icons/system-icons";
import { preventImeSubmit } from "@dokod/ui-system/utils";
import { useDokodI18n } from "../../../i18n";
import { DialogBackButton } from "../../../shared/DialogBackButton";
import type { IAssistantService, SlackController } from "../contract";
import { GuestConversationSettings } from "./GuestConversationSettings";
import { SlackConfigurationTokenSteps } from "./SlackConfigurationTokenSteps";
import { SlackService } from "../application/slack-service";
import {
  defaultSlackBotName,
  slackAppDirectUrl,
} from "../domain/slack";
import { preloadNewComputerDialog } from "../../computers/presentation";
import {
  ChannelDialogReadinessCard,
  channelReadinessActionLabel,
  type ChannelReadinessActions,
} from "./ChannelReadinessNotice";

export type SlackSetupMode = "official" | "custom";

export function SlackDialogHost({
  api,
  refresh,
  connectionId,
  tokenRejected,
  onClose,
  onDisconnect,
  readiness,
  sharedAppEnabled = false,
  oauthStarting = false,
  onStartOAuth,
  initialMode,
  accountDisplayName,
  assistantService,
  hasPermissionUpdate = false,
  onOpenPermissionsGuide,
}: {
  api: SlackClient;
  refresh: (connectedId?: string) => Promise<void>;
  connectionId?: string;
  tokenRejected?: boolean;
  onClose: () => void;
  onDisconnect?: (connectionId: string) => Promise<boolean>;
  readiness?: ChannelReadinessActions;
  sharedAppEnabled?: boolean;
  oauthStarting?: boolean;
  onStartOAuth?: () => void;
  initialMode?: SlackSetupMode;
  accountDisplayName?: string;
  assistantService?: IAssistantService;
  hasPermissionUpdate?: boolean;
  onOpenPermissionsGuide?: (connectionId: string) => void;
}) {
  const appName = useMemo(
    () => defaultSlackBotName(accountDisplayName),
    [accountDisplayName],
  );
  const service = useMemo(
    () => new SlackService(api, refresh, appName),
    [api, appName, refresh],
  );
  const openedRef = useRef(false);
  const state = useSnapshot(service.store);
  const resolvedMode: SlackSetupMode =
    !connectionId && sharedAppEnabled && initialMode !== "custom"
      ? "official"
      : "custom";

  useLayoutEffect(() => {
    openedRef.current = true;
    service.open(connectionId, { read: assistantService?.readSlackRegistration });
    return () => service.close();
  }, [assistantService, connectionId, service]);

  useEffect(() => {
    if (openedRef.current && !state.open && !service.store.open) onClose();
  }, [onClose, service, state.open]);
  return (
    <SlackDialog
      service={service}
      tokenRejected={tokenRejected}
      onDisconnect={onDisconnect}
      readiness={readiness}
      sharedAppEnabled={sharedAppEnabled}
      oauthStarting={oauthStarting}
      onStartOAuth={onStartOAuth}
      initialMode={resolvedMode}
      assistantService={assistantService}
      hasPermissionUpdate={hasPermissionUpdate}
      onOpenPermissionsGuide={onOpenPermissionsGuide}
    />
  );
}

export function SlackDialog({
  service,
  tokenRejected = false,
  onDisconnect,
  readiness,
  sharedAppEnabled = false,
  oauthStarting = false,
  onStartOAuth,
  initialMode,
  assistantService,
  hasPermissionUpdate = false,
  onOpenPermissionsGuide,
}: {
  service: SlackController;
  /** Slack no longer accepts the App's bot token although the connection remains. */
  tokenRejected?: boolean;
  onDisconnect?: (connectionId: string) => Promise<boolean>;
  readiness?: ChannelReadinessActions;
  sharedAppEnabled?: boolean;
  oauthStarting?: boolean;
  onStartOAuth?: () => void;
  initialMode?: SlackSetupMode;
  assistantService?: IAssistantService;
  hasPermissionUpdate?: boolean;
  onOpenPermissionsGuide?: (connectionId: string) => void;
}) {
  const { t } = useDokodI18n();
  const state = useSnapshot(service.store, { sync: true }),
    registration = state.registration;
  const defaultSetupMode: SlackSetupMode =
    sharedAppEnabled && initialMode !== "custom" ? "official" : "custom";
  const [setupMode, setSetupMode] = useState<SlackSetupMode>(defaultSetupMode);
  const [officialSeen, setOfficialSeen] = useState(defaultSetupMode === "official");
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  useEffect(() => {
    if (!state.open) {
      setConfirmDisconnect(false);
      setDisconnecting(false);
    }
  }, [state.open]);
  const pending = registration?.status === "pending",
    connected = registration?.status === "connected",
    managing = Boolean(state.connectionId),
    loadingExisting = managing && !registration && state.busy,
    loadFailed = managing && !registration && !state.busy;
  const showOfficial =
    !managing && !registration && sharedAppEnabled && setupMode === "official";
  const showCustomConnect = !managing && !registration && !showOfficial;
  const revoked = Boolean(registration) && tokenRejected;
  const readinessNeeded =
    connected && !revoked && readiness && readiness.state !== "ready"
      ? readiness
      : null;
  const tokenEntered = Boolean(state.configurationToken.trim());
  const directUrl =
    registration && connected && !revoked
      ? slackAppDirectUrl(registration.appId, registration.teamId)
      : "";
  const installLink = state.installUrl ? (
    <Button asChild size="dialog" className="w-full">
      <a href={state.installUrl} target="_blank" rel="noopener noreferrer" data-open-external>
        <OpenLinkLinedIcon aria-hidden size={14} />
        {t("assistant.channels.slack.installToSlack")}
      </a>
    </Button>
  ) : null;

  return (
    <Dialog
      open={state.open}
      onOpenChange={(open) => {
        if (!open) service.close();
      }}
    >
      <DialogContent
        className={`dokod-dialog ${showOfficial ? "sm:max-w-[420px]" : "sm:max-w-[480px]"}`}
        closeLabel={t("assistant.channels.slack.closeLabel")}
      >
        <DialogHeader>
          {showCustomConnect && sharedAppEnabled ? (
            <DialogBackButton
              variant="ghost"
              size="xs"
              className="-ml-2 mb-1 w-fit text-[var(--text-tertiary)] hover:text-[var(--text-primary)]"
              layered={officialSeen}
              disabled={state.busy}
              onBack={() => {
                setOfficialSeen(true);
                setSetupMode("official");
              }}
            >
              <ArrowLeftIcon aria-hidden size={14} />
              {t("assistant.channels.slack.backToQuickConnect")}
            </DialogBackButton>
          ) : null}
          {showOfficial ? (
            <div className="flex items-center gap-2.5">
              <span
                aria-hidden
                className="grid size-8 shrink-0 place-items-center rounded-[var(--radius-control)] border border-[var(--border-1)] bg-[var(--background-soft)]"
              >
                <SlackBrandIcon size={18} />
              </span>
              <DialogTitle>{t("assistant.channels.slack.titleConnect")}</DialogTitle>
            </div>
          ) : (
            <DialogTitle>
              {connected || managing
                ? t("assistant.channels.slack.titleConnected")
                : showCustomConnect && sharedAppEnabled
                  ? t("assistant.channels.slack.titleCustom")
                  : t("assistant.channels.slack.titleConnect")}
            </DialogTitle>
          )}
          <DialogDescription className={showCustomConnect ? "sr-only" : undefined}>
            {showOfficial
              ? t("assistant.channels.slack.officialDescription")
              : t("assistant.channels.slack.description")}
          </DialogDescription>
        </DialogHeader>

        {loadingExisting ? (
          <div
            role="status"
            aria-busy="true"
            aria-label={t("common.loading.default")}
            className="flex flex-col gap-3 rounded-[var(--radius-control)] border border-[var(--border-1)] bg-[var(--background-soft)] p-4"
          >
            <Skeleton className="h-4 w-36" />
            <Skeleton className="h-4 w-3/4" />
          </div>
        ) : loadFailed ? null : showOfficial ? (
          <div className="flex flex-col gap-4 pt-1">
            <div className="flex flex-col gap-1.5 rounded-[var(--radius-control)] border border-[var(--border-1)] bg-[var(--background-soft)] px-3 py-2.5 type-meta">
              <div className="flex items-center gap-2 text-[var(--text-primary)]">
                <CheckIcon
                  aria-hidden
                  size={13}
                  className="shrink-0 text-[var(--state-success)]"
                />
                <span>{t("assistant.channels.slack.officialFeatureIsolated")}</span>
              </div>
              <div className="flex items-center gap-2 text-[var(--text-secondary)]">
                <span
                  aria-hidden
                  className="inline-flex w-[13px] shrink-0 justify-center text-[var(--text-tertiary)]"
                >
                  -
                </span>
                <span>{t("assistant.channels.slack.officialLimitationNoGuests")}</span>
              </div>
            </div>
            <Button
              type="button"
              size="dialog"
              className="w-full"
              disabled={oauthStarting}
              onClick={() => onStartOAuth?.()}
            >
              <OpenLinkLinedIcon aria-hidden size={14} />
              {oauthStarting
                ? t("assistant.channels.slack.connecting")
                : t("assistant.channels.slack.authorizeInSlack")}
            </Button>
            <div className="border-t border-[var(--border-1)] pt-3">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="w-full justify-between px-1 text-[var(--text-tertiary)] hover:text-[var(--text-primary)]"
                onClick={() => setSetupMode("custom")}
              >
                <span>{t("assistant.channels.slack.useOwnAppSwitch")}</span>
                <ArrowRightIcon aria-hidden size={14} className="shrink-0" />
              </Button>
            </div>
          </div>
        ) : !registration ? (
          <form
            id="slack-connect-form"
            className="flex min-w-0 flex-col gap-3"
            onKeyDown={preventImeSubmit}
            onSubmit={(event) => {
              event.preventDefault();
              void service.submit();
            }}
          >
            <SlackConfigurationTokenSteps
              framed
              inputId="slack-configuration-token"
              token={state.configurationToken}
              onTokenChange={(value) => service.changeToken(value)}
              error={state.error}
            />
          </form>
        ) : (
          <div className="flex min-w-0 flex-col gap-3 rounded-[var(--radius-control)] border border-[var(--border-1)] bg-[var(--background-soft)] p-4">
            <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
              {(() => {
                const botName = registration.connection.displayName.trim();
                const teamName = (registration.teamName ?? "").trim();
                const primaryName = botName || teamName;
                const secondaryTeam =
                  botName && teamName && botName !== teamName ? teamName : "";
                return (
                  <p className="m-0 flex min-w-0 flex-wrap items-center gap-x-1.5 type-small-strong text-[var(--text-primary)]">
                    {primaryName ? <span className="truncate">{primaryName}</span> : null}
                    {secondaryTeam ? (
                      <span className="truncate font-normal text-[var(--text-secondary)]">
                        {secondaryTeam}
                      </span>
                    ) : null}
                    <span className="type-meta font-mono text-[var(--text-tertiary)]">
                      ({registration.appId})
                    </span>
                  </p>
                );
              })()}
              {revoked ? (
                <StatusBadge tone="err" size="sm" label={t("assistant.settings.channels.status.credentialsInvalid")} />
              ) : null}
            </div>
            {connected ? (
              revoked ? null : (
                <>
                  <p role="status" className="m-0 type-small text-[var(--text-secondary)]">
                    {t("assistant.channels.slack.connectedStatus")}
                  </p>
                  {directUrl && !state.installUrl ? (
                    <a
                      className="inline-flex w-fit items-center gap-1.5 type-small font-medium text-[var(--status-info-strong)] underline underline-offset-4"
                      href={directUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      data-open-external
                    >
                      <OpenLinkLinedIcon aria-hidden size={14} />
                      {t("assistant.channels.slack.openInSlack")}
                    </a>
                  ) : null}
                </>
              )
            ) : pending ? (
              <>
                <p className="m-0 type-small text-[var(--text-secondary)]">
                  {t("assistant.channels.slack.pendingPrompt")}
                </p>
                {installLink ?? (
                  <Button
                    type="button"
                    size="dialog"
                    className="w-full"
                    disabled={state.busy}
                    onClick={() => void service.retry()}
                  >
                    <RefreshIcon aria-hidden size={14} />
                    {t("assistant.channels.slack.getInstallLink")}
                  </Button>
                )}
                <p role="status" className="m-0 type-meta tabular-nums text-[var(--text-tertiary)]">
                  {t("assistant.channels.remainingSeconds", { count: state.remainingSeconds })}
                </p>
              </>
            ) : (
              <div className="flex items-center justify-between gap-3">
                <p className="m-0 type-small text-[var(--text-secondary)]">{t("assistant.channels.slack.expiredNotice")}</p>
                <Button
                  size="sm"
                  disabled={state.busy}
                  onClick={() => void service.retry()}
                >
                  <RetryLinedIcon aria-hidden size={14} />
                  {t("assistant.channels.slack.getInstallLink")}
                </Button>
              </div>
            )}
            {revoked ? (
              <div
                role="alert"
                className="flex flex-col gap-1 rounded-lg border border-[color-mix(in_srgb,var(--state-danger)_35%,var(--border-1))] bg-[var(--surface-danger-subtle)] px-3 py-2.5 type-meta text-[var(--status-danger-strong)]"
              >
                <strong className="font-semibold">
                  {t("assistant.channels.slack.listenerErrors.credentialsInvalidTitle")}
                </strong>
                <span>{t("assistant.channels.slack.listenerErrors.credentialsInvalidBody")}</span>
              </div>
            ) : null}
            {connected && installLink ? (
              <>
                <p className="m-0 type-meta text-[var(--text-secondary)]">
                  {t("assistant.channels.slack.reinstallPrompt")}
                </p>
                {installLink}
              </>
            ) : null}
            {connected && !revoked && hasPermissionUpdate && onOpenPermissionsGuide ? (
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-1)] pt-2.5">
                <span className="type-meta text-[var(--status-warning-strong)]">
                  {t("assistant.settings.channels.slackPermissionsGuide.title")}
                </span>
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  onClick={() => {
                    service.close();
                    onOpenPermissionsGuide(registration.connection.connectionId);
                  }}
                >
                  {t("assistant.settings.channels.updatePermissions")}
                </Button>
              </div>
            ) : null}
          </div>
        )}
        {connected && registration && assistantService ? (
          <div className="flex flex-col gap-2.5 rounded-[var(--radius-control)] border border-[var(--border-1)] bg-[var(--background-soft)] p-4">
            <div className="type-small-strong text-[var(--text-primary)]">
              {t("assistant.settings.channels.guestPermissions")}
            </div>
            <GuestConversationSettings
              service={assistantService}
              connectionId={registration.connection.connectionId}
              allowGuests
              variant="section"
            />
          </div>
        ) : null}
        {readinessNeeded ? (
          <ChannelDialogReadinessCard state={readinessNeeded.state} />
        ) : null}

        {state.error && !showCustomConnect ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[color-mix(in_srgb,var(--state-danger)_35%,var(--border-1))] bg-[color-mix(in_srgb,var(--state-danger)_8%,transparent)] px-3 py-2 sm:flex-nowrap">
            <p className="m-0 min-w-0 flex-1 type-meta text-[var(--state-danger)]" role="alert">
              {state.error}
            </p>
            {registration && !connected ? (
              <Button
                variant="ghost"
                size="sm"
                className="shrink-0"
                disabled={state.busy}
                onClick={() => void service.retry()}
              >
                {t("assistant.channels.slack.getInstallLink")}
              </Button>
            ) : null}
          </div>
        ) : null}

        {!showOfficial ? (
          <DialogFooter>
            <Button variant="ghost" onClick={() => service.close()}>
              {readinessNeeded
                ? t("assistant.settings.channels.readiness.later")
                : revoked
                  ? t("common.actions.close")
                  : connected
                    ? t("assistant.channels.slack.done")
                    : managing && !registration
                      ? t("common.actions.close")
                      : t("assistant.channels.slack.cancel")}
            </Button>
            {readinessNeeded && readinessNeeded.state !== "ready" ? (
              <Button
                onMouseEnter={() => {
                  if (readinessNeeded.state === "no_computer") void preloadNewComputerDialog();
                }}
                onFocus={() => {
                  if (readinessNeeded.state === "no_computer") void preloadNewComputerDialog();
                }}
                onClick={() => {
                  service.close();
                  if (readinessNeeded.state === "no_computer") {
                    readinessNeeded.onCreateComputer();
                  } else {
                    readinessNeeded.onOpenComputers();
                  }
                }}
              >
                {channelReadinessActionLabel(readinessNeeded.state, t)}
              </Button>
            ) : registration && (connected || revoked) ? (
              <>
                {onDisconnect ? (
                  <Button
                    type="button"
                    variant="destructive-secondary"
                    disabled={disconnecting}
                    onClick={() => setConfirmDisconnect(true)}
                  >
                    {t("assistant.settings.channels.disconnect")}
                  </Button>
                ) : null}
                {revoked && !state.installUrl ? (
                  <Button
                    type="button"
                    disabled={state.busy}
                    onClick={() => void service.retry()}
                  >
                    <RetryLinedIcon aria-hidden size={14} />
                    {t("assistant.settings.channels.slackReinstall")}
                  </Button>
                ) : null}
              </>
            ) : loadFailed ? (
              <Button onClick={() => void service.reload()}>
                <RefreshIcon aria-hidden size={14} />
                {t("common.actions.retry")}
              </Button>
            ) : !registration && !managing ? (
              <Button
                type="submit"
                form="slack-connect-form"
                disabled={state.busy || !tokenEntered}
              >
                <ConnectorLinedIcon aria-hidden size={14} />
                {state.busy
                  ? t("assistant.channels.slack.creating")
                  : t("assistant.channels.slack.createApp")}
              </Button>
            ) : null}
          </DialogFooter>
        ) : null}
      </DialogContent>
      {registration && onDisconnect ? (
        <ConfirmationDialog
          layer="nested"
          open={confirmDisconnect}
          onOpenChange={setConfirmDisconnect}
          title={t("assistant.settings.channels.disconnectTitle", {
            brand: t("assistant.channels.brands.slack"),
          })}
          description={t("assistant.settings.channels.disconnectDescription", {
            brand: t("assistant.channels.brands.slack"),
          })}
          cancelLabel={t("assistant.settings.channels.cancel")}
          confirmLabel={t("assistant.settings.channels.disconnect")}
          tone="destructive"
          confirmBusy={disconnecting}
          onConfirm={() => {
            setDisconnecting(true);
            void onDisconnect(registration.connection.connectionId)
              .then((ok) => {
                if (ok) {
                  setConfirmDisconnect(false);
                  service.close();
                }
              })
              .finally(() => {
                setDisconnecting(false);
              });
          }}
        />
      ) : null}
    </Dialog>
  );
}
