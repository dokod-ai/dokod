import {
  isValidElement,
  useContext,
  type ComponentProps,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { defaultUrlTransform } from "react-markdown";
import { Link } from "react-router";
import { MentionPill } from "@dokod/ui-system/components/mention-pill";
import { OpenComputerStatusContext } from "../../openComputerStatusContext";
import { QuickTooltip } from "../../QuickTooltip";
import { isDesktopShell } from "../../desktopShell";
import {
  ArrowRightIcon,
  TaskIcon,
} from "@dokod/ui-system/icons/system-icons";
import { parseRichTextMentionHref } from "@dokod/ui-rich-text/core";
import { mentionDefinition } from "../mentions";
import { SkillChipPill } from "../SkillChip";
import { GitHubPullRequestCard } from "../GitHubPullRequestCard";
import { parseGitHubPullRequestUrl } from "../MarkdownPullRequestContext";
import { usePromptThreadPeek } from "../promptThreadPeekContext";
import { parseDokodArtifactMention } from "../../../modules/agent/domain/runDeliverables";
import { deliveredPageFromLink } from "../../../modules/browser/contract";
import { parseWebPreviewMention } from "../../../modules/agent/domain/webPreviewMentions";
import {
  isExplicitWorkspaceFilePath,
  isInlineVisualMediaKind,
  isWorkspaceFileLink,
  parseUnresolvedWorkspaceFileLink,
  parseWorkspaceFileMentionLink,
  resolveMarkdownMediaKind,
} from "../markdownPlugins";
import {
  AgentMarkdownArtifactContext,
  AgentMarkdownStaticPreviewContext,
  AgentMarkdownWorkspaceFileContext,
  ArtifactFileIcon,
  MarkdownContext,
  MarkdownInsideListItemContext,
  MarkdownStandaloneLinkContext,
  isHtmlArtifact,
  type Access,
  type MarkdownWorkspaceFileContext,
} from "./context";
import {
  ArtifactMedia,
  MarkdownImage as MarkdownImageView,
  type MarkdownImageProps,
  type RenderMediaFallbackLink,
} from "./ChatMarkdownMediaViews";
import {
  ArtifactLinkCard,
  DeliveredPageCard,
  InlineHtmlMention,
  WebPreviewLinkCard,
  WorkspaceFileMention,
  resolveInlineHtmlArtifact,
} from "./ChatMarkdownArtifactCards";
import { HoverCopyBar } from "../HoverCopyBar";

interface HastNodeLike {
  readonly type?: string;
  readonly tagName?: string;
  readonly value?: string;
  readonly properties?: Readonly<Record<string, unknown>>;
  readonly children?: readonly HastNodeLike[];
}

function extractHastText(node: HastNodeLike): string {
  if (node.type === "text" && typeof node.value === "string") return node.value;
  if (!Array.isArray(node.children)) return "";
  return node.children.map(extractHastText).join("");
}

function containsInlineVisualMediaLink(
  node: HastNodeLike,
  files: Access | null,
  at: MarkdownWorkspaceFileContext | null,
): boolean {
  if (node.type === "element" && node.tagName === "a") {
    const rawHref = node.properties?.href;
    const href = typeof rawHref === "string" ? rawHref : "";
    if (!href) return false;
    const rawLabel = extractHastText(node);

    const artifact = parseDokodArtifactMention(href);
    if (artifact && files?.scopeId === artifact.scopeId) {
      if (resolveInlineHtmlArtifact(artifact, files, rawLabel)) return false;
      const cached = files.peekContent?.({
        artifactId: artifact.artifactId,
        scopeId: artifact.scopeId,
      });
      const effectiveMime = artifact.mimeType || cached?.mimeType;
      const candidateName = cached?.fileName || rawLabel;
      return isInlineVisualMediaKind(resolveMarkdownMediaKind(candidateName, effectiveMime));
    }

    const parsed = parseUnresolvedWorkspaceFileLink(href, rawLabel || href);
    if (parsed && parsed.entryKind === "file" && files) {
      const hasExplicitTarget = Boolean(parsed.threadId && parsed.runId);
      const effectiveThreadId = hasExplicitTarget ? parsed.threadId : at?.threadId;
      const effectiveRunId = hasExplicitTarget ? parsed.runId : at?.runId;
      const published =
        files.runOutputs && effectiveThreadId && effectiveRunId
          ? files.runOutputs.file(effectiveThreadId, effectiveRunId, parsed.path)
          : null;
      const isInlineHtml =
        parsed.renderInline &&
        (published
          ? isHtmlArtifact(published.name, published.mimeType)
          : isHtmlArtifact(parsed.path));
      if (isInlineHtml) return false;
      if (published) {
        return isInlineVisualMediaKind(
          resolveMarkdownMediaKind(published.name || parsed.path, published.mimeType),
        );
      }
      if (files.runOutputs && effectiveThreadId && effectiveRunId) {
        return isInlineVisualMediaKind(resolveMarkdownMediaKind(parsed.path));
      }
    }
    return false;
  }
  return Array.isArray(node.children)
    ? node.children.some((child) => containsInlineVisualMediaLink(child, files, at))
    : false;
}

function isStandaloneLinkParagraphNode(node: unknown): boolean {
  if (!node || typeof node !== "object") return false;
  const children = (node as HastNodeLike).children;
  if (!Array.isArray(children) || children.length === 0) return false;
  let linkCount = 0;
  for (const child of children) {
    if (!child || typeof child !== "object") return false;
    if (child.type === "text") {
      if (typeof child.value === "string" && child.value.trim() === "") continue;
      return false;
    }
    if (child.type === "element" && child.tagName === "a") {
      linkCount += 1;
      if (linkCount > 1) return false;
      continue;
    }
    return false;
  }
  return linkCount === 1;
}

export function useMarkdownParagraphLinkLayout(node: unknown) {
  const { collapsible } = useContext(MarkdownContext);
  const insideListItem = useContext(MarkdownInsideListItemContext);
  const files = useContext(AgentMarkdownArtifactContext);
  const at = useContext(AgentMarkdownWorkspaceFileContext);
  const staticPreview = useContext(AgentMarkdownStaticPreviewContext);
  const standalone =
    collapsible && !insideListItem && isStandaloneLinkParagraphNode(node);
  const hasInlineVisualMedia = Boolean(
    collapsible &&
      !standalone &&
      !staticPreview &&
      node &&
      containsInlineVisualMediaLink(node as HastNodeLike, files, at),
  );
  return { standalone, hasInlineVisualMedia };
}

function stripLeadingAt(children: ReactNode): ReactNode {
  if (typeof children === "string") {
    return children.replace(/^\s*@+\s*/, "");
  }
  if (Array.isArray(children) && children.length > 0 && typeof children[0] === "string") {
    const match = /^\s*@+\s*/.exec(children[0]);
    if (match) {
      const first = children[0].slice(match[0].length);
      return first ? [first, ...children.slice(1)] : children.slice(1);
    }
  }
  return children;
}

const DOKOD_SCHEME = /^dokod:/i;
const WEB_ADDRESS = /^https?:\/\//i;

function openExternalWebUrl(href: string): void {
  if (!URL.canParse(href)) return;
  const url = new URL(href);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return;
  try {
    window.open(url.href, "_blank", "noopener,noreferrer");
  } catch {
    return;
  }
}

function isValidMemoryLinkPath(raw: string): boolean {
  if (!raw || raw.length > 256 || !raw.endsWith(".md")) return false;
  if (
    !raw.startsWith("user/") &&
    !raw.startsWith("projects/") &&
    !raw.startsWith("services/")
  ) {
    return false;
  }
  if (raw.includes("\\") || raw.includes("//")) return false;
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) return false;
  }
  for (const seg of raw.split("/")) {
    if (!seg || seg === "." || seg === "..") return false;
  }
  return true;
}

const COMPUTER_STATUS_LINK = /^dokod:\/\/workspaces\/([A-Za-z0-9_-]{1,128})\/status$/;

function dokodActionPath(href: string): string | undefined {
  switch (href) {
    case "dokod://computers/new":
      return "/computers?action=create";
    case "dokod://workspaces/new?mode=local":
      return "/workspaces?action=add-local";
    case "dokod://workspaces/new?mode=cloud":
      return "/workspaces?action=add-cloud";
    case "dokod://assistant/memory":
      return "/?assistantSettings=memory";
  }
  if (href.startsWith("dokod://assistant/memory?")) {
    try {
      const parsed = new URL(href);
      if (
        parsed.protocol !== "dokod:" ||
        parsed.hostname !== "assistant" ||
        parsed.pathname !== "/memory" ||
        parsed.hash ||
        parsed.username ||
        parsed.password
      ) {
        return undefined;
      }
      const next = new URLSearchParams({ assistantSettings: "memory" });
      let paramCount = 0;
      for (const [key, value] of parsed.searchParams.entries()) {
        paramCount += 1;
        if (key === "path" && isValidMemoryLinkPath(value) && !next.has("memoryPath")) {
          next.set("memoryPath", value);
        } else if (key === "rev") {
          // Some memory links name a revision. The page shows the current file.
        } else {
          return undefined;
        }
      }
      if (paramCount === 0) return undefined;
      return `/?${next.toString()}`;
    } catch {
      return undefined;
    }
  }
  const match = COMPUTER_STATUS_LINK.exec(href);
  if (match) return `/workspaces?computer=${match[1]}&tab=status`;
}

function extractMarkdownLinkText(children: ReactNode): string {
  if (typeof children === "string") return children;
  if (typeof children === "number") return String(children);
  if (Array.isArray(children)) {
    let out = "";
    for (const child of children) {
      out += extractMarkdownLinkText(child);
    }
    return out;
  }
  if (isValidElement<{ children?: ReactNode }>(children)) {
    return extractMarkdownLinkText(children.props.children);
  }
  return "";
}

function AgentThreadMentionChip({
  href,
  threadId,
  scopeId,
  open,
  children,
}: {
  href: string;
  threadId: string;
  scopeId?: string;
  open?: (href: string) => void;
  children: ReactNode;
}) {
  const threadPeek = usePromptThreadPeek();
  const peekThreadId = scopeId === "dokod" ? threadId : "";
  const content = (
    <>
      <span className="chat-thread-mention-icon" aria-hidden>
        <TaskIcon size={12} />
      </span>
      <span className="chat-thread-mention-label">{children}</span>
    </>
  );

  const hoverProps = peekThreadId
    ? {
        onPointerEnter: (event: ReactPointerEvent<HTMLElement>) => {
          if (event.pointerType !== "mouse" || event.buttons !== 0) return;
          threadPeek?.onRowPointerEnter(peekThreadId, event.currentTarget, {
            placementMode: "conversation",
          });
        },
        onPointerLeave: (event: ReactPointerEvent<HTMLElement>) => {
          if (event.pointerType !== "mouse") return;
          threadPeek?.onRowPointerLeave(peekThreadId, event.relatedTarget);
        },
        onPointerDown: () => {
          threadPeek?.onDismiss(peekThreadId);
        },
        onPointerCancel: () => {
          threadPeek?.onDismiss(peekThreadId);
        },
      }
    : undefined;

  if (!open) {
    return (
      <span
        className="chat-thread-mention"
        data-agent-thread-mention="true"
        data-agent-thread-id={peekThreadId || undefined}
        style={{ cursor: "default" }}
        {...hoverProps}
      >
        {content}
      </span>
    );
  }
  return (
    <a
      href={href || undefined}
      className="chat-thread-mention"
      data-agent-thread-mention="true"
      data-agent-thread-id={peekThreadId || undefined}
      {...hoverProps}
      onClick={(e) => {
        e.preventDefault();
        threadPeek?.onDismiss();
        open(href);
      }}
    >
      {content}
    </a>
  );
}

function pullRequestLinkAddress(text: string): string {
  const lowerText = text.toLowerCase();
  if (lowerText.startsWith("https://")) text = text.slice("https://".length);
  else if (lowerText.startsWith("http://")) text = text.slice("http://".length);
  return text.endsWith("/") ? text.slice(0, -1) : text;
}

export function MarkdownLink({ href = "", children }: ComponentProps<"a">) {
  const { onLinkClick: open, pullRequestBridge, collapsible } = useContext(MarkdownContext),
    files = useContext(AgentMarkdownArtifactContext),
    standalone = useContext(MarkdownStandaloneLinkContext),
    staticPreview = useContext(AgentMarkdownStaticPreviewContext),
    openComputerStatus = useContext(OpenComputerStatusContext);

  if (DOKOD_SCHEME.test(href)) {
    const path = dokodActionPath(href);
    if (!path) return <>{children}</>;
    if (staticPreview) {
      return (
        <span data-dokod-action-link="true" data-static-preview="true">
          <MentionPill
            kind="app"
            icon={<ArrowRightIcon size={14} aria-hidden />}
            label={children || href}
          />
        </span>
      );
    }
    const statusComputerId = COMPUTER_STATUS_LINK.exec(href)?.[1];
    return (
      <Link
        to={path}
        data-dokod-action-link="true"
        onClick={(event) => {
          // Modified clicks ask for the page itself, in a tab or window of its own.
          if (!statusComputerId) return;
          if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
          if (openComputerStatus?.(statusComputerId, event.currentTarget)) event.preventDefault();
        }}
      >
        <MentionPill
          kind="app"
          icon={<ArrowRightIcon size={14} aria-hidden />}
          label={children || href}
        />
      </Link>
    );
  }
  const artifact = parseDokodArtifactMention(href);
  const rawLabel = extractMarkdownLinkText(children);
  const label = rawLabel || href;

  if (artifact && files?.scopeId === artifact.scopeId) {
    const inlineArtifact = resolveInlineHtmlArtifact(artifact, files, rawLabel);
    if (inlineArtifact) {
      return (
        <InlineHtmlMention
          file={inlineArtifact.file}
          files={files}
          title={inlineArtifact.title}
        />
      );
    }
    if (collapsible && !standalone && !staticPreview) {
      const cached = files.peekContent?.({
        artifactId: artifact.artifactId,
        scopeId: artifact.scopeId,
      });
      const effectiveMime = artifact.mimeType || cached?.mimeType;
      const candidateName = cached?.fileName || rawLabel;
      const inlineMediaKind = resolveMarkdownMediaKind(candidateName, effectiveMime);
      if (isInlineVisualMediaKind(inlineMediaKind)) {
        const cleanLabel = rawLabel.trim().replace(/^@+/u, "").trim();
        return (
          <ArtifactMedia
            src={href}
            alt={cleanLabel || cached?.fileName || artifact.artifactId}
            artifactId={artifact.artifactId}
            scopeId={artifact.scopeId}
            mimeType={effectiveMime}
            renderFallbackLink={renderMediaFallbackLink}
          />
        );
      }
    }
    return (
      <ArtifactLinkCard
        artifactId={artifact.artifactId}
        scopeId={artifact.scopeId}
        fileName={label}
        mimeType={artifact.mimeType}
        screenshotId={artifact.screenshotId}
        standalone={standalone}
      >
        {children}
      </ArtifactLinkCard>
    );
  }

  const webPreview = parseWebPreviewMention(href);
  if (webPreview) {
    const cleanTitle = rawLabel.trim().replace(/^@+/, "").trim() || webPreview.host;
    return (
      <WebPreviewLinkCard
        href={href}
        url={webPreview.url}
        host={webPreview.host}
        title={cleanTitle}
        screenshotId={webPreview.screenshotId}
        onOpen={open}
      />
    );
  }

  const origin = globalThis.location?.origin;
  const deliveredPage = collapsible && origin ? deliveredPageFromLink(href, origin) : null;
  if (deliveredPage) {
    return <DeliveredPageCard page={deliveredPage} href={href} label={rawLabel.trim()} onOpen={open} />;
  }

  const workspaceFileMention = parseUnresolvedWorkspaceFileLink(href, label);
  if (workspaceFileMention) {
    return (
      <WorkspaceFileMention
        parsed={workspaceFileMention}
        href={href}
        standalone={standalone}
        renderFallbackLink={renderMediaFallbackLink}
      >
        {rawLabel ? children : undefined}
      </WorkspaceFileMention>
    );
  }

  const mention = parseRichTextMentionHref(href, label);
  const def = mention && mentionDefinition(mention.providerId);
  const display = mention && def?.present(mention, href);
  const chip =
    display &&
    def?.renderChip?.({
      href,
      ...display,
      inline: !collapsible,
      isEditable: false,
      onLinkClick: open,
    });
  if (chip) {
    const className = collapsible && def?.display === "card" ? "chat-mention-card" : undefined;
    if (def?.clickable === false || !open) {
      return (
        <span className={className} data-agent-custom-mention="true" data-clickable="false">
          {chip}
        </span>
      );
    }
    const warmMentionTarget =
      mention?.providerId === "drive-item"
        ? () => files?.preloadPreview?.("attachment")
        : undefined;
    return (
      <a
        href={href || undefined}
        className={className}
        data-agent-custom-mention="true"
        onPointerEnter={warmMentionTarget}
        onPointerDown={
          warmMentionTarget
            ? (e) => {
                if (e.pointerType === "mouse" && e.button !== 0) return;
                warmMentionTarget();
              }
            : undefined
        }
        onFocus={warmMentionTarget}
        onClick={(e) => {
          e.preventDefault();
          open(href);
        }}
      >
        {chip}
      </a>
    );
  }

  if (mention?.providerId === "skill") {
    const prefix = mention.scope?.prefix === "$" ? "$" : "/";
    return (
      <span data-agent-skill-mention="true" data-skill-slug={mention.entityId}>
        <SkillChipPill
          slug={mention.entityId}
          prefix={prefix}
          fallbackLabel={mention.label}
          isEditable={false}
        />
      </span>
    );
  }

  if (mention?.providerId === "agent-session") {
    return (
      <AgentThreadMentionChip
        href={href}
        threadId={mention.entityId}
        scopeId={mention.scope?.scopeId}
        open={open}
      >
        {stripLeadingAt(children)}
      </AgentThreadMentionChip>
    );
  }

  const workspaceFile = parseWorkspaceFileMentionLink(href, label);
  if (workspaceFile) {
    const mentionButton = (
      <button
        type="button"
        className="chat-file-mention"
        data-agent-file-mention="true"
        onClick={() => open?.(workspaceFile.href)}
      >
        <ArtifactFileIcon
          name={workspaceFile.href}
          entryKind={workspaceFile.entryKind}
          size={14}
        />
        <span>{workspaceFile.label}</span>
      </button>
    );
    return staticPreview ? (
      <QuickTooltip label={workspaceFile.path}>{mentionButton}</QuickTooltip>
    ) : (
      <HoverCopyBar value={workspaceFile.path} kind="path" content={workspaceFile.path}>
        {mentionButton}
      </HoverCopyBar>
    );
  }

  const repositoryLink =
    !mention &&
    /^https:\/\/([^/?#]+)\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)\/(pull|issues)\/(\d+)(\/[^?#]*)?(?:\?[^#]*)?(?:#(.*))?$/i.exec(
      href.trim(),
    );
  const pullRequest = mention ? null : parseGitHubPullRequestUrl(href);
  if (pullRequest) {
    const { repository, number, tab, fragment } = pullRequest;
    const deepLink = /^(issuecomment-|discussion_r|diff-)/i.test(fragment);
    const trimmedLabel = rawLabel.trim();
    const customLabel = trimmedLabel &&
      pullRequestLinkAddress(trimmedLabel) !== pullRequestLinkAddress(href.trim())
      ? trimmedLabel
      : undefined;
    return (
      <GitHubPullRequestCard
        href={href}
        repository={repository}
        numberText={String(number)}
        prNumber={number}
        tab={tab}
        deepLink={deepLink}
        staticPreview={staticPreview}
        customLabel={customLabel}
        bridge={pullRequestBridge}
      />
    );
  }

  const openInApp = !repositoryLink && Boolean(open || mention);
  const openLink = (event: ReactMouseEvent<HTMLAnchorElement>) => {
    if (openInApp) {
      event.preventDefault();
      open?.(href);
    }
  };
  const openFromBar = () => {
    if (isDesktopShell()) {
      openExternalWebUrl(href);
      return;
    }
    if (openInApp) {
      open?.(href);
      return;
    }
    window.open(href, "_blank", "noopener,noreferrer");
  };
  const link = (
    <a href={href || undefined} target="_blank" rel="noreferrer" onClick={openLink}>
      {children}
    </a>
  );
  return collapsible && !staticPreview && WEB_ADDRESS.test(href) ? (
    <HoverCopyBar value={href} onOpen={openFromBar}>{link}</HoverCopyBar>
  ) : link;
}

const renderMediaFallbackLink: RenderMediaFallbackLink = (href, label, artifact) =>
  artifact ? (
    <ArtifactLinkCard {...artifact} fileName={label}>
      {label}
    </ArtifactLinkCard>
  ) : (
    <MarkdownLink href={href}>{label}</MarkdownLink>
  );

function renderInlineHtmlImage(
  artifact: NonNullable<ReturnType<typeof parseDokodArtifactMention>>,
  files: Access | null,
  alt: string,
) {
  const inlineArtifact = resolveInlineHtmlArtifact(artifact, files, alt);
  if (!inlineArtifact || !files) return null;
  return (
    <InlineHtmlMention
      file={inlineArtifact.file}
      files={files}
      title={inlineArtifact.title}
    />
  );
}

export function MarkdownImage(props: MarkdownImageProps) {
  return (
    <MarkdownImageView
      {...props}
      galleryImageLinks={galleryImageLinks}
      renderFallbackLink={renderMediaFallbackLink}
      renderInlineHtml={renderInlineHtmlImage}
      WorkspaceFileMention={WorkspaceFileMention}
    />
  );
}

export const transformMarkdownUrl = (url: string, key?: string) =>
  (key === "href" && DOKOD_SCHEME.test(url)) || url.startsWith("mention://") || isWorkspaceFileLink(url) || isExplicitWorkspaceFilePath(url)
    ? url
    : defaultUrlTransform(url);

export const galleryImageLinks = { transformUrl: transformMarkdownUrl, parseArtifact: parseDokodArtifactMention };
