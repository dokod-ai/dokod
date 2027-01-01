import { memo, useEffect, useRef, useState, type ReactNode } from "react";
import { useSnapshot } from "valtio";
import { useService } from "@dokod/infra/di";
import { Badge } from "@dokod/ui-system/components/badge";
import { Button } from "@dokod/ui-system/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@dokod/ui-system/components/dropdown-menu";
import { StatusDot } from "@dokod/ui-system/components/status-dot";
import {
  Popover,
  PopoverClose,
  PopoverContent,
  PopoverTrigger,
} from "@dokod/ui-system/components/popover";
import {
  AccountListLinedIcon,
  ChevronDownIcon,
  CloseIcon,
  ConnectorLinedIcon,
  MoreHorizontalIcon,
} from "@dokod/ui-system/icons/system-icons";
import { QuickTooltip } from "../../../../shared/QuickTooltip";
import { IComputers } from "../../contract";
import {
  authorizationView,
  connectorAccountDisplayName,
  isNoAuthConnector,
  MAX_ACCOUNTS_PER_CONNECTOR,
  needsAccountAuthorization,
  needsOAuthAuthorization,
  type AccountConnectorRow,
  type AuthorizationView,
  type ConnectorAccount,
} from "../../domain/connector";
import {
  CONNECTOR_ICON_MENU_CLASS,
  CONNECTOR_ACTION_CLASS,
  CONNECTOR_PRIMARY_ACTION_CLASS,
  ConnectedStatusMenu,
} from "../../../../shared/ConnectorActions";
import { connectorDescription, connectorDisplayName } from "./builtInConnectors";
import { ConnectorRowShell } from "./ConnectorRowShell";
import { useDokodI18n } from "../../../../i18n";

function ConnectorAccountsPopover({
  name,
  accounts,
  children,
}: {
  name: string;
  accounts: readonly ConnectorAccount[];
  children: ReactNode;
}) {
  const { t } = useDokodI18n();
  const title = t("computers.connectors.enabledRow.accountListTitle", { name });
  const defaultIndex = accounts.findIndex((account) => account.isDefault);
  const index = Math.max(defaultIndex, 0);
  const identity = connectorAccountDisplayName(accounts[index]!, index);
  const defaultLabel = defaultIndex < 0 ? "" : t("computers.connectors.enabledRow.defaultBadge");
  const countLabel = accounts.length > 1
    ? t("computers.connectors.enabledRow.accountCount", { count: accounts.length })
    : "";
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const detached = useRef(false);

  useEffect(() => {
    if (!open || !trigger.current || typeof IntersectionObserver === "undefined") return;
    detached.current = false;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry && !entry.isIntersecting) {
        detached.current = true;
        setOpen(false);
      }
    });
    observer.observe(trigger.current);
    return () => observer.disconnect();
  }, [open]);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          ref={trigger}
          type="button"
          variant="ghost"
          size="xs"
          aria-label={[title, identity, defaultLabel, countLabel].filter(Boolean).join(", ")}
          className="dokod-account-summary relative mt-0.5 -mb-1 flex h-[var(--control-sm)] max-w-full touch-manipulation justify-start gap-1 bg-[var(--ink-wash-6)] px-2 font-normal after:absolute after:inset-x-0 after:-inset-y-2"
        >
          <span className="flex min-w-0 items-center gap-1">
            <span className="truncate text-[length:var(--text-small)] font-medium text-[var(--text-primary)]">
              {identity}
            </span>
            {defaultLabel && (
              <span className="inline-flex max-w-[max(3em,calc(100%-4em))] shrink-0 text-[var(--text-tertiary)]">
                (<span className="truncate">{defaultLabel}</span>)
              </span>
            )}
          </span>
          {accounts.length > 1 && (
            <span className="dokod-account-count ml-1 inline-flex shrink-0 items-center gap-1 border-l border-[var(--control-border)] pl-2 tabular-nums">
              <AccountListLinedIcon aria-hidden className="size-3.5" />
              {accounts.length}
            </span>
          )}
          <ChevronDownIcon
            aria-hidden
            className="size-3.5 transition-transform group-aria-expanded/button:rotate-180 motion-reduce:transition-none"
          />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        aria-label={title}
        onCloseAutoFocus={(event) => {
          // Focusing a scrolled-out card would undo the user's scroll.
          if (detached.current) event.preventDefault();
        }}
        align="start"
        sideOffset={16}
        collisionPadding={12}
        className="w-88 max-w-[calc(100vw-24px)] gap-0 overscroll-contain px-4 py-2 sm:max-h-[var(--radix-popover-content-available-height)]"
      >
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--border-1)] pb-2">
          <h3 className="m-0 type-small-strong [overflow-wrap:anywhere]">{title}</h3>
          <PopoverClose asChild>
            <Button variant="ghost" size="icon-sm" aria-label={t("common.actions.close")}>
              <CloseIcon aria-hidden />
            </Button>
          </PopoverClose>
        </div>
        {children}
      </PopoverContent>
    </Popover>
  );
}

function ConnectorAccountMenu({
  name,
  disabled,
  children,
}: {
  name: string;
  disabled: boolean;
  children: ReactNode;
}) {
  const { t } = useDokodI18n();
  const [open, setOpen] = useState(false);
  const label = t("computers.connectors.enabledRow.manageAccountAria", { name });
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <QuickTooltip label={label}>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            disabled={disabled}
            aria-label={label}
            className="text-[var(--text-tertiary)] hover:text-[var(--text-primary)]"
          >
            <MoreHorizontalIcon aria-hidden size={15} />
          </Button>
        </DropdownMenuTrigger>
      </QuickTooltip>
      <DropdownMenuContent
        align="end"
        className="min-w-36"
        mobileNavigation={{
          title: name,
          backLabel: t("computers.connectors.enabledRow.backToAccounts"),
          onBack: () => setOpen(false),
        }}
      >
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export const EnabledConnectorRow = memo(function EnabledConnectorRow({
  row,
  category,
  spanClassName = "",
  focused,
  accountView,
  onAuthorize,
  onAddAccount,
  onRefreshAuthorization,
  onReconnectAccount,
  onContinueAccount,
  onSetDefaultAccount,
  onRenameAccount,
  onConnectGitHub,
  onDisconnect,
  onDisable,
}: {
  row: AccountConnectorRow;
  category?: string;
  spanClassName?: string;
  focused: boolean;
  accountView?: "connected" | "discover";
  onAuthorize(): void;
  onAddAccount?(): void;
  onRefreshAuthorization(authorizationId?: string): void;
  onReconnectAccount?(account: ConnectorAccount): void;
  onContinueAccount?(account: ConnectorAccount): void;
  onSetDefaultAccount?(account: ConnectorAccount): void;
  onRenameAccount?(account: ConnectorAccount): void;
  onConnectGitHub(): void;
  onDisconnect(account?: ConnectorAccount): void;
  onDisable(): void;
}) {
  const { t } = useDokodI18n();
  const computers = useService(IComputers);
  const connectorIntents = useSnapshot(computers.store.connectorIntents);
  const authorizations = useSnapshot(computers.store.authorizations);
  const githubConnection = useSnapshot(computers.store.githubConnection);
  const intent = connectorIntents[row.key];
  const authEntry = authorizations[row.key];
  const accounts: readonly ConnectorAccount[] =
    authEntry && authEntry.accounts.length > 0 ? authEntry.accounts : row.accounts;
  const connectedAccounts = accounts.filter((a) => a.state === "connected");
  const auth: AuthorizationView =
    connectedAccounts.length > 0
      ? "connected"
      : authorizationView(authEntry?.value ?? null);
  const isOAuth = needsOAuthAuthorization(row.authorizationKind);
  const isAccountAuth = needsAccountAuthorization(row.authorizationKind);
  const isGitHub = row.authorizationKind === "github_connection";
  const noAuth = isNoAuthConnector(row);
  const githubConnected = githubConnection.connection?.status === "connected";
  const supportsMultiAccount = isAccountAuth;
  const activeCount = accounts.filter(
    (a) => a.state !== "disconnected" && a.state !== "failed",
  ).length;
  const canAddMore = supportsMultiAccount && activeCount < MAX_ACCOUNTS_PER_CONNECTOR;

  const isConnected = isAccountAuth
    ? (authEntry?.phase === "ready" || connectedAccounts.length > 0) && auth === "connected"
    : isGitHub
      ? githubConnected
      : noAuth || row.key === "feishu" || row.key === "lark";

  const connectedView = accountView === "connected";
  const showAccountList =
    !!accountView &&
    supportsMultiAccount &&
    (accounts.length > 1 || (accounts.length === 1 && Boolean(accounts[0]?.label)));
  const displayName = connectorDisplayName(row.key, row.name);
  const error = intent?.error || authEntry?.error || "";
  const description = connectorDescription(row.key, row.description).trim();
  const subtitle = (() => {
    if (showAccountList && (connectedView || accounts.length > 1)) {
      return "";
    }
    if (connectedView && category && (isConnected || auth !== "missing")) {
      return connectedAccounts[0]?.handle || category;
    }
    if (isAccountAuth) {
      if (authEntry?.phase !== "ready" && accounts.length === 0) {
        return t("computers.connectors.enabledRow.loadingAuth");
      }
      if (connectedAccounts.length > 1) {
        return t("computers.connectors.enabledRow.connectedAccounts", {
          count: connectedAccounts.length,
        });
      }
      if (auth === "connected") {
        const single = connectedAccounts[0];
        if (connectedView && single?.handle) return single.handle;
        if (single?.label) {
          return t("computers.connectors.enabledRow.authorizedWithLabel", {
            label: single.label,
          });
        }
        return description || t("computers.connectors.enabledRow.authorized");
      }
      if (auth === "pending") return t("computers.connectors.enabledRow.authIncomplete");
      if (auth === "revoking") return t("computers.connectors.enabledRow.revoking");
      if (auth === "failed") return t("computers.connectors.enabledRow.authFailed");
      return t("computers.connectors.enabledRow.needsAuth");
    }
    if (isGitHub) {
      return githubConnected
        ? description || t("computers.connectors.enabledRow.sharedGithubAuth")
        : t("computers.connectors.enabledRow.needsGithub");
    }
    return description || t("common.status.connected");
  })();

  const busy = !!intent?.busy || !!authEntry?.busy || (isGitHub && !!githubConnection.busy);

  const renderMenuItems = () => (
    <>
      {isAccountAuth ? (
        <>
          {onAddAccount && accounts.length > 0 ? (
            <DropdownMenuItem
              disabled={!!authEntry?.busy || !canAddMore}
              onSelect={onAddAccount}
            >
              {canAddMore
                ? t("computers.connectors.builtIn.addAccount")
                : t("computers.connectors.enabledRow.accountLimitReached", {
                    max: MAX_ACCOUNTS_PER_CONNECTOR,
                  })}
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuItem
            disabled={!!authEntry?.busy}
            onSelect={() => onRefreshAuthorization()}
          >
            {authEntry?.busy === "refresh"
              ? t("computers.connectors.enabledRow.refreshingStatus")
              : t("computers.connectors.enabledRow.refreshStatus")}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
        </>
      ) : null}
      {isAccountAuth && accounts.length <= 1 && (auth === "connected" || auth === "revoking") ? (
        <DropdownMenuItem
          variant="destructive"
          disabled={!!authEntry?.busy}
          onSelect={() => onDisconnect(accounts[0])}
        >
          {auth === "revoking"
            ? t("computers.connectors.enabledRow.retryDisconnectAuth")
            : t("computers.connectors.builtIn.disconnectAuth")}
        </DropdownMenuItem>
      ) : null}
      <DropdownMenuItem variant="destructive" disabled={!!intent?.busy} onSelect={onDisable}>
        {intent?.busy === "disable"
          ? t("computers.connectors.enabledRow.disabling")
          : t("common.actions.disable")}
      </DropdownMenuItem>
    </>
  );

  const partial = connectedView && showAccountList && connectedAccounts.length < accounts.length;
  const statusBadge = isConnected
    ? {
        tone: partial ? "warn" as const : "ok" as const,
        label: partial
          ? `${t("common.status.connected")} ${connectedAccounts.length}/${accounts.length}`
          : !connectedView && connectedAccounts.length > 1
            ? t("computers.connectors.builtIn.connectedCount", { count: connectedAccounts.length })
            : t("common.status.connected"),
      }
    : auth === "pending"
      ? { tone: "warn" as const, label: t("computers.connectors.enabledRow.authIncomplete") }
      : auth === "failed"
        ? { tone: "err" as const, label: t("computers.connectors.enabledRow.authFailed") }
        : connectedView && auth === "revoking"
          ? { tone: "warn" as const, label: t("computers.connectors.enabledRow.accountStateRevoking") }
          : null;

  const actions = isConnected ? (
    <ConnectedStatusMenu
      ariaLabel={t("computers.connectors.builtIn.manageAria", { name: row.name })}
      disabled={busy}
    >
      {renderMenuItems()}
    </ConnectedStatusMenu>
  ) : (
    <>
      {isAccountAuth ? (
        auth === "revoking" ? (
          <button
            type="button"
            disabled={!!authEntry?.busy}
            onClick={() => onDisconnect(accounts[0])}
            className={CONNECTOR_ACTION_CLASS}
          >
            {authEntry?.busy === "disconnect"
              ? t("computers.connectors.builtIn.disconnecting")
              : t("computers.connectors.enabledRow.retryDisconnect")}
          </button>
        ) : (
          <button
            type="button"
            disabled={!!authEntry?.busy}
            onClick={onAuthorize}
            className={focused ? CONNECTOR_PRIMARY_ACTION_CLASS : CONNECTOR_ACTION_CLASS}
          >
            {focused ? <ConnectorLinedIcon aria-hidden size={13} /> : null}
            {auth === "pending"
              ? t("computers.connectors.enabledRow.continueAuth")
              : auth === "failed"
                ? t("computers.connectors.builtIn.reconnect")
                : t("common.actions.connect")}
          </button>
        )
      ) : isGitHub ? (
        <button
          type="button"
          disabled={!!githubConnection.busy}
          onClick={onConnectGitHub}
          className={focused ? CONNECTOR_PRIMARY_ACTION_CLASS : CONNECTOR_ACTION_CLASS}
        >
          {focused ? <ConnectorLinedIcon aria-hidden size={13} /> : null}
          {t("common.actions.connect")}
        </button>
      ) : null}

      <DropdownMenu>
        <QuickTooltip label={t("computers.connectors.builtIn.moreActionsAria", { name: row.name })}>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              aria-label={t("computers.connectors.builtIn.moreActionsAria", { name: row.name })}
              disabled={busy}
              className={CONNECTOR_ICON_MENU_CLASS}
            >
              <MoreHorizontalIcon aria-hidden size={16} />
            </button>
          </DropdownMenuTrigger>
        </QuickTooltip>
        <DropdownMenuContent align="end" className="min-w-36">
          {renderMenuItems()}
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );

  const accountList = showAccountList ? (
    <ul
      aria-label={t(
        connectedView
          ? "computers.connectors.enabledRow.accountListTitle"
          : "computers.connectors.enabledRow.connectedAccountsAria",
        { name: row.name },
      )}
      className={
        connectedView
          ? "m-0 shrink-0 list-none divide-y divide-[var(--border-1)] p-0"
          : "m-0 ml-12 mt-3 flex list-none flex-col divide-y divide-[var(--border-1)] border-t border-[var(--border-1)] p-0"
      }
    >
      {accounts.map((acc, index) => {
        const accName = connectorAccountDisplayName(acc, index);
        const accPending = acc.state === "pending" || acc.state === "creating";
        const accFailed = acc.state === "failed";
        const accStateLabel =
          acc.state === "connected"
            ? t("common.status.connected")
            : accPending
              ? t("computers.connectors.enabledRow.accountStatePending")
              : acc.state === "revoking"
                ? t("computers.connectors.enabledRow.accountStateRevoking")
                : accFailed || !connectedView
                  ? t("computers.connectors.enabledRow.accountStateFailed")
                  : t("common.status.disconnected");
        const tone =
          acc.state === "connected"
            ? "green"
            : accPending
              ? "amber"
              : connectedView && acc.state === "disconnected" ? "neutral" : "red";
        const defaultBadge = acc.isDefault && (
          <Badge
            variant={connectedView ? "secondary" : "muted"}
            className={connectedView ? "px-1.5" : "h-[18px] px-1.5 text-[10.5px] font-normal"}
          >
            {t("computers.connectors.enabledRow.defaultBadge")}
          </Badge>
        );
        return (
          <li
            key={acc.id}
            tabIndex={connectedView ? -1 : undefined}
            className={
              connectedView
                ? "flex min-w-0 flex-wrap items-center justify-between gap-2 py-3 last:pb-1"
                : "flex min-w-0 items-center justify-between gap-2.5 py-2.5 last:pb-0"
            }
          >
            {connectedView ? (
              <div className="flex min-w-0 flex-1 basis-32 flex-col items-start gap-1">
                <div className="flex w-full items-start gap-2">
                  <span className="min-w-0 type-small-strong [overflow-wrap:anywhere]">{accName}</span>
                  {defaultBadge}
                </div>
                <span className="flex items-center gap-1.5 type-meta text-[var(--text-secondary)]">
                  <StatusDot size="xs" className="shrink-0" tone={tone} />
                  {accStateLabel}
                </span>
              </div>
            ) : (
              <div className="flex min-w-0 flex-1 items-center gap-2">
                <StatusDot size="xs" className="shrink-0" tone={tone} />
                <span className="min-w-0 truncate text-[13px] font-medium leading-4 text-[var(--text-primary)]">
                  {accName}
                </span>
                {defaultBadge}
                {acc.state !== "connected" ? (
                  <span className={`shrink-0 type-meta ${accPending ? "text-[var(--status-warning-strong)]" : "text-[var(--state-danger)]"}`}>
                    {accStateLabel}
                  </span>
                ) : null}
              </div>
            )}
            <div className="ml-auto flex shrink-0 items-center gap-1">
              {isOAuth && accPending && onContinueAccount ? (
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  disabled={busy}
                  onClick={() => onContinueAccount(acc)}
                >
                  {t("computers.connectors.enabledRow.continueAuth")}
                </Button>
              ) : isAccountAuth && accFailed && onReconnectAccount ? (
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  disabled={busy}
                  onClick={() => onReconnectAccount(acc)}
                >
                  {t("computers.connectors.builtIn.reauthorize")}
                </Button>
              ) : acc.state === "connected" &&
                !acc.isDefault &&
                accounts.length > 1 &&
                onSetDefaultAccount ? (
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  disabled={busy}
                  onClick={(event) => {
                    // The default account loses this button as soon as the selection changes.
                    if (connectedView) event.currentTarget.closest("li")?.focus({ preventScroll: true });
                    onSetDefaultAccount(acc);
                  }}
                >
                  {t("computers.connectors.enabledRow.setDefault")}
                </Button>
              ) : null}
              <ConnectorAccountMenu name={accName} disabled={busy}>
                {isOAuth && accPending && onContinueAccount ? (
                  <DropdownMenuItem onSelect={() => onContinueAccount(acc)}>
                    {t("computers.connectors.enabledRow.continueAuth")}
                  </DropdownMenuItem>
                ) : null}
                {isAccountAuth ? (
                  <DropdownMenuItem onSelect={() => onRefreshAuthorization(acc.id)}>
                    {t("computers.connectors.enabledRow.refreshStatus")}
                  </DropdownMenuItem>
                ) : null}
                {acc.state === "connected" && !acc.isDefault && onSetDefaultAccount ? (
                  <DropdownMenuItem onSelect={() => onSetDefaultAccount(acc)}>
                    {t("computers.connectors.enabledRow.setDefault")}
                  </DropdownMenuItem>
                ) : null}
                {onRenameAccount ? (
                  <DropdownMenuItem onSelect={() => onRenameAccount(acc)}>
                    {t("computers.connectors.enabledRow.renameLabel")}
                  </DropdownMenuItem>
                ) : null}
                {isAccountAuth && onReconnectAccount ? (
                  <DropdownMenuItem onSelect={() => onReconnectAccount(acc)}>
                    {t("computers.connectors.builtIn.reauthorize")}
                  </DropdownMenuItem>
                ) : null}
                <DropdownMenuSeparator />
                <DropdownMenuItem variant="destructive" onSelect={() => onDisconnect(acc)}>
                  {t("computers.connectors.enabledRow.disconnectAccount")}
                </DropdownMenuItem>
              </ConnectorAccountMenu>
            </div>
          </li>
        );
      })}
    </ul>
  ) : null;

  return (
    <ConnectorRowShell
      name={displayName}
      category={category}
      status={statusBadge}
      iconUrl={row.iconUrl}
      subtitle={subtitle}
      error={error}
      actions={actions}
      card={!!accountView}
      spanClassName={spanClassName}
      connectedView={connectedView}
      accountSummary={
        connectedView && accountList ? (
          <ConnectorAccountsPopover name={displayName} accounts={accounts}>
            {accountList}
          </ConnectorAccountsPopover>
        ) : null
      }
    >
      {!connectedView && accountList}
    </ConnectorRowShell>
  );
});
