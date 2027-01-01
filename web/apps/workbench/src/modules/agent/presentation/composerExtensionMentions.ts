import { createContext, createElement, useContext, useMemo, type ReactNode } from "react";
import { usePaneSnapshot } from "../../../shared/useVisibleSnapshot";
import { useService } from "@dokod/infra/di";
import type {
  PromptConnectorMention,
  PromptExtensionCatalog,
} from "../../../shared/chat/PromptEditor";
import { compareLocaleStrings, useDokodI18n, type DokodTranslateFn } from "../../../i18n";
import { IComputers } from "../../computers/contract";
import { ICustomMCP } from "../../custom-mcp/contract";
import { IAgentWorkbench } from "../contract";

export interface ComposerHostedConnectorsSource {
  readonly connectors: readonly PromptConnectorMention[];
  readonly loading?: boolean;
  readonly onOpen?: () => void;
  readonly onRefresh?: () => void;
}

const EMPTY_HOSTED_CONNECTORS: ComposerHostedConnectorsSource = {
  connectors: [],
};

const ComposerHostedConnectorsContext = createContext<ComposerHostedConnectorsSource>(
  EMPTY_HOSTED_CONNECTORS,
);

export function ComposerHostedConnectorsProvider({
  value,
  children,
}: {
  value: ComposerHostedConnectorsSource;
  children: ReactNode;
}) {
  return createElement(ComposerHostedConnectorsContext.Provider, { value }, children);
}

function connectorNeedsAuth(authKind: string, authState: string | undefined): boolean {
  if (authKind === "none" || authState === "connected") return false;
  return (
    authKind === "composio" ||
    authState === "pending" ||
    authState === "creating" ||
    authState === "expired" ||
    authState === "failed"
  );
}

function connectorStatusLabel(
  authKind: string,
  authState: string | undefined,
  t: DokodTranslateFn,
): string {
  if (authKind === "none" || authState === "connected") return t("agent.mentions.connectorConnected");
  if (connectorNeedsAuth(authKind, authState)) return t("agent.mentions.connectorPendingAuth");
  return "";
}

/**
 * Provides enabled & connected account-level connectors (including hosted built-ins
 * like GitHub and injected Feishu/Lark) and enabled custom MCP servers for the `@`
 * palette's Extensions tab. Skills are triggered via the `/` slash palette.
 * Pure control-plane reads; never wakes or contacts any sandbox.
 */
export function useComposerExtensionMentions(): {
  catalog: PromptExtensionCatalog;
} {
  const { t, locale } = useDokodI18n();
  const workbench = useService(IAgentWorkbench);
  const computers = useService(IComputers);
  const customMCP = useService(ICustomMCP);
  const hosted = useContext(ComposerHostedConnectorsContext);
  const computerState = usePaneSnapshot(computers.store);
  const mcpState = usePaneSnapshot(customMCP.store);

  const connectorMentions = useMemo<PromptConnectorMention[]>(() => {
    const items: PromptConnectorMention[] = [];
    const seenKeys = new Set<string>();

    const github = computerState.githubConnection.connection;
    if (
      github?.enabled &&
      (github.status === "connected" || github.status === "reauth_required")
    ) {
      const githubNeedsAuth = github.status !== "connected";
      seenKeys.add("github-connection");
      items.push({
        kind: "connector",
        id: "github-connection",
        name: "GitHub",
        href: "mention://connector/github-connection",
        sourceKind: "connector",
        brandIcon: "github",
        description: github.login
          ? `@${github.login}`
          : t("agent.mentions.githubDescription"),
        statusLabel: githubNeedsAuth
          ? t("agent.mentions.connectorPendingAuth")
          : t("agent.mentions.connectorConnected"),
        searchKeywords: "github gh cli pr issue repo git 仓库",
        onAuthorize: githubNeedsAuth
          ? () => {
              void computers.authorizeGitHubConnection();
            }
          : undefined,
      });
    }

    for (const extra of hosted.connectors) {
      if (!extra.id || seenKeys.has(extra.id)) continue;
      seenKeys.add(extra.id);
      items.push(extra);
    }

    for (const connector of computerState.accountConnectors.items) {
      if (!connector.enabled || seenKeys.has(connector.key)) continue;
      seenKeys.add(connector.key);
      const authState = computerState.authorizations[connector.key]?.value?.state;
      const needsAuth = connectorNeedsAuth(connector.authorizationKind, authState);
      items.push({
        kind: "connector",
        id: connector.key,
        name: connector.displayName || connector.key,
        href: `mention://connector/${encodeURIComponent(connector.key)}`,
        sourceKind: "connector",
        iconUrl: connector.iconUrl || undefined,
        description: connector.description || undefined,
        statusLabel: connectorStatusLabel(connector.authorizationKind, authState, t) || undefined,
        onAuthorize: needsAuth
          ? () => {
              if (connector.authorizationKind === "composio") {
                void computers.authorize(connector.key);
              } else {
                workbench.navigate("connectors");
              }
            }
          : undefined,
      });
    }
    for (const server of mcpState.servers) {
      if (!server.enabled) continue;
      items.push({
        kind: "connector",
        id: server.id,
        name: server.displayName || server.slug || server.id,
        href: `mention://custom-mcp/server/${encodeURIComponent(server.id)}`,
        sourceKind: "custom-mcp",
        description: server.url || undefined,
        statusLabel: server.status === "connected" ? t("agent.mentions.mcpConnected") : t("agent.mentions.mcp"),
      });
    }
    return items.sort((a, b) => compareLocaleStrings(a.name, b.name, locale));
  }, [
    computers,
    computerState.accountConnectors.items,
    computerState.authorizations,
    computerState.githubConnection.connection,
    hosted.connectors,
    locale,
    mcpState.servers,
    t,
    workbench,
  ]);

  const firstError =
    computerState.accountConnectors.error ||
    computerState.githubConnection.error ||
    mcpState.loadError;

  const catalog: PromptExtensionCatalog = {
    loading:
      computerState.accountConnectors.phase === "loading" ||
      computerState.accountConnectors.refreshing ||
      computerState.githubConnection.phase === "loading" ||
      mcpState.phase === "loading" ||
      Boolean(hosted.loading),
    error: connectorMentions.length === 0 ? firstError : "",
    onOpen: () => {
      const connPhase = computers.store.accountConnectors.phase;
      if (connPhase === "idle" || connPhase === "error") {
        void computers.loadAccountConnectors();
      }
      const githubPhase = computers.store.githubConnection.phase;
      if (githubPhase === "idle" || githubPhase === "error") {
        void computers.loadGitHubConnection();
      }
      const mcpPhase = customMCP.store.phase;
      if (mcpPhase === "idle" || mcpPhase === "error") {
        void customMCP.loadServers();
      }
      hosted.onOpen?.();
    },
    onRefresh: () => {
      void computers.loadAccountConnectors({ force: true });
      void computers.loadGitHubConnection({ force: true });
      void customMCP.loadServers({ force: true });
      hosted.onRefresh?.();
    },
    onManage: () => {
      workbench.navigate("connectors");
    },
  };

  return { catalog };
}
