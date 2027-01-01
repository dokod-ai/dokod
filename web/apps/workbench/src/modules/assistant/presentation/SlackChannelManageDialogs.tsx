import { useLayoutEffect, useMemo } from "react";
import { useSnapshot } from "valtio";
import type { SlackClient } from "@dokod/sdk";
import { Badge } from "@dokod/ui-system/components/badge";
import { Button } from "@dokod/ui-system/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@dokod/ui-system/components/dialog";
import { StatusBadge } from "@dokod/ui-system/components/status-badge";
import { StatusDot } from "@dokod/ui-system/components/status-dot";
import {
  OpenLinkLinedIcon,
  RefreshIcon,
  SlackBrandIcon,
} from "@dokod/ui-system/icons/system-icons";
import { preventImeSubmit } from "@dokod/ui-system/utils";
import { useDokodI18n } from "../../../i18n";
import { SlackAppUpdateService } from "../application/slack-service";
import type {
  Binding,
  ChannelPermissionSnapshot,
  IAssistantService,
} from "../contract";
import { GuestConversationSettings } from "./GuestConversationSettings";
import { SlackConfigurationTokenSteps } from "./SlackConfigurationTokenSteps";

export function SlackSharedManageDialog({
  open,
  binding,
  permissions,
  status,
  service,
  oauthStarting,
  onClose,
  onReauthorize,
  onUseOwnSlackApp,
  onRequestDisconnect,
}: {
  open: boolean;
  binding: Readonly<Binding> | null;
  permissions: ChannelPermissionSnapshot | undefined;
  status: { label: string; tone: "ok" | "warn" | "err" | "idle" };
  service: IAssistantService;
  oauthStarting: boolean;
  onClose: () => void;
  onReauthorize: (connectionId: string) => void;
  onUseOwnSlackApp: () => void;
  onRequestDisconnect: (binding: Readonly<Binding>) => void;
}) {
  const { t } = useDokodI18n();
  if (!binding) return null;

  const teamName = (binding.teamName ?? "").trim();
  const botName = binding.displayName.trim() || teamName || t("assistant.channels.brands.slack");
  const missingScopes = Boolean(permissions && permissions.missingScopes.length > 0);
  const brand = t("assistant.channels.brands.slack");

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => { if (!nextOpen) onClose(); }}>
      <DialogContent
        className="dokod-dialog sm:max-w-[460px]"
        closeLabel={t("assistant.channels.slack.closeLabel")}
      >
        <DialogHeader>
          <div className="flex items-center gap-2.5">
            <span
              aria-hidden
              className="grid size-8 shrink-0 place-items-center rounded-[var(--radius-control)] border border-[var(--border-1)] bg-[var(--background-soft)]"
            >
              <SlackBrandIcon size={18} />
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <DialogTitle className="truncate">{botName}</DialogTitle>
                <Badge variant="muted" className="shrink-0">
                  {t("assistant.settings.channels.slackAppShared")}
                </Badge>
                <StatusBadge tone={status.tone} size="sm" label={status.label} />
              </div>
              {teamName ? (
                <DialogDescription className="mt-0.5 truncate">
                  {t("assistant.settings.channels.slackSharedManageDescription", {
                    team: teamName,
                  })}
                </DialogDescription>
              ) : (
                <DialogDescription className="sr-only">
                  {t("assistant.settings.channels.guestPermissionsTitle", { brand })}
                </DialogDescription>
              )}
            </div>
          </div>
        </DialogHeader>

        <div className="flex flex-col gap-3">
          {missingScopes ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-control)] border border-[color-mix(in_srgb,var(--status-warning-strong)_35%,var(--border-1))] bg-[var(--surface-warning-subtle)] px-3.5 py-2.5">
              <span className="inline-flex min-w-0 flex-1 items-start gap-1.5 text-[12px] leading-4 text-[var(--status-warning-strong)]">
                <StatusDot tone="amber" size="xs" className="mt-1 shrink-0" />
                <span className="min-w-0">
                  {t("assistant.settings.channels.slackSharedPermissionsMissing")}
                </span>
              </span>
              <Button
                type="button"
                variant="outline"
                size="xs"
                disabled={oauthStarting}
                onClick={() => onReauthorize(binding.connectionId)}
              >
                {t("assistant.settings.channels.slackReauthorize")}
              </Button>
            </div>
          ) : null}

          <div className="flex flex-col gap-2.5 rounded-[var(--radius-control)] border border-[var(--border-1)] bg-[var(--background-soft)] p-4">
            <div className="type-small-strong text-[var(--text-primary)]">
              {t("assistant.settings.channels.guestPermissions")}
            </div>
            <GuestConversationSettings
              service={service}
              connectionId={binding.connectionId}
              allowGuests={false}
              variant="section"
              onUseOwnSlackApp={() => {
                onClose();
                onUseOwnSlackApp();
              }}
            />
          </div>
        </div>

        <DialogFooter className="sm:justify-between">
          <Button
            type="button"
            variant="destructive-secondary"
            onClick={() => {
              onClose();
              onRequestDisconnect(binding);
            }}
          >
            {t("assistant.settings.channels.disconnect")}
          </Button>
          <Button type="button" onClick={onClose}>
            {t("assistant.channels.slack.done")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function SlackPermissionsUpdateDialog({
  open,
  binding,
  permissions,
  api,
  onClose,
  onRefreshPermissions,
}: {
  open: boolean;
  binding: Readonly<Binding> | null;
  permissions: ChannelPermissionSnapshot | undefined;
  api: SlackClient;
  onClose: () => void;
  onRefreshPermissions: (connectionId: string) => Promise<boolean>;
}) {
  const { t } = useDokodI18n();
  const service = useMemo(() => new SlackAppUpdateService(api), [api]);
  const connectionId = open ? binding?.connectionId ?? "" : "";
  useLayoutEffect(() => {
    if (connectionId) service.open(connectionId);
    return () => service.close();
  }, [connectionId, service]);
  const state = useSnapshot(service.store, { sync: true });

  if (!binding) return null;

  const hasMissingEvents = Boolean(permissions?.missingEvents?.length);
  const missingCount = permissions?.missingScopes.length ?? 0;
  const homeTabDisabled = Boolean(permissions?.slackHomeTabDisabled);
  const checking = Boolean(permissions?.checking);
  const tokenEntered = Boolean(state.configurationToken.trim());

  const issueSummary = homeTabDisabled && missingCount === 0 && !hasMissingEvents
    ? t("assistant.settings.channels.slackHomeTabDisabled")
    : hasMissingEvents
      ? t("assistant.settings.channels.eventsUpdateNotice")
      : t("assistant.settings.channels.permissionsUpdateNotice", { count: missingCount });

  const update = () => {
    void service.update().then((result) => {
      if (result !== "updated") return;
      void onRefreshPermissions(binding.connectionId).then((upToDate) => {
        if (upToDate) onClose();
      });
    });
  };
  const checkAgain = () => {
    void onRefreshPermissions(binding.connectionId).then((upToDate) => {
      if (upToDate) onClose();
    });
  };

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => { if (!nextOpen) onClose(); }}>
      <DialogContent
        className="dokod-dialog sm:max-w-[480px]"
        closeLabel={t("assistant.channels.slack.closeLabel")}
      >
        <DialogHeader>
          <div className="flex items-center gap-2.5">
            <span
              aria-hidden
              className="grid size-8 shrink-0 place-items-center rounded-[var(--radius-control)] border border-[var(--border-1)] bg-[var(--background-soft)]"
            >
              <SlackBrandIcon size={18} />
            </span>
            <div className="min-w-0 flex-1">
              <DialogTitle>
                {t("assistant.settings.channels.slackPermissionsGuide.title")}
              </DialogTitle>
              <DialogDescription className="mt-0.5">
                {t("assistant.settings.channels.slackPermissionsGuide.description")}
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        <div className="flex flex-col gap-3">
          {missingCount > 0 || hasMissingEvents || homeTabDisabled ? (
            <div className="flex items-start gap-2 rounded-[var(--radius-control)] border border-[color-mix(in_srgb,var(--status-warning-strong)_35%,var(--border-1))] bg-[var(--surface-warning-subtle)] px-3 py-2 text-[12px] leading-4 text-[var(--status-warning-strong)]">
              <StatusDot tone="amber" size="xs" className="mt-1 shrink-0" />
              <span className="min-w-0">{issueSummary}</span>
            </div>
          ) : null}

          {state.installUrl ? (
            <div className="flex flex-col gap-3 rounded-[var(--radius-control)] border border-[var(--border-1)] bg-[var(--background-soft)] p-4">
              <p className="m-0 type-small text-[var(--text-secondary)]">
                {t("assistant.settings.channels.slackPermissionsGuide.installPrompt")}
              </p>
              <Button asChild size="dialog" className="w-full">
                <a href={state.installUrl} target="_blank" rel="noopener noreferrer" data-open-external>
                  <OpenLinkLinedIcon aria-hidden size={14} />
                  {t("assistant.channels.slack.installToSlack")}
                </a>
              </Button>
            </div>
          ) : state.tokenRequired ? (
            <form
              id="slack-app-update-form"
              className="flex flex-col gap-3 rounded-[var(--radius-control)] border border-[var(--border-1)] bg-[var(--background-soft)] p-4"
              onKeyDown={preventImeSubmit}
              onSubmit={(event) => {
                event.preventDefault();
                update();
              }}
            >
              <p className="m-0 type-small text-[var(--text-secondary)]">
                {t("assistant.settings.channels.slackPermissionsGuide.tokenRequired")}
              </p>
              <SlackConfigurationTokenSteps
                inputId="slack-update-configuration-token"
                token={state.configurationToken}
                onTokenChange={(value) => service.changeToken(value)}
              />
            </form>
          ) : null}

          {state.error ? (
            <p
              role="alert"
              className="m-0 rounded-lg border border-[color-mix(in_srgb,var(--state-danger)_35%,var(--border-1))] bg-[color-mix(in_srgb,var(--state-danger)_8%,transparent)] px-3 py-2 type-meta text-[var(--state-danger)]"
            >
              {state.error}
            </p>
          ) : null}
        </div>

        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onClose}>
            {t("common.actions.close")}
          </Button>
          {state.installUrl ? (
            <Button type="button" disabled={checking} onClick={checkAgain}>
              <RefreshIcon aria-hidden size={14} />
              {checking
                ? t("assistant.settings.channels.checkingPermissions")
                : t("assistant.settings.channels.slackPermissionsGuide.refreshCheck")}
            </Button>
          ) : (
            <Button
              type={state.tokenRequired ? "submit" : "button"}
              form={state.tokenRequired ? "slack-app-update-form" : undefined}
              disabled={state.busy || (state.tokenRequired && !tokenEntered)}
              onClick={state.tokenRequired ? undefined : update}
            >
              {state.busy
                ? t("assistant.settings.channels.slackPermissionsGuide.applying")
                : t("assistant.settings.channels.updateApp")}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
