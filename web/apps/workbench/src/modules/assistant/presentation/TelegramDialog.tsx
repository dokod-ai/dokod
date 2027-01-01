import { useEffect, useMemo, useState } from "react";
import { useSnapshot } from "valtio";
import { Button } from "@dokod/ui-system/components/button";
import { ConfirmationDialog } from "@dokod/ui-system/components/confirmation-dialog";
import { toast } from "@dokod/ui-system/components/sonner";
import { StatusDot } from "@dokod/ui-system/components/status-dot";
import { CopyStateIcon } from "@dokod/ui-system/components/copy-feedback";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@dokod/ui-system/components/dialog";
import { Input } from "@dokod/ui-system/components/input";
import { Skeleton } from "@dokod/ui-system/components/skeleton";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  CheckIcon,
  ConnectorLinedIcon,
  CopyIcon,
  OpenLinkLinedIcon,
  RefreshIcon,
  RetryLinedIcon,
  TelegramBrandIcon,
} from "@dokod/ui-system/icons/system-icons";
import { preventImeSubmit } from "@dokod/ui-system/utils";
import { useDokodI18n, type DokodTranslateFn } from "../../../i18n";
import type { ChannelPermissionSnapshot, IAssistantService } from "../contract";
import {
  TELEGRAM_BOTFATHER_URL,
  TELEGRAM_ISSUE_SETTINGS,
  TELEGRAM_WEBHOOK_DIAGNOSTIC_KEYS,
  isTelegramTakeOverIssue,
  isTelegramWebhookIssue,
  telegramDiagnosticIssues,
  type TelegramController,
  type TelegramDiagnosticIssue,
  type TelegramTakeOverIssue,
} from "../domain/telegram";
import { telegramManagedError } from "../application/telegram-service";
import { DialogBackButton } from "../../../shared/DialogBackButton";
import { InlineLoadingSkeleton } from "../../../shared/LoadingSkeleton";
import { useCopyFeedback } from "../../../shared/useCopyFeedback";
import { preloadNewComputerDialog } from "../../computers/presentation";
import {
  ChannelDialogReadinessCard,
  channelReadinessActionLabel,
  type ChannelReadinessActions,
} from "./ChannelReadinessNotice";
import { GuestConversationSettings } from "./GuestConversationSettings";
import { registrationQr } from "./registration-qr";

export function TelegramDialog({
  service,
  readiness,
  assistantService,
  onDisconnect,
}: {
  service: TelegramController;
  readiness?: ChannelReadinessActions;
  assistantService?: IAssistantService;
  onDisconnect?: (connectionId: string) => Promise<boolean>;
}) {
  const { t } = useDokodI18n();
  const state = useSnapshot(service.store, { sync: true });
  const registration = state.registration;
  const managed = state.managed;
  const managing = Boolean(state.connectionId);
  const replacing = state.replacing && Boolean(registration);
  const loadingExisting = managing && !registration && state.busy;
  const loadFailed = managing && !registration && !state.busy;
  const managedMode = !managing && !registration && state.mode === "managed";
  const checkingMode = !managing && !registration && state.mode === "checking";
  const manualMode = !managing && !registration && state.mode === "manual";
  const managedConnected = managedMode && managed?.status === "connected";
  const showQuickShell = managedMode && !managedConnected;
  const managedActive =
    managedMode &&
    Boolean(managed && (managed.status === "waiting" || managed.status === "awaiting_bot"));
  const managedTerminal =
    managedMode &&
    Boolean(managed && (managed.status === "expired" || managed.status === "failed"));
  const connected = registration?.status === "connected" || managedConnected;
  const readinessNeeded =
    connected && !replacing && readiness && readiness.state !== "ready"
      ? readiness
      : null;

  const managedUri = managedActive && managed?.startUrl ? managed.startUrl : undefined;
  const managedQr = useMemo(
    () => (managedUri === undefined ? null : registrationQr(managedUri)),
    [managedUri],
  );
  const { copied, copy: copyWithFeedback, reset: resetCopied } = useCopyFeedback({
    copiedLabel: t("assistant.channels.registration.copied"),
  });
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [confirmRestartTakeOver, setConfirmRestartTakeOver] = useState(false);
  useEffect(() => {
    if (!state.open) {
      resetCopied();
      setConfirmDisconnect(false);
      setDisconnecting(false);
    }
  }, [resetCopied, state.open]);

  const expiringSoon =
    state.managedRemainingSeconds > 0 && state.managedRemainingSeconds <= 30;
  const botLink =
    managedConnected && managed?.botUsername
      ? `https://t.me/${managed.botUsername}`
      : "";
  const tokenReady = Boolean(state.botToken.trim());
  const step1ActionVariant = tokenReady ? "outline" : "default";
  const showFooter = !showQuickShell || Boolean(state.error);

  return (
    <Dialog
      open={state.open}
      onOpenChange={(open) => {
        if (!open) service.close();
      }}
    >
      <DialogContent
        className={`dokod-dialog ${showQuickShell ? "sm:max-w-[420px]" : "sm:max-w-[480px]"}`}
        closeLabel={t("assistant.channels.telegram.closeLabel")}
      >
        <DialogHeader>
          {manualMode && state.managedEnabled ? (
            <DialogBackButton
              variant="ghost"
              size="xs"
              className="-ml-2 mb-1 w-fit text-[var(--text-tertiary)] hover:text-[var(--text-primary)]"
              disabled={state.busy}
              onBack={() => service.switchMode("managed")}
            >
              <ArrowLeftIcon aria-hidden size={14} />
              {t("assistant.channels.telegram.managed.useQuickCreate")}
            </DialogBackButton>
          ) : null}
          {showQuickShell ? (
            <div className="flex items-center gap-2.5">
              <span
                aria-hidden
                className="grid size-8 shrink-0 place-items-center rounded-[var(--radius-control)] border border-[var(--border-1)] bg-[var(--background-soft)]"
              >
                <TelegramBrandIcon size={18} />
              </span>
              <DialogTitle>{t("assistant.channels.telegram.titleConnect")}</DialogTitle>
            </div>
          ) : (
            <DialogTitle>
              {state.replacing
                ? t("assistant.channels.telegram.titleReplace")
                : connected || managing
                  ? t("assistant.channels.telegram.titleConnected")
                  : manualMode && state.managedEnabled
                    ? t("assistant.channels.telegram.managed.titleCustom")
                    : t("assistant.channels.telegram.titleConnect")}
            </DialogTitle>
          )}
          <DialogDescription
            className={manualMode ? "sr-only" : undefined}
          >
            {managedMode
              ? t("assistant.channels.telegram.managed.description")
              : state.replacing
                ? t("assistant.channels.telegram.replaceDescription")
                : t("assistant.channels.telegram.description")}
          </DialogDescription>
        </DialogHeader>

        {replacing ? (
          <form
            id="telegram-replace-form"
            className="flex flex-col gap-3 rounded-[var(--radius-control)] border border-[var(--border-1)] bg-[var(--background-soft)] p-4"
            onKeyDown={preventImeSubmit}
            onSubmit={(event) => {
              event.preventDefault();
              void service.replaceCredentials().then((replaced) => {
                if (replaced) {
                  toast.success(t("assistant.settings.channels.telegramTokenReplaced"));
                }
              });
            }}
          >
            <TelegramTokenField
              token={state.botToken}
              onChange={(value) => service.changeToken(value)}
            />
          </form>
        ) : registration ? (
          <div className="flex flex-col gap-3 rounded-[var(--radius-control)] border border-[var(--border-1)] bg-[var(--background-soft)] p-4">
            <p className="m-0 type-small-strong text-[var(--text-primary)]">
              @{registration.username}
            </p>
            {registration.status === "connected" ? (
              <>
                <p role="status" className="m-0 type-small text-[var(--text-secondary)]">
                  {t("assistant.channels.telegram.connectedStatus")}
                </p>
                <p className="m-0 type-meta leading-relaxed text-[var(--text-tertiary)]">
                  {t("assistant.channels.telegram.connectedGroupHint", {
                    username: registration.username,
                  })}
                </p>
              </>
            ) : registration.startUrl && registration.status === "pending" ? (
              <>
                <p className="m-0 type-small text-[var(--text-secondary)]">
                  {t("assistant.channels.telegram.pendingPrompt")}
                </p>
                <a
                  className="inline-flex w-fit items-center gap-1 type-small font-medium text-[var(--status-info-strong)] underline underline-offset-4"
                  href={registration.startUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-open-external
                >
                  {t("assistant.channels.telegram.openTelegram")}
                </a>
              </>
            ) : (
              <div className="flex items-center justify-between gap-3">
                {registration.status === "expired" ? (
                  <p className="m-0 type-small text-[var(--text-secondary)]">
                    {t("assistant.channels.telegram.expiredNotice")}
                  </p>
                ) : (
                  <span />
                )}
                <Button
                  size="sm"
                  disabled={state.busy}
                  onClick={() => void service.restart()}
                >
                  <RefreshIcon aria-hidden size={14} />
                  {t("assistant.channels.telegram.generateLink")}
                </Button>
              </div>
            )}
          </div>
        ) : loadingExisting || checkingMode || (managedMode && !managed && state.busy) ? (
          <div
            role="status"
            aria-busy="true"
            aria-label={t("common.loading.default")}
            className="flex flex-col gap-3 rounded-[var(--radius-control)] border border-[var(--border-1)] bg-[var(--background-soft)] p-4"
          >
            <Skeleton className="h-4 w-32" />
            <Skeleton className="h-4 w-3/4" />
          </div>
        ) : loadFailed ? null : managedMode ? (
          <div className="flex flex-col gap-4">
            {managedConnected && managed ? (
              <div className="flex flex-col gap-3 rounded-[var(--radius-control)] border border-[var(--border-1)] bg-[var(--background-soft)] p-4">
                <div
                  role="status"
                  className="dokod-pop-check flex items-center gap-2 rounded-[var(--radius-control)] border border-[color-mix(in_srgb,var(--state-success)_35%,var(--border-1))] bg-[color-mix(in_srgb,var(--state-success)_10%,transparent)] px-3 py-2 type-small font-medium text-[var(--state-success)]"
                >
                  <CheckIcon aria-hidden size={16} />
                  <span>
                    {managed.botUsername
                      ? `@${managed.botUsername}`
                      : t("assistant.channels.telegram.connectedStatus")}
                  </span>
                </div>
                <p className="m-0 type-small text-[var(--text-secondary)]">
                  {t("assistant.channels.telegram.connectedStatus")}
                </p>
                {botLink ? (
                  <Button variant="outline" size="sm" className="w-fit" asChild>
                    <a href={botLink} target="_blank" rel="noopener noreferrer" data-open-external>
                      <OpenLinkLinedIcon aria-hidden size={14} />
                      {t("assistant.channels.telegram.managed.openBot", {
                        username: managed.botUsername,
                      })}
                    </a>
                  </Button>
                ) : null}
                {managed.botUsername ? (
                  <p className="m-0 type-meta leading-relaxed text-[var(--text-tertiary)]">
                    {t("assistant.channels.telegram.connectedGroupHint", {
                      username: managed.botUsername,
                    })}
                  </p>
                ) : null}
              </div>
            ) : managedActive && managed ? (
              <div className="flex flex-col gap-3 rounded-[var(--radius-control)] border border-[var(--border-1)] bg-[var(--background-soft)] p-4">
                {managedQr ? (
                  <div className="relative mx-auto overflow-hidden rounded-xl border border-[var(--border-1)] bg-white p-2 shadow-xs">
                    <svg
                      role="img"
                      aria-label={t("assistant.channels.telegram.managed.qrAria")}
                      viewBox={`0 0 ${managedQr.size} ${managedQr.size}`}
                      width="196"
                      height="196"
                      className="block h-auto max-w-full"
                      shapeRendering="crispEdges"
                    >
                      <rect width={managedQr.size} height={managedQr.size} fill="white" />
                      <path d={managedQr.path} fill="black" />
                    </svg>
                    <div aria-hidden className="dokod-qr-laser" />
                  </div>
                ) : null}

                {managedUri ? (
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    <Button size="sm" asChild>
                      <a href={managedUri} target="_blank" rel="noopener noreferrer" data-open-external>
                        <OpenLinkLinedIcon aria-hidden size={14} />
                        {t("assistant.channels.telegram.managed.openTelegram")}
                      </a>
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={(event) => {
                        void copyWithFeedback(managedUri, {
                          anchor: event.currentTarget,
                        });
                      }}
                    >
                      <CopyStateIcon
                        copied={copied}
                        idleIcon={<CopyIcon aria-hidden size={14} />}
                        copiedIcon={
                          <CheckIcon
                            aria-hidden
                            size={14}
                            className="text-[var(--state-success)]"
                          />
                        }
                      />
                      <span className={copied ? "text-[var(--state-success)]" : undefined}>
                        {copied
                          ? t("assistant.channels.registration.copied")
                          : t("assistant.channels.registration.copyLink")}
                      </span>
                    </Button>
                  </div>
                ) : null}

                <div className="flex items-center justify-between gap-2 border-t border-[var(--border-1)] pt-2.5 type-meta text-[var(--text-secondary)] first:border-t-0 first:pt-0">
                  <span role="status">
                    {managed.status === "awaiting_bot"
                      ? t("assistant.channels.telegram.managed.awaitingBot")
                      : t("assistant.channels.telegram.managed.waitingStart")}
                  </span>
                  {state.managedRemainingSeconds > 0 ? (
                    <span
                      className={`tabular-nums ${
                        expiringSoon
                          ? "font-medium text-[var(--state-warning)]"
                          : "text-[var(--text-tertiary)]"
                      }`}
                    >
                      {t("assistant.channels.remainingSeconds", {
                        count: state.managedRemainingSeconds,
                      })}
                    </span>
                  ) : null}
                </div>
              </div>
            ) : managedTerminal && managed ? (
              <div className="flex items-center justify-between gap-3 rounded-[var(--radius-control)] border border-[var(--border-1)] bg-[var(--background-soft)] p-4">
                <p role="status" className="m-0 type-small text-[var(--text-secondary)]">
                  {managed.status === "expired"
                    ? t("assistant.channels.telegram.expiredNotice")
                    : telegramManagedError(managed.lastError)}
                </p>
                <Button
                  size="sm"
                  disabled={state.busy}
                  onClick={() => void service.restartManaged()}
                >
                  <RetryLinedIcon aria-hidden size={14} />
                  {t("common.actions.retry")}
                </Button>
              </div>
            ) : null}

            {!managedConnected ? (
              <div className="flex justify-center border-t border-[var(--border-1)] pt-3">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="text-[var(--text-tertiary)] hover:text-[var(--text-primary)]"
                  onClick={() => service.switchMode("manual")}
                >
                  {t("assistant.channels.telegram.managed.useExistingToken")}
                  <ArrowRightIcon aria-hidden size={14} />
                </Button>
              </div>
            ) : null}
          </div>
        ) : manualMode ? (
          <div className="flex min-w-0 flex-col gap-3.5">
            <div className="flex flex-col gap-3 rounded-[var(--radius-control)] border border-[var(--border-1)] bg-[var(--background-soft)] p-4">
              <div className="flex items-center gap-2">
                <span
                  className={`inline-flex size-5 shrink-0 items-center justify-center rounded-full type-meta font-semibold tabular-nums ${
                    tokenReady
                      ? "bg-[var(--state-success)] text-[var(--white-stationary)]"
                      : "bg-[var(--button-primary-bg)] text-[var(--button-primary-fg)]"
                  }`}
                >
                  {tokenReady ? <CheckIcon aria-hidden size={12} /> : "1"}
                </span>
                <span className="type-small-strong text-[var(--text-primary)]">
                  {t("assistant.channels.telegram.step1Title")}
                </span>
              </div>
              <Button
                asChild
                variant={step1ActionVariant}
                size="dialog"
                className="w-full"
              >
                <a
                  href={TELEGRAM_BOTFATHER_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-open-external
                >
                  <OpenLinkLinedIcon aria-hidden size={14} />
                  {t("assistant.channels.telegram.createBotLink")}
                </a>
              </Button>
            </div>

            <form
              id="telegram-connect-form"
              className="flex flex-col gap-3 rounded-[var(--radius-control)] border border-[var(--border-1)] bg-[var(--background-soft)] p-4"
              onKeyDown={preventImeSubmit}
              onSubmit={(event) => {
                event.preventDefault();
                void service.submit();
              }}
            >
              <div className="flex items-center gap-2">
                <span
                  className={`inline-flex size-5 shrink-0 items-center justify-center rounded-full type-meta font-semibold tabular-nums ${
                    tokenReady
                      ? "bg-[var(--button-primary-bg)] text-[var(--button-primary-fg)]"
                      : "bg-[var(--transparency-block)] text-[var(--text-primary)]"
                  }`}
                >
                  2
                </span>
                <span className="type-small-strong text-[var(--text-primary)]">
                  {t("assistant.channels.telegram.step2Title")}
                </span>
              </div>
              <TelegramTokenField
                token={state.botToken}
                onChange={(value) => service.changeToken(value)}
              />
            </form>
          </div>
        ) : null}

        {registration && !replacing && registration.status === "connected" && assistantService ? (
          <>
            <TelegramDiagnosticsSection
              connectionId={registration.connection.connectionId}
              assistantService={assistantService}
              onUpdateToken={() => service.startReplacing()}
            />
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
          </>
        ) : null}

        {readinessNeeded ? (
          <ChannelDialogReadinessCard state={readinessNeeded.state} />
        ) : null}

        {state.busy && !loadingExisting && !(managedMode && !managed) ? (
          <InlineLoadingSkeleton
            label={t("assistant.channels.telegram.connecting")}
            className="h-4 w-28"
          />
        ) : null}
        {state.error ? (
          state.receiverConflict && registration ? (
            <div
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[color-mix(in_srgb,var(--state-danger)_35%,var(--border-1))] bg-[color-mix(in_srgb,var(--state-danger)_8%,transparent)] px-3 py-2 type-meta text-[var(--state-danger)]"
              role="alert"
            >
              <span className="min-w-0 flex-1">{state.error}</span>
              <Button
                type="button"
                variant="outline"
                size="xs"
                className="shrink-0"
                disabled={state.busy}
                onClick={() => setConfirmRestartTakeOver(true)}
              >
                {t("assistant.settings.channels.telegramDiagnostics.connectToDokod")}
              </Button>
            </div>
          ) : (
            <p
              className="m-0 rounded-lg border border-[color-mix(in_srgb,var(--state-danger)_35%,var(--border-1))] bg-[color-mix(in_srgb,var(--state-danger)_8%,transparent)] px-3 py-2 type-meta text-[var(--state-danger)]"
              role="alert"
            >
              {state.error}
            </p>
          )
        ) : null}

        {showFooter ? (
          <DialogFooter>
            <Button variant="ghost" onClick={() => service.close()}>
              {readinessNeeded
                ? t("assistant.settings.channels.readiness.later")
                : replacing
                  ? t("assistant.channels.telegram.cancel")
                  : connected
                      ? t("assistant.channels.telegram.done")
                      : managing && !registration
                        ? t("common.actions.close")
                        : t("assistant.channels.telegram.cancel")}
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
            ) : replacing ? (
              <Button
                type="submit"
                form="telegram-replace-form"
                disabled={state.busy || !tokenReady}
              >
                {t("assistant.channels.telegram.verifyAndReplace")}
              </Button>
            ) : loadFailed ? (
              <Button onClick={() => void service.reload()}>
                <RefreshIcon aria-hidden size={14} />
                {t("common.actions.retry")}
              </Button>
            ) : managedMode && state.error ? (
              <Button onClick={() => void service.restartManaged()}>
                <RetryLinedIcon aria-hidden size={14} />
                {t("common.actions.retry")}
              </Button>
            ) : manualMode ? (
              <Button
                type="submit"
                form="telegram-connect-form"
                disabled={state.busy || !tokenReady}
              >
                <ConnectorLinedIcon aria-hidden size={14} />
                {t("assistant.channels.telegram.verifyAndConnect")}
              </Button>
            ) : registration && managing ? (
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
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => service.startReplacing()}
                >
                  {t("assistant.settings.channels.telegramDiagnostics.updateToken")}
                </Button>
              </>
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
            brand: t("assistant.channels.brands.telegram"),
          })}
          description={t("assistant.settings.channels.disconnectDescription", {
            brand: t("assistant.channels.brands.telegram"),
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
      {registration ? (
        <TelegramTakeOverDialog
          issue="webhook_unset"
          open={confirmRestartTakeOver}
          busy={state.busy}
          onOpenChange={setConfirmRestartTakeOver}
          onConfirm={() => {
            void service.restart({ takeOver: true }).finally(() => {
              setConfirmRestartTakeOver(false);
            });
          }}
        />
      ) : null}
    </Dialog>
  );
}

function TelegramTakeOverDialog({
  issue,
  open,
  busy,
  onOpenChange,
  onConfirm,
}: {
  issue: TelegramTakeOverIssue | null;
  open: boolean;
  busy: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => void;
}) {
  const { t } = useDokodI18n();
  const unset = issue === "webhook_unset";
  return (
    <ConfirmationDialog
      layer="nested"
      open={open}
      onOpenChange={onOpenChange}
      title={t(
        unset
          ? "assistant.settings.channels.telegramDiagnostics.takeOverUnsetTitle"
          : "assistant.settings.channels.telegramDiagnostics.takeOverTitle",
      )}
      description={t(
        unset
          ? "assistant.settings.channels.telegramDiagnostics.takeOverUnsetDescription"
          : "assistant.settings.channels.telegramDiagnostics.takeOverExternalDescription",
      )}
      cancelLabel={t("assistant.settings.channels.cancel")}
      confirmLabel={t(
        unset
          ? "assistant.settings.channels.telegramDiagnostics.connectToDokod"
          : "assistant.settings.channels.telegramDiagnostics.switchBackToDokod",
      )}
      tone="destructive"
      confirmBusy={busy}
      onConfirm={onConfirm}
    />
  );
}

function TelegramTokenField({
  token,
  onChange,
}: {
  token: string;
  onChange: (value: string) => void;
}) {
  const { t } = useDokodI18n();
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
        <label
          htmlFor="telegram-bot-token"
          className="type-meta font-medium text-[var(--text-secondary)]"
        >
          {t("assistant.channels.telegram.botTokenLabel")}
        </label>
        <span className="type-meta text-[var(--text-tertiary)]">
          {t("assistant.channels.telegram.botTokenShortHint")}
        </span>
      </div>
      <Input
        id="telegram-bot-token"
        type="password"
        autoComplete="off"
        placeholder="123456:ABC-DEF…"
        value={token}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  );
}

function telegramDiagnosticLabel(
  issue: TelegramDiagnosticIssue,
  t: DokodTranslateFn,
): string {
  if (isTelegramWebhookIssue(issue)) {
    return t(TELEGRAM_WEBHOOK_DIAGNOSTIC_KEYS[issue]);
  }
  switch (issue) {
    case "privacy_mode_enabled":
      return t("assistant.settings.channels.telegramDiagnostics.privacyModeEnabled");
    case "cannot_join_groups":
      return t("assistant.settings.channels.telegramDiagnostics.cannotJoinGroups");
    case "topics_disabled":
      return t("assistant.settings.channels.telegramDiagnostics.topicsDisabled");
  }
}

function telegramFixLabel(issue: TelegramDiagnosticIssue, t: DokodTranslateFn): string {
  switch (issue) {
    case "webhook_external":
    case "webhook_other_connection":
      return t("assistant.settings.channels.telegramDiagnostics.switchBackToDokod");
    case "webhook_unset":
      return t("assistant.settings.channels.telegramDiagnostics.connectToDokod");
    case "webhook_delivery_failing":
      return t("assistant.settings.channels.telegramDiagnostics.reconnect");
    case "webhook_unknown":
      return t("assistant.settings.channels.refreshPermissions");
    case "privacy_mode_enabled":
      return t("assistant.settings.channels.telegramDiagnostics.disablePrivacyMode");
    case "cannot_join_groups":
      return t("assistant.settings.channels.telegramDiagnostics.allowJoinGroups");
    case "topics_disabled":
      return t("assistant.settings.channels.telegramDiagnostics.enableTopics");
  }
}

function TelegramDiagnosticsSection({
  connectionId,
  assistantService,
  onUpdateToken,
}: {
  connectionId: string;
  assistantService: IAssistantService;
  onUpdateToken: () => void;
}) {
  const { t } = useDokodI18n();
  const [confirmTakeOver, setConfirmTakeOver] = useState<TelegramTakeOverIssue | null>(null);
  const assistantState = useSnapshot(assistantService.store);
  const permissions: ChannelPermissionSnapshot | undefined =
    assistantState.channelPermissions?.[connectionId];
  if (!permissions) return null;

  const checkErrorCode = permissions.checkErrorCode ?? "";
  const issues = checkErrorCode ? [] : telegramDiagnosticIssues(permissions.telegram);
  const hasIssues = issues.length > 0;
  const tokenRevoked =
    checkErrorCode === "PERMISSION_DENIED" || checkErrorCode === "UNAUTHENTICATED";
  if (!checkErrorCode && !hasIssues) return null;

  const refreshPermissions = () => {
    void assistantService
      .checkChannelPermissions(connectionId, true)
      .then((result) => {
        if (result && telegramDiagnosticIssues(result.telegram).length === 0) {
          toast.success(t("assistant.settings.channels.telegramDiagnostics.upToDate"));
        }
      })
      .catch(() => {
        toast.error(t("assistant.settings.channels.permissionsCheckFailed"));
      });
  };

  const runWebhookRepair = (takeOver: boolean) => {
    void assistantService
      .repairTelegramWebhook(connectionId, takeOver ? { takeOver: true } : undefined)
      .then((outcome) => {
        if (outcome === null) return;
        if (outcome === "repaired") {
          toast.success(t("assistant.settings.channels.telegramDiagnostics.webhookRepaired"));
        } else if (outcome === "token_invalid") {
          toast.error(t("assistant.settings.channels.telegramDiagnostics.webhookRepairTokenInvalid"));
        } else if (outcome === "conflict") {
          const latest = assistantService.store.channelPermissions?.[connectionId]?.telegram;
          const latestIssue = telegramDiagnosticIssues(latest).find(isTelegramTakeOverIssue);
          toast.error(
            latestIssue
              ? telegramDiagnosticLabel(latestIssue, t)
              : t("assistant.settings.channels.telegramDiagnostics.webhookUnset"),
          );
        } else {
          toast.error(t("assistant.settings.channels.telegramDiagnostics.webhookRepairFailed"));
        }
      })
      .finally(() => {
        setConfirmTakeOver(null);
      });
  };

  const fixIssue = (issue: TelegramDiagnosticIssue) => {
    if (isTelegramTakeOverIssue(issue)) {
      setConfirmTakeOver(issue);
      return;
    }
    if (issue === "webhook_unknown") {
      refreshPermissions();
      return;
    }
    if (issue === "webhook_delivery_failing") {
      runWebhookRepair(false);
      return;
    }
    const setting = TELEGRAM_ISSUE_SETTINGS[issue];
    if (!setting) return;
    void assistantService.enableTelegramSetting(connectionId, setting).then((enabled) => {
      if (enabled === null) return;
      if (!enabled) {
        toast.error(t("assistant.settings.channels.telegramDiagnostics.applyFailed"));
      } else if (issue === "privacy_mode_enabled") {
        toast.success(t("assistant.settings.channels.telegramDiagnostics.privacyModeDisabled"));
      } else {
        toast.success(t("assistant.settings.channels.telegramDiagnostics.applied"));
      }
    });
  };

  if (checkErrorCode) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-control)] border border-[color-mix(in_srgb,var(--status-warning-strong)_30%,var(--border-1))] bg-[var(--surface-warning-subtle)] p-3.5">
        <span
          className={`inline-flex min-w-0 flex-1 items-start gap-1.5 text-[12px] leading-4 ${
            tokenRevoked ? "text-[var(--state-danger)]" : "text-[var(--status-warning-strong)]"
          }`}
        >
          <StatusDot
            tone={tokenRevoked ? "red" : "amber"}
            size="xs"
            className="mt-1 shrink-0"
          />
          <span className="min-w-0">
            {tokenRevoked
              ? t("assistant.settings.channels.telegramDiagnostics.tokenRevoked")
              : t("assistant.settings.channels.telegramDiagnostics.checkFailed")}
          </span>
        </span>
        <div className="flex shrink-0 items-center gap-1.5">
          {tokenRevoked ? (
            <Button type="button" variant="outline" size="xs" onClick={onUpdateToken}>
              {t("assistant.settings.channels.telegramDiagnostics.updateToken")}
            </Button>
          ) : null}
          <Button
            type="button"
            variant="ghost"
            size="xs"
            disabled={permissions.checking}
            onClick={refreshPermissions}
          >
            {permissions.checking
              ? t("assistant.settings.channels.checkingPermissions")
              : t("assistant.settings.channels.refreshPermissions")}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <>
      <div className="flex flex-col gap-2.5 rounded-[var(--radius-control)] border border-[color-mix(in_srgb,var(--status-warning-strong)_30%,var(--border-1))] bg-[var(--surface-warning-subtle)] p-3.5">
        <ul className="m-0 flex list-none flex-col gap-2 p-0">
          {issues.map((issue) => {
            const danger = isTelegramTakeOverIssue(issue);
            const fix =
              TELEGRAM_ISSUE_SETTINGS[issue] ??
              (issue === "webhook_unknown" ? undefined : "webhook");
            return (
              <li
                key={issue}
                className={`flex min-w-0 flex-wrap items-center justify-between gap-2 text-[12px] leading-4 ${
                  danger
                    ? "text-[var(--state-danger)]"
                    : "text-[var(--status-warning-strong)]"
                }`}
              >
                <span className="inline-flex min-w-0 flex-1 items-start gap-1.5">
                  <StatusDot
                    tone={danger ? "red" : "amber"}
                    size="xs"
                    className="mt-1 shrink-0"
                  />
                  <span className="min-w-0">{telegramDiagnosticLabel(issue, t)}</span>
                </span>
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  className="shrink-0"
                  disabled={permissions.checking || Boolean(permissions.applying)}
                  onClick={() => fixIssue(issue)}
                >
                  {fix && permissions.applying === fix
                    ? t("assistant.settings.channels.telegramDiagnostics.applying")
                    : telegramFixLabel(issue, t)}
                </Button>
              </li>
            );
          })}
        </ul>
        <div className="flex flex-wrap items-center justify-end gap-1.5 border-t border-[color-mix(in_srgb,var(--status-warning-strong)_20%,var(--border-1))] pt-2">
          <Button asChild variant="outline" size="xs">
            <a
              href={permissions.updateUrl || TELEGRAM_BOTFATHER_URL}
              target="_blank"
              rel="noopener noreferrer"
            >
              {t("assistant.settings.channels.telegramDiagnostics.openBotFather")}
            </a>
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            disabled={permissions.checking || Boolean(permissions.applying)}
            onClick={refreshPermissions}
          >
            {permissions.checking
              ? t("assistant.settings.channels.checkingPermissions")
              : t("assistant.settings.channels.refreshPermissions")}
          </Button>
        </div>
      </div>
      <TelegramTakeOverDialog
        issue={confirmTakeOver}
        open={confirmTakeOver !== null}
        busy={permissions.applying === "webhook"}
        onOpenChange={(open) => {
          if (!open) setConfirmTakeOver(null);
        }}
        onConfirm={() => runWebhookRepair(true)}
      />
    </>
  );
}
