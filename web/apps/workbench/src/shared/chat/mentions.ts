import type { ComponentProps, ReactNode } from "react";
import {
  createRichTextMarkdownLink,
  createRichTextMentionHref,
  createRichTextMentionMarkdown,
  parseRichTextMentionHref,
} from "@dokod/ui-rich-text/core";
export interface AgentCustomMentionIdentity {
  entityId: string;
  label: string;
  scope?: Readonly<Record<string, string>>;
}

export interface AgentCustomMentionPresentation {
  name: string;
  summary?: string;
  scopeId?: string;
}

export interface AgentCustomMentionChipContext {
  href: string;
  name: string;
  summary?: string;
  isEditable: boolean;
  inline?: boolean;
  onLinkClick?: (href: string) => void;
  removeAction?: ReactNode;
  removeButtonProps?: ComponentProps<"button">;
}

export interface AgentCustomMentionKindDefinition {
  kind: string;
  present(
    mention: AgentCustomMentionIdentity,
    href: string,
  ): AgentCustomMentionPresentation | null;
  renderChip?(context: AgentCustomMentionChipContext): ReactNode;
  display?: "inline" | "card";
  clickable?: boolean;
}

const kinds = new Map<string, AgentCustomMentionKindDefinition>();
export function registerAgentCustomMentionKind(
  value: AgentCustomMentionKindDefinition,
) {
  kinds.set(value.kind, value);
}
export function mentionDefinition(kind: string) {
  return kinds.get(kind);
}
type ThreadLink = {
  agentThreadId: string;
  agentTargetId?: string | null;
  label: string;
  scopeId: string;
  withAtPrefix?: boolean;
};
export function createAgentThreadMentionHref(input: ThreadLink) {
  return createRichTextMentionHref({
    providerId: "agent-session",
    entityId: input.agentThreadId,
    label: input.label,
    scope: {
      scopeId: input.scopeId,
      ...(input.agentTargetId ? { agentTargetId: input.agentTargetId } : {}),
    },
  });
}
export function createAgentThreadMarkdownLink(input: ThreadLink) {
  return createRichTextMarkdownLink({
    href: createAgentThreadMentionHref(input),
    label: (input.withAtPrefix ? "@" : "") + input.label,
  });
}

export const COMPUTER_MENTION_KIND = "computer";

export function parseComputerMentionHref(href: string): { readonly computerId: string } | null {
  const mention = parseRichTextMentionHref(href);
  if (!mention || mention.providerId !== COMPUTER_MENTION_KIND) return null;
  const computerId = mention.entityId.trim();
  if (!computerId) return null;
  if (mention.scope) {
    for (const [key, value] of Object.entries(mention.scope)) {
      if (key !== "scopeId" || (value && value !== "dokod")) return null;
    }
  }
  return { computerId };
}

export function mentionedComputerIds(markdown: string): Set<string> {
  const ids = new Set<string>();
  for (const [, href] of markdown.matchAll(/\]\((mention:\/\/computer\/[^)\s]+)\)/g)) {
    const mention = parseComputerMentionHref(href!);
    if (mention) ids.add(mention.computerId);
  }
  return ids;
}

/** Macs report their Bonjour host name; the ".local" suffix is noise on screen. Display only. */
export function computerDisplayName(name: string): string {
  return name.replace(/(.)\.local$/i, "$1");
}

export function createComputerMentionMarkdown(input: {
  readonly computerId: string;
  readonly label: string;
}): string {
  return createRichTextMentionMarkdown({
    providerId: COMPUTER_MENTION_KIND,
    entityId: input.computerId,
    label: input.label,
  });
}
