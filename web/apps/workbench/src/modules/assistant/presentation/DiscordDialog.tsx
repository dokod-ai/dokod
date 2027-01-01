import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useSnapshot } from "valtio";
import { proxy } from "valtio/vanilla";
import type { DiscordClient } from "@dokod/sdk";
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
import { Input } from "@dokod/ui-system/components/input";
import { Skeleton } from "@dokod/ui-system/components/skeleton";
import { StatusBadge } from "@dokod/ui-system/components/status-badge";
import { StatusDot } from "@dokod/ui-system/components/status-dot";
import { toast } from "@dokod/ui-system/components/sonner";
import {
  CheckIcon,
  ConnectorLinedIcon,
  OpenLinkLinedIcon,
  RefreshIcon,
  RetryLinedIcon,
} from "@dokod/ui-system/icons/system-icons";
import { preventImeSubmit } from "@dokod/ui-system/utils";
import { t as translate, useDokodI18n, type DokodTranslateFn } from "../../../i18n";
import type { ChannelPermissionSnapshot, IAssistantService } from "../contract";
import { DiscordService } from "../application/discord-service";
import { classifyChannelListenerError } from "../domain/channelListenerError";
import {
  DISCORD_DEVELOPER_PORTAL_URL,
  DISCORD_INTENT_DISABLED_ERROR,
  discordDiagnosticIssues,
  discordTokenRejected,
  type DiscordController,
  type DiscordDiagnosticIssue,
} from "../domain/discord";
import { InlineLoadingSkeleton } from "../../../shared/LoadingSkeleton";
import { preloadNewComputerDialog } from "../../computers/presentation";
import {
  ChannelDialogReadinessCard,
  channelReadinessActionLabel,
  type ChannelReadinessActions,
} from "./ChannelReadinessNotice";
import { GuestConversationSettings } from "./GuestConversationSettings";

const CARD = "rounded-[var(--radius-control)] border border-[var(--border-1)] bg-[var(--background-soft)] p-4";
const WARNING_BOX =
  "flex flex-col gap-2 rounded-lg border border-[color-mix(in_srgb,var(--status-warning-strong)_35%,var(--border-1))] bg-[var(--surface-warning-subtle)] px-3 py-2.5 type-meta text-[var(--status-warning-strong)]";
const DANGER_BOX =
  "flex flex-col gap-1 rounded-lg border border-[color-mix(in_srgb,var(--state-danger)_35%,var(--border-1))] bg-[var(--surface-danger-subtle)] px-3 py-2.5 type-meta text-[var(--status-danger-strong)]";

export function DiscordDialogHost({
  api,
  refresh,
  connectionId,
  replacing = false,
  onClose,
  onDisconnect,
  readiness,
  assistantService,
}: {
  api: DiscordClient;
  refresh: (connectedId?: string) => Promise<void>;
  connectionId?: string;
  /** Opens directly on the token replacement form of an existing connection. */
  replacing?: boolean;
  onClose: () => void;
  onDisconnect?: (connectionId: string) => Promise<boolean>;
  readiness?: ChannelReadinessActions;
  assistantService?: IAssistantService;
}) {
  const service = useMemo(
    () =>
      new DiscordService(api, refresh, (id) => {
        toast.success(translate("assistant.settings.channels.discordTokenReplaced"));
        void assistantService?.checkChannelPermissions(id, true).catch(() => {});
      }),
    [api, assistantService, refresh],
  );
  const openedRef = useRef(false);
  const state = useSnapshot(service.store);
  useLayoutEffect(() => {
    openedRef.current = true;
    service.open(connectionId, { replacing, read: assistantService?.readDiscordRegistration });
    return () => service.close();
  }, [assistantService, connectionId, replacing, service]);
  useEffect(() => {
    if (openedRef.current && !state.open && !service.store.open) onClose();
  }, [onClose, service, state.open]);
  return (
    <DiscordDialog
      service={service}
      onDisconnect={onDisconnect}
      readiness={readiness}
      assistantService={assistantService}
    />
  );
}

export function DiscordDialog({
  service,
  onDisconnect,
  readiness,
  assistantService,
}: {
  service: DiscordController;
  onDisconnect?: (connectionId: string) => Promise<boolean>;
  readiness?: ChannelReadinessActions;
  assistantService?: IAssistantService;
}) {
  const { t } = useDokodI18n();
  const state = useSnapshot(service.store, { sync: true }),
    registration = state.registration;
  const assistantState = useSnapshot(assistantService?.store ?? EMPTY_ASSISTANT_STORE);
  const permissions: ChannelPermissionSnapshot | undefined = registration
    ? assistantState.channelPermissions?.[registration.connection.connectionId]
    : undefined;
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  useEffect(() => {
    if (!state.open) {
      setConfirmDisconnect(false);
      setDisconnecting(false);
    }
  }, [state.open]);
  const connected = Boolean(registration),
    managing = Boolean(state.connectionId),
    replacing = state.replacing && Boolean(registration),
    loadingExisting = managing && !registration && state.busy,
    loadFailed = managing && !registration && !state.busy;
  const tokenRejected = discordTokenRejected(permissions);
  const listenerError = discordListenerError(registration?.lastError, tokenRejected);
  const readinessNeeded =
    connected && !replacing && !listenerError && readiness && readiness.state !== "ready"
      ? readiness
      : null;
  const tokenReady = Boolean(state.botToken.trim());
  const botName = registration
    ? registration.connection.displayName.trim() || registration.botUsername.trim()
    : "";

  return (
    <Dialog
      open={state.open}
      onOpenChange={(open) => {
        if (!open) service.close();
      }}
    >
      <DialogContent
        className="dokod-dialog sm:max-w-[480px]"
        closeLabel={t("assistant.channels.discord.closeLabel")}
      >
        <DialogHeader>
          <DialogTitle>
            {replacing
              ? t("assistant.channels.discord.titleReplace")
              : connected || managing
                ? t("assistant.channels.discord.titleConnected")
                : t("assistant.channels.discord.titleConnect")}
          </DialogTitle>
          <DialogDescription className={!managing && !registration ? "sr-only" : undefined}>
            {replacing
              ? t("assistant.channels.discord.replaceDescription")
              : t("assistant.channels.discord.description")}
          </DialogDescription>
        </DialogHeader>

        {loadingExisting ? (
          <div
            role="status"
            aria-busy="true"
            aria-label={t("common.loading.default")}
            className={`flex flex-col gap-3 ${CARD}`}
          >
            <Skeleton className="h-4 w-36" />
            <Skeleton className="h-4 w-3/4" />
          </div>
        ) : loadFailed ? null : !registration ? (
          <div className="flex min-w-0 flex-col gap-3.5">
            <div className={`flex flex-col gap-3 ${CARD}`}>
              <StepHeading done={tokenReady} active index={1}>
                {t("assistant.channels.discord.step1Title")}
              </StepHeading>
              <Button asChild variant={tokenReady ? "outline" : "default"} size="dialog" className="w-full">
                <a
                  href={DISCORD_DEVELOPER_PORTAL_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-open-external
                >
                  <OpenLinkLinedIcon aria-hidden size={14} />
                  {t("assistant.channels.discord.openDeveloperPortal")}
                </a>
              </Button>
              <ol className="m-0 flex list-decimal flex-col gap-1 pl-5 type-meta text-[var(--text-secondary)]">
                <li>{t("assistant.channels.discord.createSteps.newApplication")}</li>
                <li>{t("assistant.channels.discord.createSteps.botPage")}</li>
                <li>
                  <strong className="font-medium text-[var(--text-primary)]">
                    {t("assistant.channels.discord.createSteps.messageContentIntent")}
                  </strong>
                </li>
                <li>{t("assistant.channels.discord.createSteps.resetToken")}</li>
              </ol>
            </div>
            <form
              id="discord-connect-form"
              className={`flex flex-col gap-3 ${CARD}`}
              onKeyDown={preventImeSubmit}
              onSubmit={(event) => {
                event.preventDefault();
                void service.submit();
              }}
            >
              <StepHeading active={tokenReady} index={2}>
                {t("assistant.channels.discord.step2Title")}
              </StepHeading>
              <DiscordTokenField token={state.botToken} onChange={(value) => service.changeToken(value)} />
            </form>
          </div>
        ) : replacing ? (
          <form
            id="discord-replace-form"
            className={`flex flex-col gap-3 ${CARD}`}
            onKeyDown={preventImeSubmit}
            onSubmit={(event) => {
              event.preventDefault();
              void service.replaceCredentials();
            }}
          >
            <DiscordTokenField token={state.botToken} onChange={(value) => service.changeToken(value)} />
          </form>
        ) : (
          <div className="flex min-w-0 flex-col gap-3.5">
            <div className={`flex min-w-0 flex-col gap-3 ${CARD}`}>
              <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                <p className="m-0 flex min-w-0 flex-wrap items-center gap-x-1.5 type-small-strong text-[var(--text-primary)]">
                  {botName ? <span className="truncate">{botName}</span> : null}
                  <span className="type-meta font-mono text-[var(--text-tertiary)]">
                    ({registration.applicationId})
                  </span>
                </p>
                {listenerError ? (
                  <StatusBadge
                    tone={listenerError.tone === "error" ? "err" : "warn"}
                    size="sm"
                    label={
                      listenerError.kind === "credentials_invalid"
                        ? t("assistant.settings.channels.status.credentialsInvalid")
                        : t("assistant.settings.channels.status.error")
                    }
                  />
                ) : null}
              </div>
              {listenerError ? (
                <div role="alert" className={listenerError.tone === "error" ? DANGER_BOX : WARNING_BOX}>
                  <strong className="font-semibold">{discordListenerErrorTitle(listenerError.kind, t)}</strong>
                  <span>{discordListenerErrorBody(listenerError.kind, t)}</span>
                </div>
              ) : (
                <>
                  <p role="status" className="m-0 flex items-start gap-1.5 type-small text-[var(--text-secondary)]">
                    <CheckIcon aria-hidden size={14} className="mt-0.5 shrink-0 text-[var(--state-success)]" />
                    <span className="min-w-0">
                      {t("assistant.channels.discord.ownerConfirmed", {
                        owner: registration.ownerUsername || registration.ownerUserId,
                        bot: registration.botUsername || botName,
                      })}
                    </span>
                  </p>
                  {managing ? (
                    <p className="m-0 type-meta text-[var(--text-tertiary)]">
                      {t("assistant.channels.discord.connectedStatus")}
                    </p>
                  ) : null}
                </>
              )}
            </div>
            {!managing && !listenerError && registration.inviteUrl ? (
              <div className={`flex flex-col gap-3 ${CARD}`}>
                <div className="type-small-strong text-[var(--text-primary)]">
                  {t("assistant.channels.discord.inviteTitle")}
                </div>
                <p className="m-0 type-small text-[var(--text-secondary)]">
                  {t("assistant.channels.discord.inviteHint")}
                </p>
                <Button asChild size="dialog" className="w-full">
                  <a href={registration.inviteUrl} target="_blank" rel="noopener noreferrer" data-open-external>
                    <OpenLinkLinedIcon aria-hidden size={14} />
                    {t("assistant.channels.discord.inviteButton")}
                  </a>
                </Button>
              </div>
            ) : null}
          </div>
        )}

        {connected && !replacing && registration && assistantService ? (
          <>
            {!tokenRejected ? (
              <DiscordDiagnosticsSection
                connectionId={registration.connection.connectionId}
                assistantService={assistantService}
                permissions={permissions}
              />
            ) : null}
            <div className={`flex flex-col gap-2.5 ${CARD}`}>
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
        {readinessNeeded ? <ChannelDialogReadinessCard state={readinessNeeded.state} /> : null}

        {state.busy && !loadingExisting ? (
          <InlineLoadingSkeleton label={t("assistant.channels.discord.connecting")} className="h-4 w-28" />
        ) : null}
        {state.intentDisabled ? (
          <div role="alert" className={WARNING_BOX}>
            <strong className="font-semibold">{t("assistant.channels.discord.intentTitle")}</strong>
            <span>{state.error}</span>
            <div className="flex flex-wrap items-center gap-1.5">
              <Button asChild variant="outline" size="xs">
                <a href={DISCORD_DEVELOPER_PORTAL_URL} target="_blank" rel="noopener noreferrer" data-open-external>
                  <OpenLinkLinedIcon aria-hidden size={12} />
                  {t("assistant.channels.discord.openDeveloperPortal")}
                </a>
              </Button>
              <Button
                type="submit"
                form={replacing ? "discord-replace-form" : "discord-connect-form"}
                variant="ghost"
                size="xs"
                disabled={state.busy || !tokenReady}
              >
                <RetryLinedIcon aria-hidden size={12} />
                {t("common.actions.retry")}
              </Button>
            </div>
          </div>
        ) : state.error ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[color-mix(in_srgb,var(--state-danger)_35%,var(--border-1))] bg-[color-mix(in_srgb,var(--state-danger)_8%,transparent)] px-3 py-2 sm:flex-nowrap">
            <p className="m-0 min-w-0 flex-1 type-meta text-[var(--state-danger)]" role="alert">
              {state.error}
            </p>
          </div>
        ) : null}

        <DialogFooter>
          <Button variant="ghost" onClick={() => service.close()}>
            {readinessNeeded
              ? t("assistant.settings.channels.readiness.later")
              : replacing
                ? t("assistant.channels.discord.cancel")
                : listenerError
                  ? t("common.actions.close")
                  : connected
                    ? t("assistant.channels.discord.done")
                    : managing && !registration
                      ? t("common.actions.close")
                      : t("assistant.channels.discord.cancel")}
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
                if (readinessNeeded.state === "no_computer") readinessNeeded.onCreateComputer();
                else readinessNeeded.onOpenComputers();
              }}
            >
              {channelReadinessActionLabel(readinessNeeded.state, t)}
            </Button>
          ) : replacing ? (
            <Button type="submit" form="discord-replace-form" disabled={state.busy || !tokenReady}>
              {t("assistant.channels.discord.verifyAndReplace")}
            </Button>
          ) : registration && (connected || listenerError?.requiresReconnect) ? (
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
                variant={listenerError?.requiresReconnect ? "default" : "outline"}
                onClick={() => service.startReplacing()}
              >
                {t("assistant.settings.channels.discordReplaceToken")}
              </Button>
            </>
          ) : loadFailed ? (
            <Button onClick={() => void service.reload()}>
              <RefreshIcon aria-hidden size={14} />
              {t("common.actions.retry")}
            </Button>
          ) : !registration && !managing ? (
            <Button type="submit" form="discord-connect-form" disabled={state.busy || !tokenReady}>
              <ConnectorLinedIcon aria-hidden size={14} />
              {t("assistant.channels.discord.verifyAndConnect")}
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
      {registration && onDisconnect ? (
        <ConfirmationDialog
          layer="nested"
          open={confirmDisconnect}
          onOpenChange={setConfirmDisconnect}
          title={t("assistant.settings.channels.disconnectTitle", {
            brand: t("assistant.channels.brands.discord"),
          })}
          description={t("assistant.settings.channels.disconnectDescription", {
            brand: t("assistant.channels.brands.discord"),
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
              .finally(() => setDisconnecting(false));
          }}
        />
      ) : null}
    </Dialog>
  );
}

const EMPTY_ASSISTANT_STORE = proxy<{
  readonly channelPermissions?: Readonly<Record<string, ChannelPermissionSnapshot>>;
}>({});

type DiscordListenerErrorKind = "credentials_invalid" | "intent_disabled" | "rate_limited" | "connection_failed";

/** The listener's state in words the owner can act on; an unknown code reads as a transient interruption. */
export function discordListenerError(
  lastError: string | undefined,
  tokenRejected: boolean,
): { kind: DiscordListenerErrorKind; tone: "error" | "warning"; requiresReconnect: boolean } | null {
  if (!tokenRejected && lastError?.trim() === DISCORD_INTENT_DISABLED_ERROR) {
    return { kind: "intent_disabled", tone: "error", requiresReconnect: false };
  }
  return classifyChannelListenerError(tokenRejected ? "credentials_invalid" : lastError);
}

function discordListenerErrorTitle(kind: DiscordListenerErrorKind, t: DokodTranslateFn): string {
  if (kind === "credentials_invalid") return t("assistant.channels.discord.listenerErrors.credentialsInvalidTitle");
  if (kind === "intent_disabled") return t("assistant.channels.discord.listenerErrors.intentDisabledTitle");
  if (kind === "rate_limited") return t("assistant.channels.discord.listenerErrors.rateLimitedTitle");
  return t("assistant.channels.discord.listenerErrors.connectionFailedTitle");
}

function discordListenerErrorBody(kind: DiscordListenerErrorKind, t: DokodTranslateFn): string {
  if (kind === "credentials_invalid") return t("assistant.channels.discord.listenerErrors.credentialsInvalidBody");
  if (kind === "intent_disabled") return t("assistant.channels.discord.listenerErrors.intentDisabledBody");
  if (kind === "rate_limited") return t("assistant.channels.discord.listenerErrors.rateLimitedBody");
  return t("assistant.channels.discord.listenerErrors.connectionFailedBody");
}

function StepHeading({
  index,
  active = false,
  done = false,
  children,
}: {
  index: number;
  active?: boolean;
  done?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="flex items-center gap-2">
      <span
        className={`inline-flex size-5 shrink-0 items-center justify-center rounded-full type-meta font-semibold tabular-nums ${
          done
            ? "bg-[var(--state-success)] text-[var(--white-stationary)]"
            : active
              ? "bg-[var(--button-primary-bg)] text-[var(--button-primary-fg)]"
              : "bg-[var(--transparency-block)] text-[var(--text-primary)]"
        }`}
      >
        {done ? <CheckIcon aria-hidden size={12} /> : index}
      </span>
      <span className="type-small-strong text-[var(--text-primary)]">{children}</span>
    </div>
  );
}

function DiscordTokenField({ token, onChange }: { token: string; onChange: (value: string) => void }) {
  const { t } = useDokodI18n();
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
        <label htmlFor="discord-bot-token" className="type-meta font-medium text-[var(--text-secondary)]">
          {t("assistant.channels.discord.botTokenLabel")}
        </label>
        <span className="type-meta text-[var(--text-tertiary)]">
          {t("assistant.channels.discord.botTokenShortHint")}
        </span>
      </div>
      <Input
        id="discord-bot-token"
        type="password"
        autoComplete="off"
        placeholder="MTA…"
        value={token}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  );
}

function discordIssueLabel(issue: DiscordDiagnosticIssue, t: DokodTranslateFn): string {
  if (issue === "intent_disabled") return t("assistant.settings.channels.discordDiagnostics.intentDisabled");
  if (issue === "no_servers") return t("assistant.settings.channels.discordDiagnostics.noServers");
  return t("assistant.settings.channels.discordDiagnostics.gatewayDisconnected");
}

/** The latest permission check of a connected bot; reading it never wakes a sandbox. */
function DiscordDiagnosticsSection({
  connectionId,
  assistantService,
  permissions,
}: {
  connectionId: string;
  assistantService: IAssistantService;
  permissions: ChannelPermissionSnapshot | undefined;
}) {
  const { t } = useDokodI18n();
  if (!permissions) return null;
  const issues = discordDiagnosticIssues(permissions.discord);
  const checkFailed = issues.length === 0 && Boolean(permissions.checkErrorCode);
  if (issues.length === 0 && !checkFailed) return null;
  const refreshPermissions = () => {
    void assistantService
      .checkChannelPermissions(connectionId, true)
      .then((result) => {
        if (result && discordDiagnosticIssues(result.discord).length === 0) {
          toast.success(t("assistant.settings.channels.discordDiagnostics.upToDate"));
        }
      })
      .catch(() => toast.error(t("assistant.settings.channels.permissionsCheckFailed")));
  };
  const actionFor = (issue: DiscordDiagnosticIssue) => {
    const href =
      issue === "intent_disabled"
        ? permissions.updateUrl || DISCORD_DEVELOPER_PORTAL_URL
        : issue === "no_servers"
          ? permissions.discord?.inviteUrl ?? ""
          : "";
    if (!href) return null;
    return (
      <Button asChild variant="outline" size="xs" className="shrink-0">
        <a href={href} target="_blank" rel="noopener noreferrer" data-open-external>
          {issue === "intent_disabled"
            ? t("assistant.settings.channels.discordDiagnostics.openBotSettings")
            : t("assistant.settings.channels.discordDiagnostics.inviteBot")}
        </a>
      </Button>
    );
  };
  return (
    <div className="flex flex-col gap-2.5 rounded-[var(--radius-control)] border border-[color-mix(in_srgb,var(--status-warning-strong)_30%,var(--border-1))] bg-[var(--surface-warning-subtle)] p-3.5">
      <ul className="m-0 flex list-none flex-col gap-2 p-0">
        {checkFailed ? (
          <li className="flex min-w-0 items-start gap-1.5 text-[12px] leading-4 text-[var(--status-warning-strong)]">
            <StatusDot tone="amber" size="xs" className="mt-1 shrink-0" />
            <span className="min-w-0">{t("assistant.settings.channels.discordDiagnostics.checkFailed")}</span>
          </li>
        ) : (
          issues.map((issue) => {
            const danger = issue === "intent_disabled";
            return (
              <li
                key={issue}
                className={`flex min-w-0 flex-wrap items-center justify-between gap-2 text-[12px] leading-4 ${
                  danger ? "text-[var(--state-danger)]" : "text-[var(--status-warning-strong)]"
                }`}
              >
                <span className="inline-flex min-w-0 flex-1 items-start gap-1.5">
                  <StatusDot tone={danger ? "red" : "amber"} size="xs" className="mt-1 shrink-0" />
                  <span className="min-w-0">{discordIssueLabel(issue, t)}</span>
                </span>
                {actionFor(issue)}
              </li>
            );
          })
        )}
      </ul>
      <div className="flex justify-end border-t border-[color-mix(in_srgb,var(--status-warning-strong)_20%,var(--border-1))] pt-2">
        <Button type="button" variant="ghost" size="xs" disabled={permissions.checking} onClick={refreshPermissions}>
          {permissions.checking
            ? t("assistant.settings.channels.checkingPermissions")
            : t("assistant.settings.channels.refreshPermissions")}
        </Button>
      </div>
    </div>
  );
}
