import type { SearchSourceItem } from "@dokod/sdk";
import {
  workspaceCapacityLabel,
  workspacePlatformLabel,
  workspaceStatusLabel,
} from "../../workspaces/contract";

export type AuxSourceKind = "workspace" | "repository" | "connector" | "channel";

export type AuxSourceIconKind =
  | "cloud"
  | "local"
  | "repo"
  | "github"
  | "feishu"
  | "slack"
  | "telegram"
  | "discord"
  | "connector";

export interface AuxSourceDetailEntry {
  readonly labelKey: string;
  readonly value: string;
}

export interface AuxSourceItem {
  readonly id: string;
  readonly kind: AuxSourceKind;
  readonly iconKind: AuxSourceIconKind;
  readonly name: string;
  readonly subtitle: string;
  readonly live: boolean;
  readonly statusLabel: string;
  readonly isSleeping?: boolean;
  readonly computerId?: string;
  readonly connectorKey?: string;
  readonly channelBrand?: string;
  readonly details: readonly AuxSourceDetailEntry[];
  readonly noteKind?:
    | "activeWorkspace"
    | "sleepingWorkspace"
    | "repository"
    | "github"
    | "connector"
    | "channel";
}

export type PaletteSourceIconKind = AuxSourceIconKind;
export type PaletteSourceItem = AuxSourceItem;

export interface PaletteSourceLabels {
  readonly live: string;
  readonly connected: string;
  readonly offline: string;
  readonly unknown: string;
  readonly needsAuth: string;
  readonly reauthRequired: string;
  readonly localComputer: string;
  readonly cloudComputer: string;
  readonly oauthConnector: string;
  readonly imChannel: string;
  readonly feishu: string;
  readonly lark: string;
  readonly slack: string;
  readonly telegram: string;
  readonly discord: string;
}

function channelBrandMeta(
  brand: string,
  channel: string,
  labels: PaletteSourceLabels,
): { readonly name: string; readonly iconKind: AuxSourceIconKind; readonly normalizedBrand: string } {
  const normalized = (brand || channel).trim().toLowerCase();
  if (normalized === "feishu") {
    return { name: labels.feishu, iconKind: "feishu", normalizedBrand: "feishu" };
  }
  if (normalized === "lark") {
    return { name: labels.lark, iconKind: "feishu", normalizedBrand: "lark" };
  }
  if (normalized === "slack") {
    return { name: labels.slack, iconKind: "slack", normalizedBrand: "slack" };
  }
  if (normalized === "telegram") {
    return { name: labels.telegram, iconKind: "telegram", normalizedBrand: "telegram" };
  }
  if (normalized === "discord") {
    return { name: labels.discord, iconKind: "discord", normalizedBrand: "discord" };
  }
  return {
    name: brand || channel,
    iconKind: "connector",
    normalizedBrand: normalized,
  };
}

function connectorIconKind(key: string): AuxSourceIconKind {
  const normalized = key.trim().toLowerCase();
  if (normalized === "github" || normalized === "github-connection") return "github";
  if (normalized === "feishu" || normalized === "lark") return "feishu";
  if (normalized === "slack") return "slack";
  if (normalized === "telegram") return "telegram";
  if (normalized === "discord") return "discord";
  return "connector";
}

/**
 * Projects a single server-returned `SearchSourceItem` from `GET /v1/search/sources`
 * into the localized view model rendered by the Command Palette Sources tab.
 */
export function projectSearchSourceItem(
  item: SearchSourceItem,
  labels: PaletteSourceLabels,
): PaletteSourceItem {
  if (item.kind === "workspace") {
    const ws = item.workspace;
    const wsKind = ws?.kind ?? "cloud";
    const isLocal = wsKind === "local";
    const dir = ws?.defaultDirectory ?? "";
    const platform = workspacePlatformLabel(
      ws?.platform === "macos" || ws?.platform === "linux" ? ws.platform : "",
    );
    const capacity = ws
      ? workspaceCapacityLabel({
          cpuCount: ws.cpuCount,
          memoryMib: ws.memoryMib,
          diskMib: ws.diskMib,
        })
      : "";
    const subtitleParts = isLocal
      ? [dir].filter(Boolean)
      : [platform, capacity || dir].filter(Boolean);

    const details: AuxSourceDetailEntry[] = [];
    if (dir) details.push({ labelKey: "directory", value: dir });
    if (platform) details.push({ labelKey: "platform", value: platform });
    details.push({
      labelKey: "kind",
      value: isLocal ? labels.localComputer : labels.cloudComputer,
    });
    if (capacity) details.push({ labelKey: "capacity", value: capacity });

    return {
      id: item.id,
      kind: "workspace",
      iconKind: isLocal ? "local" : "cloud",
      name: item.name || ws?.workspaceId || item.id,
      subtitle: subtitleParts.join(" "),
      live: item.live,
      statusLabel: item.live ? labels.live : workspaceStatusLabel(item.status),
      isSleeping: !item.live,
      computerId: ws?.workspaceId || undefined,
      details,
      noteKind: item.live ? "activeWorkspace" : "sleepingWorkspace",
    };
  }

  if (item.kind === "repository") {
    const repo = item.repository;
    const branch = repo?.branch ?? "";
    const headShort = repo?.headOid ? repo.headOid.slice(0, 7) : "";
    const workspaceName = repo?.workspaceName ?? "";
    const details: AuxSourceDetailEntry[] = [];
    if (workspaceName) details.push({ labelKey: "workspace", value: workspaceName });
    if (repo?.repoRoot) details.push({ labelKey: "directory", value: repo.repoRoot });
    if (branch) details.push({ labelKey: "branch", value: branch });
    if (headShort) details.push({ labelKey: "head", value: headShort });
    if ((repo?.branchAdditions ?? 0) > 0 || (repo?.branchDeletions ?? 0) > 0) {
      details.push({
        labelKey: "changes",
        value: `+${repo?.branchAdditions ?? 0} -${repo?.branchDeletions ?? 0}`,
      });
    }
    const subtitleParts = [branch || headShort, workspaceName].filter(Boolean);
    const wsStatus = repo?.workspaceStatus || item.status;
    return {
      id: item.id,
      kind: "repository",
      iconKind: "repo",
      name: item.name,
      subtitle: subtitleParts.join(" "),
      live: item.live,
      statusLabel: item.live
        ? labels.live
        : wsStatus === "unknown" || !wsStatus
          ? labels.unknown
          : labels.offline,
      computerId: repo?.workspaceId || undefined,
      details,
      noteKind: "repository",
    };
  }

  if (item.kind === "connector") {
    const conn = item.connector;
    const key = conn?.key ?? "";
    const iconKind = connectorIconKind(key);
    const isGitHub = iconKind === "github";
    const details: AuxSourceDetailEntry[] = [
      { labelKey: "connection", value: labels.oauthConnector },
    ];
    if (conn?.accountLabel) {
      details.push({ labelKey: "account", value: conn.accountLabel });
    }
    if ((conn?.connectedAccounts ?? 0) > 0 && !isGitHub) {
      details.push({ labelKey: "accounts", value: String(conn!.connectedAccounts) });
    }
    if ((conn?.scopeCount ?? 0) > 0) {
      details.push({ labelKey: "scopes", value: String(conn!.scopeCount) });
    }
    const statusLabel = item.live
      ? labels.live
      : item.status === "reauth_required"
        ? labels.reauthRequired
        : item.status === "needs_auth"
          ? labels.needsAuth
          : labels.offline;

    return {
      id: item.id,
      kind: "connector",
      iconKind,
      name: item.name || key,
      subtitle: conn?.accountLabel || conn?.description || labels.oauthConnector,
      live: item.live,
      statusLabel,
      connectorKey: key || undefined,
      details,
      noteKind: isGitHub ? "github" : "connector",
    };
  }

  const ch = item.channel;
  const meta = channelBrandMeta(ch?.brand ?? "", ch?.channel ?? "", labels);
  const displayName = ch?.displayName?.trim() ?? "";
  const details: AuxSourceDetailEntry[] = [
    { labelKey: "channel", value: meta.name },
    { labelKey: "status", value: item.live ? labels.connected : labels.offline },
  ];
  if (displayName && displayName !== meta.name) {
    details.push({ labelKey: "account", value: displayName });
  }
  return {
    id: item.id,
    kind: "channel",
    iconKind: meta.iconKind,
    name: meta.name || item.name,
    subtitle: displayName || labels.imChannel,
    live: item.live,
    statusLabel: item.live ? labels.live : labels.offline,
    channelBrand: meta.normalizedBrand || undefined,
    details,
    noteKind: "channel",
  };
}

/** Projects all server-returned Sources items into localized palette items. */
export function projectSearchSources(
  items: readonly SearchSourceItem[],
  labels: PaletteSourceLabels,
): PaletteSourceItem[] {
  return items.map((item) => projectSearchSourceItem(item, labels));
}
