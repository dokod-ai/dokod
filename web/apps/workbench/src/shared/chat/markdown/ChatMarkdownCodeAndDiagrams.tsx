import {
  memo,
  useCallback,
  useContext,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
  type RefObject,
} from "react";
import type { SyntaxHighlighterProps } from "@assistant-ui/react-markdown";
import { Button } from "@dokod/ui-system/components/button";
import { CopyStateIcon } from "@dokod/ui-system/components/copy-feedback";
import { HighlightedCode } from "@dokod/ui-system/components/highlighted-code";
import { RollingText } from "@dokod/ui-system/components/rolling-number";
import {
  CheckIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  CodeXmlIcon,
  CopyIcon,
  MaximizeIcon,
  WorkflowLinedIcon,
} from "@dokod/ui-system/icons/system-icons";
import { prefersReducedMotion } from "@dokod/ui-system/motion";
import { playUiSound } from "@dokod/ui-system/sound";
import { useDokodI18n } from "../../../i18n";
import { onLocalReadCacheCleared } from "../../localReadCache";
import { QuickTooltip } from "../../QuickTooltip";
import { useCopyFeedback } from "../../useCopyFeedback";
import { ChatMessageScopeContext, useChatExpandedState } from "../expansionState";
import { setBoundedMapEntry } from "../imagePreloadCache";
import { isLongImage } from "../longImage";
import {
  AgentMarkdownArtifactContext,
  AgentMarkdownMediaPreviewContext,
  AgentMarkdownStaticPreviewContext,
  MarkdownBlockScopeContext,
  MarkdownContext,
  MarkdownStreamingContext,
} from "./context";

interface MermaidDiagramEntry {
  readonly sanitizedSvg: string;
  readonly width: number;
  readonly height: number;
}

const mermaidDiagramCache = new Map<string, MermaidDiagramEntry>();

const loadMermaidRenderer = () => import("../mermaidRenderer");
type MermaidRendererModule = Awaited<ReturnType<typeof loadMermaidRenderer>>;
let mermaidRendererPromise: Promise<MermaidRendererModule | null> | undefined;
let mermaidRendererLoaded: MermaidRendererModule | undefined;

function getMermaidRenderer(): Promise<MermaidRendererModule | null> {
  if (!mermaidRendererPromise) {
    mermaidRendererPromise = loadMermaidRenderer()
      .then((mod) => {
        mermaidRendererLoaded = mod;
        return mod;
      })
      .catch(() => {
        mermaidRendererPromise = undefined;
        return null;
      });
  }
  return mermaidRendererPromise;
}

async function renderMermaidDiagram(
  renderer: MermaidRendererModule,
  code: string,
  id: string,
): Promise<MermaidDiagramEntry | null> {
  const rendered = await renderer.renderMermaidDiagram(code, id).catch(() => null);
  if (!rendered) return null;
  const { svg: sanitizedSvg, width, height } = rendered;
  return { sanitizedSvg, width, height };
}

function useMermaidDiagram(code: string, streaming: boolean): MermaidDiagramEntry | null {
  const id = useId().replace(/[^a-z0-9]/gi, "");
  const [diagram, setDiagram] = useState<
    ({ code: string } & MermaidDiagramEntry) | undefined
  >(() => {
    const cached = mermaidDiagramCache.get(code);
    return cached ? { code, ...cached } : undefined;
  });

  useEffect(() => {
    const cached = mermaidDiagramCache.get(code);
    if (cached) {
      setDiagram({ code, ...cached });
      return;
    }
    if (streaming || !code.trim()) return;
    let active = true;
    void (async () => {
      const renderer = await getMermaidRenderer();
      if (!renderer || !active) return;
      const rendered = await renderMermaidDiagram(renderer, code, `dokod-mmd-${id}`);
      if (!rendered || !active) return;
      setBoundedMapEntry(mermaidDiagramCache, code, rendered, 100);
      setDiagram({ code, ...rendered });
    })();
    return () => {
      active = false;
    };
  }, [code, id, streaming]);

  return diagram?.code === code ? diagram : null;
}

function MermaidDiagramFigure({
  diagram,
  copied,
  onCopy,
  onShowCode,
}: {
  diagram: MermaidDiagramEntry;
  copied: boolean;
  onCopy: (anchor: HTMLElement) => void;
  onShowCode: () => void;
}) {
  const { t } = useDokodI18n();
  const files = useContext(AgentMarkdownArtifactContext);
  const media = useContext(AgentMarkdownMediaPreviewContext);
  const staticPreview = useContext(AgentMarkdownStaticPreviewContext);
  const canvasRef = useRef<HTMLDivElement>(null);

  const name = t("common.chat.markdown.mermaidDiagramAlt");
  const expandPreview = staticPreview ? null : media;
  const warmOpen = () => files?.preloadPreview?.("lightbox");

  const openLightbox = expandPreview
    ? (opener: HTMLElement | null) => {
        const svg = canvasRef.current?.querySelector<SVGSVGElement>("svg");
        const toStandalone = mermaidRendererLoaded?.toStandaloneMermaidDataUrl;
        if (!svg || !toStandalone) return;
        const standalone = toStandalone(svg);
        if (!standalone) return;
        expandPreview.openImage({
          kind: "url",
          url: standalone.url,
          fileName: name,
          longImage: isLongImage({ width: standalone.width, height: standalone.height }),
          conversationImage: true,
          opener: opener ?? canvasRef.current,
        });
      }
    : undefined;

  return (
    <figure className="chat-code-diagram" data-code-diagram="true">
      <div
        className="chat-code-diagram-actions"
        data-agent-annotation-exclude="true"
      >
        <QuickTooltip label={t("common.chat.markdown.showDiagramCode")} side="top">
          <button
            type="button"
            className="chat-code-diagram-action"
            data-testid="mermaid-toggle-code"
            aria-label={t("common.chat.markdown.showDiagramCode")}
            onClick={() => {
              playUiSound("tick", { volume: 0.55 });
              onShowCode();
            }}
          >
            <CodeXmlIcon size={14} aria-hidden="true" />
          </button>
        </QuickTooltip>
        <QuickTooltip
          label={copied ? t("common.actions.copied") : t("common.chat.markdown.copyCode")}
          side="top"
        >
          <button
            type="button"
            className="chat-code-diagram-action"
            data-sound="none"
            data-testid="markdown-code-copy"
            aria-label={copied ? t("common.actions.copied") : t("common.chat.markdown.copyCode")}
            onClick={(event) => onCopy(event.currentTarget)}
          >
            <CopyStateIcon
              copied={copied}
              idleIcon={<CopyIcon size={14} aria-hidden="true" />}
              copiedIcon={<CheckIcon size={14} aria-hidden="true" />}
            />
          </button>
        </QuickTooltip>
        {openLightbox ? (
          <QuickTooltip label={t("common.chat.markdown.expandDiagram")} side="top">
            <button
              type="button"
              className="chat-code-diagram-action"
              data-testid="mermaid-expand"
              aria-label={t("common.chat.markdown.expandDiagram")}
              onPointerEnter={(event) => {
                if (event.pointerType === "mouse") warmOpen();
              }}
              onPointerDown={warmOpen}
              onFocus={warmOpen}
              onClick={(event) => openLightbox(event.currentTarget)}
            >
              <MaximizeIcon size={14} aria-hidden="true" />
            </button>
          </QuickTooltip>
        ) : null}
      </div>
      <div
        ref={canvasRef}
        className="chat-code-diagram-canvas"
        data-mermaid-interactive={openLightbox ? "true" : undefined}
        role="img"
        aria-label={name}
        onPointerEnter={(event) => {
          if (openLightbox && event.pointerType === "mouse") warmOpen();
        }}
        onPointerDown={() => {
          if (openLightbox) warmOpen();
        }}
        onClick={() => {
          if (!openLightbox) return;
          if (window.getSelection()?.isCollapsed === false) return;
          openLightbox(canvasRef.current);
        }}
        dangerouslySetInnerHTML={{ __html: diagram.sanitizedSvg }}
      />
    </figure>
  );
}

const HORIZONTAL_SCROLL_EDGE_EPSILON = 2;

function useHorizontalScrollShadows(
  scrollElRef: RefObject<HTMLElement | null>,
  frameElRef: RefObject<HTMLElement | null>,
  enabled: boolean,
  contentKey?: number | string,
) {
  const scheduleRef = useRef<(() => void) | null>(null);
  useEffect(() => {
    const scrollEl = scrollElRef.current;
    const frameEl = frameElRef.current;
    if (!scrollEl || !frameEl) return;
    if (!enabled) {
      delete frameEl.dataset.scrollLeft;
      delete frameEl.dataset.scrollRight;
      return;
    }

    let rafId = 0;
    let resizeTimerId: number | null = null;
    const update = () => {
      rafId = 0;
      const maxScrollLeft = scrollEl.scrollWidth - scrollEl.clientWidth;
      const hasOverflow = maxScrollLeft > HORIZONTAL_SCROLL_EDGE_EPSILON;
      const showLeft = hasOverflow && scrollEl.scrollLeft > HORIZONTAL_SCROLL_EDGE_EPSILON;
      const showRight =
        hasOverflow && scrollEl.scrollLeft < maxScrollLeft - HORIZONTAL_SCROLL_EDGE_EPSILON;
      const nextLeft = showLeft ? "true" : "false";
      const nextRight = showRight ? "true" : "false";
      if (frameEl.dataset.scrollLeft !== nextLeft) {
        frameEl.dataset.scrollLeft = nextLeft;
      }
      if (frameEl.dataset.scrollRight !== nextRight) {
        frameEl.dataset.scrollRight = nextRight;
      }
    };
    const schedule = () => {
      if (rafId) return;
      rafId = window.requestAnimationFrame(update);
    };
    const scheduleResize = () => {
      if (resizeTimerId !== null) window.clearTimeout(resizeTimerId);
      resizeTimerId = window.setTimeout(() => {
        resizeTimerId = null;
        schedule();
      }, 120);
    };

    scheduleRef.current = schedule;
    schedule();
    scrollEl.addEventListener("scroll", schedule, { passive: true });
    const observer =
      typeof ResizeObserver === "function" ? new ResizeObserver(scheduleResize) : null;
    observer?.observe(scrollEl);
    if (scrollEl.firstElementChild) {
      observer?.observe(scrollEl.firstElementChild);
    }

    return () => {
      scheduleRef.current = null;
      if (rafId) window.cancelAnimationFrame(rafId);
      if (resizeTimerId !== null) window.clearTimeout(resizeTimerId);
      scrollEl.removeEventListener("scroll", schedule);
      observer?.disconnect();
      delete frameEl.dataset.scrollLeft;
      delete frameEl.dataset.scrollRight;
    };
  }, [enabled, frameElRef, scrollElRef]);
  useEffect(() => { scheduleRef.current?.(); }, [contentKey]);
}

const CODE_BLOCK_PREVIEW_LINE_COUNT = 5;
const CODE_BLOCK_FALLBACK_LINE_HEIGHT_PX = 20;
const codeOverflowCache = new Map<string, boolean>();
onLocalReadCacheCleared(() => {
  codeOverflowCache.clear();
});

export type CodeBlockProps = Pick<SyntaxHighlighterProps, "language" | "code">;

export const CodeBlock = memo(function CodeBlock({ language, code }: CodeBlockProps) {
  const { t } = useDokodI18n();
  const { collapsible } = useContext(MarkdownContext);
  const streaming = useContext(MarkdownStreamingContext);
  const messageScope = useContext(ChatMessageScopeContext);
  const blockScope = useContext(MarkdownBlockScopeContext);
  const preRef = useRef<HTMLPreElement>(null);
  const scrollFrameRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const startOffScreenRef = useRef(false);
  const pendingHeightRef = useRef<number | null>(null);
  const heightAnimRef = useRef<Animation | null>(null);
  const { copied, copy: copyWithFeedback } = useCopyFeedback();
  const [wrapped, setWrapped] = useState(false);
  const [showMermaidCode, setShowMermaidCode] = useState(false);
  const firstLine = useMemo(() => {
    const nl = code.indexOf("\n");
    return (nl >= 0 ? code.slice(0, nl) : code).slice(0, 80);
  }, [code]);
  const codeBlockKey = useMemo(
    () => `${messageScope}:${blockScope}:code:${language ?? ""}:${firstLine}`,
    [blockScope, firstLine, language, messageScope],
  );
  const overflowCacheKey = `${codeBlockKey}:${wrapped ? "w" : "nw"}`;
  const [expanded, setExpanded] = useChatExpandedState(codeBlockKey);
  const [overflowsHeight, setOverflowsHeight] = useState<boolean>(() =>
    Boolean(messageScope && codeOverflowCache.get(overflowCacheKey)),
  );
  const isMermaid = language.toLowerCase() === "mermaid";
  const mermaidDiagram = useMermaidDiagram(isMermaid ? code : "", streaming || !isMermaid);
  const showingMermaidDiagram = isMermaid && !showMermaidCode && !streaming && mermaidDiagram !== null;

  const { lines, lineCount } = useMemo(() => {
    const trimmed = code.replace(/\r?\n$/, "");
    const nextLines = trimmed.length > 0 ? trimmed.split(/\r\n|\r|\n/) : [];
    return { lines: nextLines, lineCount: nextLines.length };
  }, [code]);

  const codeNeedsPreviewWindow =
    !showingMermaidDiagram && collapsible && lineCount > CODE_BLOCK_PREVIEW_LINE_COUNT;
  const isCollapsible =
    !showingMermaidDiagram && collapsible && (codeNeedsPreviewWindow || overflowsHeight);
  const isCollapsed = isCollapsible && !expanded;

  const renderedCode = useMemo(() => {
    if (!isCollapsed || !codeNeedsPreviewWindow) return code;
    return lines.slice(0, CODE_BLOCK_PREVIEW_LINE_COUNT).join("\n");
  }, [code, codeNeedsPreviewWindow, isCollapsed, lines]);

  const lineHeightRef = useRef<number | null>(null);
  const measureCodeOverflow = useEffectEvent(() => {
    const pre = preRef.current;
    if (!pre) return;
    if (lineHeightRef.current === null) {
      lineHeightRef.current =
        Number.parseFloat(window.getComputedStyle(pre).lineHeight) ||
        CODE_BLOCK_FALLBACK_LINE_HEIGHT_PX;
    }
    const collapsedLimit =
      Math.ceil(lineHeightRef.current * CODE_BLOCK_PREVIEW_LINE_COUNT) + 2;
    const nextOverflows = pre.scrollHeight > collapsedLimit;
    if (messageScope) {
      setBoundedMapEntry(codeOverflowCache, overflowCacheKey, nextOverflows, 400);
    }
    // React queues even a same-value update until the next render, so an unchanged result must not set.
    if (overflowsHeight !== nextOverflows) setOverflowsHeight(nextOverflows);
    if (!nextOverflows && expanded) setExpanded(false);
  });

  useEffect(() => {
    if (showingMermaidDiagram || !collapsible) {
      setOverflowsHeight(false);
      return;
    }
    if (codeNeedsPreviewWindow) {
      return;
    }
    const pre = preRef.current;
    if (!pre) return;
    lineHeightRef.current = null;
    if (typeof ResizeObserver === "undefined") return;
    let resizeTimerId: number | null = null;
    let rafId: number | null = null;
    const scheduleResizeMeasure = () => {
      if (resizeTimerId !== null) window.clearTimeout(resizeTimerId);
      resizeTimerId = window.setTimeout(() => {
        resizeTimerId = null;
        if (rafId !== null) window.cancelAnimationFrame(rafId);
        rafId = window.requestAnimationFrame(() => {
          rafId = null;
          measureCodeOverflow();
        });
      }, 120);
    };
    const observer = new ResizeObserver(scheduleResizeMeasure);
    observer.observe(pre);
    if (pre.firstElementChild) observer.observe(pre.firstElementChild);
    return () => {
      if (resizeTimerId !== null) window.clearTimeout(resizeTimerId);
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      observer.disconnect();
    };
  }, [codeNeedsPreviewWindow, collapsible, showingMermaidDiagram]);

  const previousWrapped = useRef(wrapped);
  useLayoutEffect(() => {
    if (previousWrapped.current === wrapped) return;
    previousWrapped.current = wrapped;
    if (collapsible && !showingMermaidDiagram && !codeNeedsPreviewWindow) measureCodeOverflow();
  }, [wrapped, collapsible, showingMermaidDiagram, codeNeedsPreviewWindow]);

  const overflowMeasureKey = streaming && !wrapped ? lineCount : code;
  useEffect(() => {
    if (showingMermaidDiagram || !collapsible || codeNeedsPreviewWindow) return;
    const id = window.requestAnimationFrame(measureCodeOverflow);
    return () => window.cancelAnimationFrame(id);
  }, [overflowMeasureKey, codeNeedsPreviewWindow, collapsible, showingMermaidDiagram, wrapped]);

  // Collapsing takes away the lines the reader was in; the block's start takes their place on screen.
  useLayoutEffect(() => {
    if (!startOffScreenRef.current) return;
    startOffScreenRef.current = false;
    bodyRef.current?.parentElement?.scrollIntoView({ block: "start" });
  }, [expanded]);

  useLayoutEffect(() => {
    const startHeight = pendingHeightRef.current;
    pendingHeightRef.current = null;
    const body = bodyRef.current;
    if (startHeight === null || !body || prefersReducedMotion()) return;
    heightAnimRef.current?.cancel();
    heightAnimRef.current = null;
    const endHeight = body.getBoundingClientRect().height;
    if (Math.abs(endHeight - startHeight) < 4) return;
    const anim = body.animate(
      [
        { height: `${startHeight}px`, overflow: "hidden" },
        { height: `${endHeight}px`, overflow: "hidden" },
      ],
      { duration: 230, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
    );
    heightAnimRef.current = anim;
    anim.onfinish = () => {
      if (heightAnimRef.current === anim) heightAnimRef.current = null;
    };
    anim.oncancel = () => {
      if (heightAnimRef.current === anim) heightAnimRef.current = null;
    };
  }, [expanded]);

  useEffect(() => {
    return () => {
      heightAnimRef.current?.cancel();
      heightAnimRef.current = null;
    };
  }, []);

  const handleToggleExpanded = useCallback(() => {
    if (bodyRef.current && !prefersReducedMotion()) {
      heightAnimRef.current?.cancel();
      heightAnimRef.current = null;
      pendingHeightRef.current = bodyRef.current.getBoundingClientRect().height;
    }
    // The header leaves the top of the block only while it is stuck to the top of the screen.
    const figure = bodyRef.current?.parentElement;
    const header = figure?.querySelector(":scope > figcaption");
    startOffScreenRef.current = Boolean(
      expanded && figure && header && header.getBoundingClientRect().top - figure.getBoundingClientRect().top > 4,
    );
    setExpanded(!expanded);
  }, [expanded, setExpanded]);

  const showLineCount = !showingMermaidDiagram && lineCount > CODE_BLOCK_PREVIEW_LINE_COUNT;

  useHorizontalScrollShadows(
    preRef,
    scrollFrameRef,
    !showingMermaidDiagram && !wrapped && !isCollapsed,
    renderedCode,
  );

  if (showingMermaidDiagram) {
    return (
      <MermaidDiagramFigure
        diagram={mermaidDiagram}
        copied={copied}
        onCopy={(anchor) => {
          void copyWithFeedback(code, { anchor });
        }}
        onShowCode={() => setShowMermaidCode(true)}
      />
    );
  }

  const copyLabel = copied ? t("common.actions.copied") : t("common.chat.markdown.copyCode");

  return (
    <figure
      className="chat-code"
      data-code-collapsible={isCollapsible ? "true" : undefined}
      data-code-collapsed={isCollapsed ? "true" : undefined}
      data-code-expanded={isCollapsible ? (expanded ? "true" : "false") : undefined}
      data-code-wrapped={wrapped ? "true" : undefined}
    >
      <figcaption data-agent-annotation-exclude="true">
        <span className="chat-code-meta">
          <span>{language}</span>
          {showLineCount ? (
            <span className="chat-code-lines">
              <RollingText text={t("common.chat.markdown.codeLines", { count: lineCount })} />
            </span>
          ) : null}
        </span>
        <span className="chat-code-actions">
          {isCollapsible && expanded ? (
            <button
              type="button"
              data-testid="markdown-code-header-collapse"
              data-agent-transcript-scroll-away-intent="true"
              onClick={handleToggleExpanded}
            >
              <ChevronUpIcon size={13} aria-hidden="true" />
              <span>{t("common.chat.markdown.collapseCode")}</span>
            </button>
          ) : null}
          {!streaming && isMermaid && mermaidDiagram ? (
            <QuickTooltip label={t("common.chat.markdown.showDiagramPreview")} side="top">
              <button
                type="button"
                data-testid="mermaid-toggle-diagram"
                aria-label={t("common.chat.markdown.showDiagramPreview")}
                onClick={() => {
                  playUiSound("tick", { volume: 0.55 });
                  setShowMermaidCode(false);
                }}
              >
                <WorkflowLinedIcon size={13} aria-hidden="true" />
                <span>{t("common.chat.markdown.showDiagramPreview")}</span>
              </button>
            </QuickTooltip>
          ) : null}
          <QuickTooltip
            label={t(wrapped ? "common.chat.markdown.unwrapCode" : "common.chat.markdown.wrapCode")}
            side="top"
          >
            <button
              type="button"
              className="chat-code-icon-btn chat-code-wrap-btn"
              data-agent-transcript-scroll-away-intent="true"
              aria-pressed={wrapped}
              aria-label={t(wrapped ? "common.chat.markdown.unwrapCode" : "common.chat.markdown.wrapCode")}
              onClick={() => {
                playUiSound("tick", { volume: 0.55 });
                setWrapped((prev) => !prev);
              }}
            >
              <svg
                width="13"
                height="13"
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M2.5 4h11" />
                <path d="M2.5 8h8.5a2 2 0 1 1 0 4H8.5" />
                <path d="M10.25 10.25 8.5 12l1.75 1.75" />
                <path d="M2.5 12h3" />
              </svg>
            </button>
          </QuickTooltip>
          <QuickTooltip label={copyLabel} side="top">
            <button
              type="button"
              className="chat-code-icon-btn"
              data-sound="none"
              data-testid="markdown-code-copy"
              aria-label={copyLabel}
              onClick={(event) => {
                void copyWithFeedback(code, { anchor: event.currentTarget });
              }}
            >
              <CopyStateIcon
                copied={copied}
                idleIcon={<CopyIcon size={13} aria-hidden="true" />}
                copiedIcon={<CheckIcon size={13} aria-hidden="true" />}
              />
            </button>
          </QuickTooltip>
        </span>
      </figcaption>
      <div ref={bodyRef} className="chat-code-body">
          <div ref={scrollFrameRef} className="chat-code-scroll-frame">
            <pre ref={preRef}>
              <HighlightedCode className={"language-" + language} streaming={streaming}>
                {renderedCode}
              </HighlightedCode>
            </pre>
          </div>
          {isCollapsible && (
            <div
              data-agent-annotation-exclude="true"
              className={
                isCollapsed
                  ? "chat-code-toggle-wrap chat-code-toggle-wrap--collapsed"
                  : "chat-code-toggle-wrap chat-code-toggle-wrap--expanded"
              }
            >
              <button
                type="button"
                data-testid="markdown-code-toggle"
                data-agent-transcript-scroll-away-intent
                aria-expanded={expanded}
                className="chat-code-toggle"
                onClick={handleToggleExpanded}
              >
                {expanded ? (
                  <>
                    <ChevronUpIcon size={14} aria-hidden="true" />
                    <span>{t("common.chat.markdown.collapseCode")}</span>
                  </>
                ) : (
                  <>
                    <ChevronDownIcon size={14} aria-hidden="true" />
                    <span>
                      {lineCount > CODE_BLOCK_PREVIEW_LINE_COUNT ? (
                        <RollingText
                          text={t("common.chat.markdown.expandCodeLines", {
                            count: lineCount,
                          })}
                        />
                      ) : (
                        t("common.chat.markdown.expandCode")
                      )}
                    </span>
                  </>
                )}
              </button>
            </div>
          )}
        </div>
    </figure>
  );
});

const INLINE_CODE_PATH_OR_URL_RE =
  /^(?:\/|\.{1,2}\/|~\/|file:\/\/|https?:\/\/|[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+)/;
const INLINE_CODE_NON_ASCII_RE = /[^\x20-\x7e]/;

function extractInlineCodeText(children: ReactNode): string {
  if (typeof children === "string") return children;
  if (typeof children === "number") return String(children);
  if (Array.isArray(children)) {
    let out = "";
    for (const child of children) {
      if (typeof child === "string") out += child;
      else if (typeof child === "number") out += String(child);
    }
    return out;
  }
  return "";
}

function classifyInlineCodeKind(children: ReactNode): "literal" | "phrase" {
  const raw = extractInlineCodeText(children).trim();
  if (!raw) return "literal";
  if (INLINE_CODE_PATH_OR_URL_RE.test(raw)) return "literal";
  if (INLINE_CODE_NON_ASCII_RE.test(raw)) return "phrase";
  return "literal";
}

export function MarkdownInlineCode({
  node: _node,
  className,
  children,
  ...props
}: ComponentProps<"code"> & { node?: unknown }) {
  const kind = className ? undefined : classifyInlineCodeKind(children);
  return (
    <code {...props} className={className} data-code-kind={kind}>
      {children}
    </code>
  );
}

interface TableNode {
  readonly tagName?: string;
  readonly value?: string;
  readonly properties?: Readonly<Record<string, unknown>>;
  readonly children?: readonly TableNode[];
}

function tableCellText(node: TableNode): string {
  if (node.tagName === "img") return String(node.properties?.alt ?? "");
  return node.value ?? node.children?.map(tableCellText).join("") ?? "";
}

/** Reads the Markdown source nodes, so link icons and other rendered chrome never reach the copy. */
function tableRows(node: TableNode): string[][] {
  if (node.tagName === "tr") {
    return [
      (node.children ?? [])
        .filter(({ tagName }) => tagName === "th" || tagName === "td")
        // A tab or line break inside a cell would shift the pasted columns.
        .map((cell) => tableCellText(cell).replace(/[\t\r\n]+/g, " ")),
    ];
  }
  return node.children?.flatMap(tableRows) ?? [];
}

function MarkdownTableCopyButton({ node }: { node: TableNode }) {
  const { t } = useDokodI18n();
  const { copied, copy } = useCopyFeedback({
    resetMs: 1900,
    failedLabel: t("common.chat.markdown.copyTableFailed"),
  });
  const rows = tableRows(node);
  return (
    <Button
      type="button"
      variant="outline"
      size="xs"
      data-sound="none"
      data-testid="markdown-table-copy"
      data-copied={copied ? "true" : undefined}
      onClick={() => {
        void copy(rows.map((row) => row.join("\t")).join("\n"), { inlineSuccess: true });
      }}
    >
      <CopyStateIcon
        copied={copied}
        idleIcon={<CopyIcon size={12} aria-hidden="true" />}
        copiedIcon={<CheckIcon size={12} aria-hidden="true" />}
      />
      <span className="chat-table-copy-label tabular-nums" aria-live="polite">
        {copied
          ? t("common.chat.markdown.copiedTable", {
              rows: rows.length,
              columns: rows[0]?.length ?? 0,
            })
          : t("common.chat.markdown.copyTable")}
      </span>
    </Button>
  );
}

export function MarkdownTable({
  node,
  ...props
}: ComponentProps<"table"> & { node?: unknown }) {
  const frameRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const streaming = useContext(MarkdownStreamingContext);
  const staticPreview = useContext(AgentMarkdownStaticPreviewContext);
  useHorizontalScrollShadows(scrollRef, frameRef, true);
  const frame = (
    <div ref={frameRef} className="chat-table-frame">
      <div ref={scrollRef} className="chat-table-scroll">
        <table {...props} />
      </div>
    </div>
  );
  if (staticPreview || !node) return frame;
  return (
    <div className="chat-table">
      {streaming ? null : (
        <div className="chat-table-toolbar" data-agent-annotation-exclude="true">
          <MarkdownTableCopyButton node={node as TableNode} />
        </div>
      )}
      {frame}
    </div>
  );
}
