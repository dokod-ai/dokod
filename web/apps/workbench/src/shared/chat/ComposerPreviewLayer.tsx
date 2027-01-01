import "./composerPreview.css";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import type { JSONContent } from "@tiptap/core";
import {
  createRichTextMentionHref,
  findRichTextMarkdownLinks,
  isRichTextMentionHref,
} from "@dokod/ui-rich-text/core";
import { MentionPill } from "@dokod/ui-system/components/mention-pill";
import { prefersReducedMotion } from "@dokod/ui-system/motion";
import { useDokodI18n } from "../../i18n";
import { dismissActionPreview } from "../actionPreview";
import { registerComposerPreviewHost, type ComposerPreviewContent, type ComposerPreviewHost } from "./composerPreview";
import { syncChatComposerDockHeight } from "./ChatLayout";
import type { DraftInputHandle } from "./DraftInput";
import { MENTION_REFERENCE_NODE_NAME, parseDraftMarkdownToDocument } from "./draftRichMarkdown";
import { mentionDefinition } from "./mentions";

interface Mention {
  readonly providerId: string;
  readonly entityId: string;
  readonly label: string;
  readonly scope?: Readonly<Record<string, string>>;
}

type ReplyContent = Extract<ComposerPreviewContent, { kind: "reply" }>;

interface Preview {
  /** Null when the composer has it already, and the click only moves the caret. */
  readonly content: ComposerPreviewContent | null;
  readonly mention: Mention | null;
  readonly origin: HTMLElement;
  /** Where the editor draws the part that goes into the draft, and the caret after it. */
  readonly element: HTMLElement;
  readonly newLine: boolean;
}

const TEXT_LIMIT = 200;

function firstMention(node: JSONContent): Mention | null {
  if (node.type === MENTION_REFERENCE_NODE_NAME) {
    const { providerId, entityId, label, scope } = node.attrs ?? {};
    return { providerId, entityId, label: String(label ?? "").replace(/^@+/, "").trim(), scope: scope ?? undefined };
  }
  for (const child of node.content ?? []) {
    const found = firstMention(child);
    if (found) return found;
  }
  return null;
}

/** The text as the draft reads: mentions by their label, everything else as typed. */
function draftText(markdown: string): string {
  let cursor = 0;
  let result = "";
  for (const link of findRichTextMarkdownLinks(markdown, { skipCode: true })) {
    if (!isRichTextMentionHref(link.href)) continue;
    result += markdown.slice(cursor, link.index) + link.label;
    cursor = link.to;
  }
  return result + markdown.slice(cursor);
}

/** What follows the first mention in `markdown`. */
function mentionTail(markdown: string): string {
  const link = Array.from(findRichTextMarkdownLinks(markdown, { skipCode: true })).find(({ href }) => isRichTextMentionHref(href));
  return link ? markdown.slice(link.to).trim() : "";
}

/** False when the composer is hidden, outside the window, or something lies over its start. */
function isInSight(shell: HTMLElement): boolean {
  const rect = shell.getBoundingClientRect();
  if (rect.width === 0) return false;
  const hit = document.elementFromPoint(rect.left + Math.min(40, rect.width / 2), rect.top + rect.height / 2);
  return Boolean(hit && shell.contains(hit));
}

/**
 * Shows in a composer what a button elsewhere would add to it, in the place and the look the click
 * gives it. The draft, its undo history, the focus, and the selection stay as they are. The quote
 * being replied to is drawn here too, so that its preview turns into it without moving anything.
 */
export function ComposerPreviewLayer({
  shell: shellRef,
  draft: draftRef,
  assistant,
  value,
  blocked,
  reply,
  onReplyPreview,
}: {
  shell: RefObject<HTMLElement | null>;
  draft: RefObject<DraftInputHandle | null>;
  /** Whether this is the assistant's composer, where handed over Tasks and Inbox items go. */
  assistant: boolean;
  value: string;
  /** The composer cannot take anything now. */
  blocked: boolean;
  /** The quote the draft replies to. */
  reply: ReactNode;
  onReplyPreview: (shown: boolean) => void;
}) {
  const { t } = useDokodI18n();
  const [preview, setPreview] = useState<Preview | null>(null);
  /** The quote whose preview is over, while its place closes. */
  const [closing, setClosing] = useState<ReplyContent | null>(null);
  const replyRef = useRef<HTMLDivElement>(null);
  const showingRef = useRef(false);

  const show: ComposerPreviewHost = (content, origin) => {
    const shell = shellRef.current;
    if (!shell || blocked) return;
    const toAssistant = content.kind === "mention" || content.kind === "prompt";
    if (toAssistant ? !assistant : !shell.closest(".chat-pane")?.contains(origin)) return;
    if (!isInSight(shell)) return;

    let counterpart: HTMLElement | null = null;
    let mention: Mention | null = null;
    if (content.kind === "reply") {
      const quote = shell.querySelector<HTMLElement>("[data-reply-target]:not([inert] *)");
      if (quote?.dataset.replyTarget === content.messageId) counterpart = quote;
    } else if (content.kind !== "text") {
      mention = firstMention(parseDraftMarkdownToDocument(content.text));
      // By ID: the editor writes a mention's label its own way, so the texts may differ.
      counterpart = mention
        ? (shell
            .querySelector(`.chat-draft [data-mention-entity-id="${CSS.escape(mention.entityId)}"]`)
            ?.querySelector<HTMLElement>('[data-slot="mention-pill"]') ?? null)
        : null;
      // Words after the mention are added even when the draft already has the mention itself.
      if (counterpart && mentionTail(content.text) && !value.includes(content.text.trim())) counterpart = null;
      if (!counterpart && toAssistant && value.includes(content.text.trim())) return;
    }

    showingRef.current = true;
    if (counterpart) counterpart.dataset.linkedHighlight = "true";
    const newLine =
      !counterpart && (content.kind === "prompt" || content.kind === "text") && Boolean(value.trim());
    const element = document.createElement(newLine ? "p" : "span");
    element.className = "chat-composer-preview";
    element.inert = true;
    setClosing(null);
    setPreview({ content: counterpart ? null : content, mention, origin, element, newLine });
    return () => {
      showingRef.current = false;
      if (counterpart) delete counterpart.dataset.linkedHighlight;
      else if (content.kind === "reply" && !prefersReducedMotion()) setClosing(content);
      setPreview(null);
    };
  };
  const latestShow = useRef(show);
  useLayoutEffect(() => {
    latestShow.current = show;
  });
  useEffect(() => registerComposerPreviewHost((content, origin) => latestShow.current(content, origin)), []);

  // The draft changed under the preview, or it can take nothing any more.
  useLayoutEffect(
    () => () => {
      if (showingRef.current) dismissActionPreview();
    },
    [blocked, value],
  );

  useLayoutEffect(() => {
    const shell = shellRef.current;
    const draft = draftRef.current;
    if (!preview || !shell || !draft) return;
    const { content, origin, element, newLine } = preview;
    const dock = shell.closest<HTMLElement>(".chat-dock");
    if (content?.kind === "reply" && !reply) {
      const place = replyRef.current;
      const bar = place?.querySelector<HTMLElement>(".chat-input-reply__preview");
      const toGrow =
        place && bar
          ? bar.offsetHeight - place.offsetHeight - Number.parseFloat(getComputedStyle(place).marginBottom)
          : 0;
      if (origin.getBoundingClientRect().bottom > (dock ?? shell).getBoundingClientRect().top - toGrow) {
        // The composer, or what sits on it, would move over the button that is pointed at.
        dismissActionPreview();
        return;
      }
    }
    // An empty draft shows its placeholder where the preview goes.
    const covers = !value && content !== null && content.kind !== "reply";
    shell.dataset.previewing = "true";
    if (covers) shell.dataset.previewCovered = "true";
    draft.showPreview({ element, newLine });
    const scroller = shell.querySelector<HTMLElement>(".chat-draft");
    const scrollTop = scroller?.scrollTop ?? 0;
    if (scroller) scroller.scrollTop = scroller.scrollHeight;
    return () => {
      delete shell.dataset.previewing;
      delete shell.dataset.previewCovered;
      draft.showPreview(null);
      if (scroller) scroller.scrollTop = scrollTop;
      // The transcript kept its place meanwhile; it follows what the composer is now.
      requestAnimationFrame(() => syncChatComposerDockHeight(dock));
    };
    // `value` cannot change while a preview is shown: the change dismisses it first.
  }, [preview]);

  const open = preview?.content?.kind === "reply" ? preview.content : null;
  useLayoutEffect(() => onReplyPreview(open !== null), [open !== null]);

  const isClosing = closing !== null && !reply;
  useLayoutEffect(() => {
    if (!closing) return;
    let current = true;
    const done = () => {
      if (current) setClosing(null);
    };
    const running = isClosing ? (replyRef.current?.getAnimations() ?? []) : [];
    if (running.length) void Promise.allSettled(running.map((animation) => animation.finished)).then(done);
    else done();
    return () => {
      current = false;
    };
  }, [closing, isClosing]);

  const bar = open ?? (reply ? null : closing);
  return (
    <>
      {reply || bar ? (
        <div
          ref={replyRef}
          className="chat-input-reply"
          data-preview={reply ? undefined : open ? "open" : "closing"}
        >
          <div className="chat-input-reply__clip">
            {reply ? (
              <div className="chat-input-reply__bar" data-covered={open ? "true" : undefined}>
                {reply}
              </div>
            ) : null}
            {bar ? (
              <div className="chat-input-reply__bar chat-input-reply__preview" inert>
                {bar.bar(reply ? t("agent.conversation.replyQuote.willReplace") : undefined)}
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
      {preview
        ? createPortal(
            <>
              <DraftAddition preview={preview} value={value} />
              {/* A queued message goes back above the draft, and its preview is cut to one line. */}
              {preview.content?.kind === "text" ? null : <span className="chat-composer-preview__caret" />}
            </>,
            preview.element,
          )
        : null}
    </>
  );
}

function DraftAddition({ preview: { content, mention }, value }: { preview: Preview; value: string }) {
  if (!content || content.kind === "reply") return null;
  if (mention && content.kind !== "prompt") {
    const tail = mentionTail(content.text);
    return (
      <>
        {value && !/\s$/u.test(value) ? " " : null}
        <PreviewMention mention={mention} />{" "}
        {tail ? <span className="chat-composer-preview__text" data-whole="true">{draftText(tail)}</span> : null}
      </>
    );
  }
  const link = mention
    ? Array.from(findRichTextMarkdownLinks(content.text, { skipCode: true })).find(({ href }) => isRichTextMentionHref(href))
    : undefined;
  if (mention && link) {
    return (
      <>
        <span className="chat-composer-preview__text" data-whole="true">{content.text.slice(0, link.index)}</span>
        <PreviewMention mention={mention} />
        <span className="chat-composer-preview__text" data-whole="true">{draftText(content.text.slice(link.to))}</span>
      </>
    );
  }
  if (content.kind === "prompt") {
    return <span className="chat-composer-preview__text" data-whole="true">{draftText(content.text)}</span>;
  }
  return (
    <span className="chat-composer-preview__text">
      {draftText(content.text).slice(0, TEXT_LIMIT)}
    </span>
  );
}

/** The mention as the draft draws it; the layer's styles make it the grey, dashed one. */
function PreviewMention({ mention }: { mention: Mention }) {
  const definition = mentionDefinition(mention.providerId);
  const href = createRichTextMentionHref(mention);
  const presentation = definition?.present(mention, href);
  return (
    <span className="chat-composer-preview__mention inline-flex max-w-[min(100%,var(--agent-mention-max-width,16rem))] align-baseline">
      {(presentation &&
        definition?.renderChip?.({
          href,
          name: presentation.name,
          summary: presentation.summary,
          isEditable: true,
        })) ?? <MentionPill kind="thread" label={mention.label} removable={false} tooltipEnabled={false} />}
    </span>
  );
}
