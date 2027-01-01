import { useEffect, useRef, useState } from "react";
import { Badge } from "@dokod/ui-system/components/badge";
import { Button } from "@dokod/ui-system/components/button";
import { ConfirmationDialog } from "@dokod/ui-system/components/confirmation-dialog";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@dokod/ui-system/components/dialog";
import { Spinner } from "@dokod/ui-system/components/spinner";
import { StatusBadge } from "@dokod/ui-system/components/status-badge";
import { StatusDot } from "@dokod/ui-system/components/status-dot";
import {
  GitHubBrandIcon,
  WarningLinedIcon,
} from "@dokod/ui-system/icons/system-icons";
import { useDokodI18n, type DokodTranslateFn } from "../../../i18n";
import type { GitHubConnectionsSummary } from "../domain/github";
import { GitHubRepositoryAccess } from "./GitHubRepositoryAccess";
import { useAutomations } from "./shared";

function statusPillLabel(
  t: DokodTranslateFn,
  pill: GitHubConnectionsSummary["statusPill"],
): string {
  switch (pill.kind) {
    case "loading":
      return t("automations.github.statusLoading");
    case "unavailable":
      return t("automations.github.statusUnavailable");
    case "reauth_required":
      return t("automations.github.statusReauthRequired");
    case "not_connected":
      return t("automations.github.statusNotConnected");
    case "attention":
      return t("automations.github.statusAttention");
    case "none_enabled":
      return t("automations.github.connectedCountZero");
    case "connected":
      return t("automations.github.connectedCount", {
        count: pill.activeCount,
      });
  }
}

export function GitHubRepositoryStatusPill({
  summary,
  disabled,
  onOpenManager,
}: {
  summary: GitHubConnectionsSummary;
  disabled?: boolean;
  onOpenManager: () => void;
}) {
  const { t } = useDokodI18n();
  const { statusPill } = summary;
  const label = statusPillLabel(t, statusPill);
  const manageLabel = t("automations.github.manageAction");

  return (
    <button
      type="button"
      disabled={disabled}
      data-tone={statusPill.tone}
      aria-label={`${label} ${manageLabel}`}
      className="automation-github-status-pill"
      onClick={onOpenManager}
    >
      <StatusDot tone={statusPill.tone} size="xs" />
      <span className="automation-github-status-pill-text tabular-nums">
        {label}
      </span>
      <span className="automation-github-status-pill-sep" aria-hidden="true" />
      <span className="automation-github-status-pill-action">
        {manageLabel}
      </span>
    </button>
  );
}

export function GitHubRepositoryInlineBanner({
  summary,
  managerOpen,
  disabled,
  onOpenManager,
}: {
  summary: GitHubConnectionsSummary;
  managerOpen: boolean;
  disabled?: boolean;
  onOpenManager: () => void;
}) {
  const { t } = useDokodI18n();
  const { state, service } = useAutomations();
  const github = state.github;
  const banner = summary.inlineBanner;

  const showUserAccessError =
    !managerOpen &&
    Boolean(github.userAccess.error) &&
    banner?.kind !== "account_error";
  const showTransientError = !managerOpen && Boolean(github.error);
  const showTransientNotice = !managerOpen && Boolean(github.notice);

  if (
    !banner &&
    !showUserAccessError &&
    !showTransientError &&
    !showTransientNotice
  ) {
    return null;
  }

  return (
    <div className="grid min-w-0 gap-2">
      {banner ? (
        <div
          role={banner.tone === "danger" ? "alert" : "status"}
          className={
            banner.tone === "danger"
              ? "automation-github-inline-alert automation-github-inline-alert--danger"
              : "automation-github-inline-alert automation-github-inline-alert--warn"
          }
        >
          <div className="automation-github-inline-alert-lead">
            <WarningLinedIcon
              size={14}
              aria-hidden
              className="mt-0.5 shrink-0"
            />
            <span className="min-w-0 flex-1">
              {banner.kind === "unavailable"
                ? t("automations.service.validation.githubUnavailable")
                : banner.kind === "env_disabled"
                  ? t("automations.github.envDisabled")
                  : banner.kind === "reauth_required"
                    ? t("automations.github.inlineReauthBanner")
                    : banner.kind === "not_connected"
                      ? t("automations.github.inlineConnectBanner")
                      : banner.kind === "account_error"
                        ? github.userAccess.error
                        : t("automations.github.inlineNoActiveReposBanner")}
            </span>
          </div>
          <div className="automation-github-inline-alert-actions">
            {banner.kind === "not_connected" ||
            banner.kind === "reauth_required" ? (
              <Button
                type="button"
                size="xs"
                variant="outline"
                disabled={disabled || github.busy}
                onClick={() => void service.authorizeGitHub()}
              >
                <GitHubBrandIcon aria-hidden size={12} />
                {banner.kind === "reauth_required"
                  ? t("automations.github.reconnectGitHub")
                  : t("automations.github.connectGitHub")}
              </Button>
            ) : null}
            {banner.kind === "reauth_required" && !showUserAccessError ? (
              <Button
                type="button"
                size="xs"
                variant="ghost"
                disabled={disabled || github.userAccess.checking}
                onClick={() => void service.refreshGitHubUser()}
              >
                {t("common.actions.retry")}
              </Button>
            ) : null}
            {banner.kind === "account_error" ? (
              <Button
                type="button"
                size="xs"
                variant="outline"
                disabled={disabled || github.userAccess.checking}
                onClick={() => void service.refreshGitHubUser()}
              >
                {t("common.actions.retry")}
              </Button>
            ) : null}
            {banner.kind === "no_active_repos" ? (
              <Button
                type="button"
                size="xs"
                variant="outline"
                disabled={disabled}
                onClick={onOpenManager}
              >
                {t("automations.github.enableRepositoryAction")}
              </Button>
            ) : banner.kind !== "unavailable" &&
              banner.kind !== "env_disabled" ? (
              <Button
                type="button"
                size="xs"
                variant="ghost"
                disabled={disabled}
                onClick={onOpenManager}
              >
                {t("automations.github.manageRepositories")}
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}
      {showUserAccessError ? (
        <div
          role="alert"
          className="automation-github-inline-alert automation-github-inline-alert--danger"
        >
          <div className="automation-github-inline-alert-lead">
            <WarningLinedIcon
              size={14}
              aria-hidden
              className="mt-0.5 shrink-0"
            />
            <span className="min-w-0 flex-1">{github.userAccess.error}</span>
          </div>
          <div className="automation-github-inline-alert-actions">
            <Button
              type="button"
              size="xs"
              variant="outline"
              disabled={disabled || github.userAccess.checking}
              onClick={() => void service.refreshGitHubUser()}
            >
              {t("common.actions.retry")}
            </Button>
          </div>
        </div>
      ) : null}
      {showTransientError ? (
        <div
          role="alert"
          className="automation-github-inline-alert automation-github-inline-alert--danger"
        >
          <span className="min-w-0 flex-1">{github.error}</span>
          <Button
            type="button"
            size="xs"
            variant="ghost"
            disabled={disabled}
            onClick={onOpenManager}
          >
            {t("automations.github.manageRepositories")}
          </Button>
        </div>
      ) : null}
      {showTransientNotice ? (
        <div
          role="status"
          className="automation-github-inline-alert automation-github-inline-alert--ok"
        >
          <span className="min-w-0 flex-1">{github.notice}</span>
        </div>
      ) : null}
    </div>
  );
}

export function GitHubRepositoryConnectionsDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useDokodI18n();
  const { state, service } = useAutomations();
  const github = state.github;
  const account = github.userAccess;
  const connectedRepositories = github.repositories.filter(
    (repo) => repo.status !== "revoked",
  );
  const activeCount = connectedRepositories.filter(
    (repo) => repo.status === "active",
  ).length;
  const [disconnectTarget, setDisconnectTarget] = useState<{
    id: string;
    name: string;
    requestId: number;
  } | null>(null);
  const disconnectRequestIdRef = useRef(0);

  useEffect(() => {
    if (!open || !github.available || service.store.github.userAccess.checking) {
      return;
    }
    void service.refreshGitHubUser();
  }, [open, github.available, service]);

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent
          closeLabel={t("common.actions.close")}
          className="sm:max-w-[580px]"
        >
          <DialogHeader>
            <DialogTitle>{t("automations.github.manageDialogTitle")}</DialogTitle>
            <DialogDescription>
              {account.connection?.status === "connected"
                ? t("automations.github.authorizedMeta", {
                    login: account.connection.login,
                  })
                : t("automations.github.manageDialogDescription")}
            </DialogDescription>
          </DialogHeader>

          <div className="automation-github-dialog-body">
            {github.error ? (
              <div
                role="alert"
                className="automation-github-inline-alert automation-github-inline-alert--danger"
              >
                <span className="min-w-0 flex-1">{github.error}</span>
              </div>
            ) : null}
            {github.notice ? (
              <div
                role="status"
                className="automation-github-inline-alert automation-github-inline-alert--ok"
              >
                <span className="min-w-0 flex-1">{github.notice}</span>
              </div>
            ) : null}
            {github.loading ? (
              <p role="status" className="automation-github-help">
                {t("automations.github.loadingConnections")}
              </p>
            ) : null}

            <section className="automation-github-repositories">
              {!github.available ? (
                <p role="status" className="automation-github-help">
                  {t("automations.service.validation.githubUnavailable")}
                </p>
              ) : account.connection?.status === "connected" ? (
                <GitHubRepositoryAccess embedded />
              ) : (
                <div className="grid min-w-0 gap-3">
                  {account.error ? (
                    <p role="alert" className="automation-github-help">
                      {account.error}
                    </p>
                  ) : null}
                  {account.checking && !account.connection ? (
                    <p role="status" className="automation-github-help">
                      {t("automations.github.loadingAccount")}
                    </p>
                  ) : account.connection && !account.connection.enabled ? (
                    <p role="status" className="automation-github-help">
                      {t("automations.github.envDisabled")}
                    </p>
                  ) : (
                    <div className="grid min-w-0 gap-3">
                      <p className="automation-github-help">
                        {t("automations.github.authorizePrompt")}
                      </p>
                      <div className="flex flex-wrap items-center gap-2">
                        <Button
                          type="button"
                          size="sm"
                          disabled={github.busy}
                          onClick={() => void service.authorizeGitHub()}
                        >
                          <GitHubBrandIcon aria-hidden size={14} />
                          {account.connection?.status === "reauth_required"
                            ? t("automations.github.reconnectGitHub")
                            : t("automations.github.connectGitHub")}
                        </Button>
                        {account.connection?.status === "reauth_required" ||
                        account.error ? (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={account.checking}
                            onClick={() => void service.refreshGitHubUser()}
                          >
                            {t("common.actions.retry")}
                          </Button>
                        ) : null}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </section>

            {connectedRepositories.length > 0 ? (
              <section className="grid min-w-0 gap-2">
                <div className="flex items-center justify-between gap-2">
                  <strong className="type-small-strong text-[var(--text-primary)]">
                    {t("automations.github.connectedReposSection")}
                  </strong>
                  <Badge variant="default" className="tabular-nums">
                    {activeCount}
                  </Badge>
                </div>
                <ul className="m-0 list-none divide-y divide-[var(--border-1)] rounded-[var(--radius-control)] border border-[var(--border-1)] bg-[var(--card)] px-3">
                  {connectedRepositories.map((repo) => {
                    const isActive = repo.status === "active";
                    const isRepairing = github.repairingRepositoryId === repo.id;
                    return (
                      <li
                        key={repo.id}
                        className="automation-github-connected-row"
                      >
                        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                          <GitHubBrandIcon
                            aria-hidden
                            size={14}
                            className="shrink-0 text-[var(--text-secondary)]"
                          />
                          <span className="type-small min-w-0 truncate text-[var(--text-primary)]">
                            {repo.name}
                          </span>
                          <StatusBadge
                            size="sm"
                            tone={isActive ? "ok" : "warn"}
                            label={
                              isActive
                                ? t("automations.github.eventsEnabledBadge")
                                : t("automations.github.inactiveBadge")
                            }
                          />
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          {isActive ? (
                            <Button
                              type="button"
                              size="xs"
                              variant="ghost"
                              disabled={github.busy}
                              aria-busy={isRepairing || undefined}
                              onClick={() =>
                                void service.repairGitHubRepository(repo.id)
                              }
                            >
                              {isRepairing ? (
                                <Spinner size={12} aria-hidden />
                              ) : null}
                              {t("automations.github.repairWebhook")}
                            </Button>
                          ) : null}
                          <Button
                            type="button"
                            size="xs"
                            variant="ghost"
                            className="text-[var(--text-secondary)] hover:text-[var(--state-danger)]"
                            disabled={github.busy}
                            onClick={() =>
                              setDisconnectTarget({
                                id: repo.id,
                                name: repo.name,
                                requestId: ++disconnectRequestIdRef.current,
                              })
                            }
                          >
                            {t("automations.github.disconnect")}
                          </Button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </section>
            ) : null}
          </div>

          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="outline" size="dialog">
                {t("common.actions.done")}
              </Button>
            </DialogClose>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmationDialog
        layer="nested"
        tone="destructive"
        open={disconnectTarget !== null}
        onOpenChange={(nextOpen) => {
          if (!nextOpen && !github.busy) setDisconnectTarget(null);
        }}
        title={
          disconnectTarget
            ? t("automations.github.disconnectConfirmTitle", {
                name: disconnectTarget.name,
              })
            : ""
        }
        description={t("automations.github.disconnectConfirmDesc")}
        cancelLabel={t("common.actions.cancel")}
        confirmLabel={t("automations.github.disconnect")}
        confirmBusy={github.busy}
        onConfirm={() => {
          if (!disconnectTarget) return;
          const { id, requestId } = disconnectTarget;
          void service.disconnectGitHubRepository(id).then(() => {
            setDisconnectTarget((current) =>
              current && current.id === id && current.requestId === requestId
                ? null
                : current,
            );
          });
        }}
      />
    </>
  );
}
