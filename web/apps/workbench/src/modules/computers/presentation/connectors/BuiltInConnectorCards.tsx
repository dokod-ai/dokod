import { memo, useEffect, useState } from "react";
import { useSnapshot } from "valtio";
import { useService } from "@dokod/infra/di";
import { ConfirmationDialog } from "@dokod/ui-system/components/confirmation-dialog";
import {
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@dokod/ui-system/components/dropdown-menu";
import { CheckIcon, ConnectorLinedIcon } from "@dokod/ui-system/icons/system-icons";
import { IComputers, type FeishuBrandIntegration, type FeishuIntegrations } from "../../contract";
import type { ConnectorReference } from "../../domain/connectorGuidance";
import {
  feishuDescription,
  feishuDisplayName,
  FEISHU_ICON_URL,
  githubDescription,
  GITHUB_DISPLAY_NAME,
  GITHUB_ICON_URL,
  larkDescription,
  LARK_DISPLAY_NAME,
  LARK_ICON_URL,
  type HostedBuiltInKind,
} from "./builtInConnectors";
import { useDokodI18n } from "../../../../i18n";
import {
  CONNECTOR_ACTION_CLASS,
  CONNECTOR_PRIMARY_ACTION_CLASS,
  ConnectedStatusMenu,
} from "../../../../shared/ConnectorActions";
import { ConnectorRowShell } from "./ConnectorRowShell";

export interface HostedBuiltInCardProps {
  feishuIntegrations?: FeishuIntegrations;
  focused: boolean;
  guidance?: ConnectorReference;
  modalLayer?: "default" | "nested";
  showManageSubtitle?: boolean;
  prepareSetup?(key: string): Promise<boolean>;
  onCompleted?(): void;
}

export function HostedBuiltInConnectorCard({
  kind,
  feishuIntegrations,
  focused,
  guidance,
  modalLayer = "default",
  showManageSubtitle = false,
  prepareSetup,
  onCompleted,
}: HostedBuiltInCardProps & { kind: HostedBuiltInKind }) {
  if (kind === "github") {
    return (
      <GitHubConnectionConnectorCard
        focused={focused}
        guidance={guidance}
        modalLayer={modalLayer}
        showLoginSubtitle={showManageSubtitle}
        prepareSetup={prepareSetup}
        onCompleted={onCompleted}
      />
    );
  }
  if (!feishuIntegrations) return null;
  return (
    <FeishuBrandConnectorRow
      brand={kind}
      integration={kind === "feishu" ? feishuIntegrations.feishu : feishuIntegrations.lark}
      loading={feishuIntegrations.loading}
      error={feishuIntegrations.error}
      focused={focused}
      showManageSubtitle={showManageSubtitle}
      prepareSetup={prepareSetup}
    />
  );
}

export function HostedBuiltInConnectorList({
  entries,
  ...rest
}: HostedBuiltInCardProps & { entries: readonly HostedBuiltInKind[] }) {
  return (
    <>
      {entries.map((kind) => (
        <HostedBuiltInConnectorCard key={kind} kind={kind} {...rest} />
      ))}
    </>
  );
}

export const FeishuBrandConnectorRow = memo(function FeishuBrandConnectorRow({
  brand,
  integration,
  loading = false,
  error = "",
  focused,
  showManageSubtitle = false,
  prepareSetup,
}: {
  brand: "feishu" | "lark";
  integration: FeishuBrandIntegration;
  loading?: boolean;
  error?: string;
  focused: boolean;
  showManageSubtitle?: boolean;
  prepareSetup?(key: string): Promise<boolean>;
}) {
  const { t } = useDokodI18n();
  const isLark = brand === "lark";
  const name = isLark ? LARK_DISPLAY_NAME : feishuDisplayName();
  const iconUrl = isLark ? LARK_ICON_URL : FEISHU_ICON_URL;
  const description = isLark ? larkDescription() : feishuDescription();
  const resourcesConnected = integration.connected && integration.resourceStatus === "connected";

  const subtitle = (() => {
    if (!integration.connected) return description;
    if (resourcesConnected) {
      if (showManageSubtitle) {
        return integration.displayName
          ? t("computers.connectors.builtIn.feishuResourceAuthorizedWithName", {
              name: integration.displayName,
            })
          : t("computers.connectors.builtIn.feishuResourceAuthorized");
      }
      return description;
    }
    if (integration.resourceStatus === "expired") {
      return t("computers.connectors.builtIn.feishuResourceExpired");
    }
    return t("computers.connectors.builtIn.feishuBotBoundNeedsResource");
  })();

  const handleConnect = () => {
    void (async () => {
      if (prepareSetup && !(await prepareSetup(brand))) return;
      await integration.onConnect();
    })();
  };

  const handleManageResources = () => {
    void (async () => {
      if (prepareSetup && !(await prepareSetup(brand))) return;
      await integration.onManageResources();
    })();
  };

  const actions = resourcesConnected ? (
    <ConnectedStatusMenu
      ariaLabel={t("computers.connectors.builtIn.manageConnectionAria", { name })}
      disabled={loading}
    >
      <DropdownMenuItem onSelect={handleManageResources}>
        {t("computers.connectors.builtIn.manageResources")}
      </DropdownMenuItem>
    </ConnectedStatusMenu>
  ) : integration.connected ? (
    <button
      type="button"
      aria-label={t("computers.connectors.builtIn.authorizeResourcesAria", { name })}
      disabled={loading}
      onClick={handleManageResources}
      className={focused ? CONNECTOR_PRIMARY_ACTION_CLASS : CONNECTOR_ACTION_CLASS}
    >
      {focused ? <ConnectorLinedIcon aria-hidden size={13} /> : null}
      {t("computers.connectors.builtIn.authorizeResources")}
    </button>
  ) : (
    <button
      type="button"
      aria-label={t("computers.connectors.panel.connectAria", { name })}
      disabled={loading}
      onClick={handleConnect}
      className={focused ? CONNECTOR_PRIMARY_ACTION_CLASS : CONNECTOR_ACTION_CLASS}
    >
      {focused ? <ConnectorLinedIcon aria-hidden size={13} /> : null}
      {t("common.actions.connect")}
    </button>
  );

  const statusBadge = resourcesConnected
    ? { tone: "ok" as const, label: t("common.status.connected") }
    : integration.connected
      ? { tone: "warn" as const, label: t("computers.connectors.builtIn.needsAuth") }
      : null;

  return (
    <ConnectorRowShell
      name={name}
      category={t("computers.connectors.builtIn.categoryCollaboration")}
      badge={
        isLark
          ? t("computers.connectors.builtIn.badgeGlobal")
          : t("computers.connectors.builtIn.badgeChina")
      }
      status={statusBadge}
      iconUrl={iconUrl}
      subtitle={subtitle}
      error={error}
      actions={actions}
      card={showManageSubtitle}
      connectedView={showManageSubtitle}
      spanClassName={focused ? "" : "md:col-span-6"}
    />
  );
});

export const GitHubConnectionConnectorCard = memo(function GitHubConnectionConnectorCard({
  focused,
  guidance,
  modalLayer = "default",
  showLoginSubtitle = false,
  prepareSetup,
  onCompleted,
}: {
  focused: boolean;
  guidance?: ConnectorReference;
  modalLayer?: "default" | "nested";
  showLoginSubtitle?: boolean;
  prepareSetup?(key: string): Promise<boolean>;
  onCompleted?(): void;
}) {
  const { t } = useDokodI18n();
  const computers = useService(IComputers);
  const githubConnection = useSnapshot(computers.store.githubConnection);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);

  useEffect(() => {
    void computers.loadGitHubConnection();
  }, [computers]);

  const connection = githubConnection.connection;
  if (githubConnection.phase === "ready" && connection && !connection.enabled) {
    return null;
  }

  const connected = connection?.status === "connected";
  const waitingAuth = githubConnection.busy === "authorize";
  const reauthRequired = connection?.status === "reauth_required";

  const subtitle = waitingAuth
    ? t("computers.connectors.builtIn.githubWaitingAuth")
    : reauthRequired
      ? t("computers.connectors.builtIn.githubReauthRequired")
      : connected && (showLoginSubtitle || guidance)
        ? connection?.login
          ? `@${connection.login}`
          : t("computers.connectors.builtIn.githubConnected")
        : githubDescription();

  const startAuthorize = () =>
    void computers.authorizeGitHubConnection({
      beforeSelect: prepareSetup ? () => prepareSetup("github-connection") : undefined,
      onConnected: onCompleted,
    });
  const openManageAccess = () => {
    computers.openGitHubManageAccess();
  };

  const actions = (
    <>
      {connected && guidance?.requestId && !waitingAuth ? (
        <button
          type="button"
          disabled={!!githubConnection.busy}
          onClick={async () => {
            if (!prepareSetup || (await prepareSetup("github-connection"))) {
              onCompleted?.();
            }
          }}
          className={CONNECTOR_PRIMARY_ACTION_CLASS}
        >
          <CheckIcon aria-hidden size={13} />
          {t("computers.connectors.builtIn.continueTask")}
        </button>
      ) : null}

      {connected ? (
        guidance ? (
          <>
            {connection?.manageUrl ? (
              <button
                type="button"
                aria-label={t("computers.connectors.builtIn.manageGithubOrgAria")}
                disabled={!!githubConnection.busy}
                onClick={openManageAccess}
                className={CONNECTOR_ACTION_CLASS}
              >
                {t("computers.connectors.builtIn.manageAccess")}
              </button>
            ) : null}
            <button
              type="button"
              aria-label={t("computers.connectors.builtIn.switchGithubAccountAria")}
              disabled={!!githubConnection.busy}
              onClick={startAuthorize}
              className={CONNECTOR_ACTION_CLASS}
            >
              {t("computers.connectors.builtIn.switchAccount")}
            </button>
          </>
        ) : (
          <ConnectedStatusMenu
            ariaLabel={t("computers.connectors.builtIn.manageGithubConnectionAria")}
            disabled={!!githubConnection.busy}
          >
            {connection?.manageUrl ? (
              <>
                <DropdownMenuItem disabled={!!githubConnection.busy} onSelect={openManageAccess}>
                  {t("computers.connectors.builtIn.manageGithubAuth")}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
              </>
            ) : null}
            <DropdownMenuItem disabled={!!githubConnection.busy} onSelect={startAuthorize}>
              {t("computers.connectors.builtIn.switchAccount")}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              variant="destructive"
              disabled={!!githubConnection.busy}
              onSelect={() => setConfirmDisconnect(true)}
            >
              {githubConnection.busy === "disconnect"
                ? t("computers.connectors.builtIn.disconnecting")
                : t("computers.connectors.builtIn.disconnectAuth")}
            </DropdownMenuItem>
          </ConnectedStatusMenu>
        )
      ) : (
        <button
          type="button"
          aria-label={t("computers.connectors.builtIn.connectGithubAria")}
          disabled={!!githubConnection.busy || githubConnection.phase === "loading"}
          onClick={startAuthorize}
          className={focused ? CONNECTOR_PRIMARY_ACTION_CLASS : CONNECTOR_ACTION_CLASS}
        >
          {focused ? <ConnectorLinedIcon aria-hidden size={13} /> : null}
          {githubConnection.busy === "authorize"
            ? t("computers.connectors.panel.connecting")
            : reauthRequired
              ? t("computers.connectors.builtIn.reauthorize")
              : t("common.actions.connect")}
        </button>
      )}
    </>
  );

  const statusBadge = connected
    ? { tone: "ok" as const, label: t("common.status.connected") }
    : reauthRequired
      ? { tone: "warn" as const, label: t("computers.connectors.builtIn.reauthRequired") }
      : waitingAuth
        ? { tone: "running" as const, label: t("computers.connectors.panel.connecting") }
        : null;

  return (
    <ConnectorRowShell
      name={GITHUB_DISPLAY_NAME}
      category={t("computers.connectors.builtIn.categoryDevTools")}
      status={statusBadge}
      iconUrl={GITHUB_ICON_URL}
      invertIconOnDark
      subtitle={subtitle}
      error={githubConnection.error}
      actions={actions}
      card={showLoginSubtitle}
      connectedView={showLoginSubtitle}
      spanClassName={focused || guidance ? "" : "md:col-span-6"}
    >
      <ConfirmationDialog
        layer={modalLayer}
        tone="destructive"
        open={confirmDisconnect}
        onOpenChange={setConfirmDisconnect}
        title={t("computers.connectors.builtIn.disconnectGithubTitle")}
        description={t("computers.connectors.builtIn.disconnectGithubDesc")}
        cancelLabel={t("common.actions.cancel")}
        confirmLabel={t("computers.connectors.builtIn.disconnectAuth")}
        onConfirm={() => {
          setConfirmDisconnect(false);
          void computers.disconnectGitHubConnection();
        }}
      />
    </ConnectorRowShell>
  );
});
