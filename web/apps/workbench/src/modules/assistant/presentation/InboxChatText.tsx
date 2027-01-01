import { findRichTextMarkdownLinks } from "@dokod/ui-rich-text/core";
import { Fragment, type ReactNode } from "react";
import { renderMentionedText } from "./inboxOrigin";

const bareURL = /https?:\/\/[^\s<>"`“”‘’，。！？；：、（）【】《》「」『』]+/giu;
const closingBrackets = new Map([["}", "{"], ["]", "["], [")", "("]]);

function safeChatHref(value: string): string | undefined {
  if (!/^https?:\/\/[^\s\\<>\u0000-\u001f\u007f]+$/iu.test(value)) return undefined;
  const url = URL.parse(value);
  if (!url?.hostname || (url.protocol !== "http:" && url.protocol !== "https:")) return undefined;
  return value;
}

function trimBareURL(value: string): string {
  let end = value.length;
  const bracketBalances = new Map<string, number>();
  while (end > 0) {
    const last = value.charAt(end - 1);
    if (/[.,!?;:'*]/u.test(last)) {
      end--;
      continue;
    }
    const opening = closingBrackets.get(last);
    if (!opening) break;
    let balance = bracketBalances.get(last);
    if (balance === undefined) {
      balance = 0;
      for (const char of value.slice(0, end)) {
        if (char === opening) balance--;
        if (char === last) balance++;
      }
    }
    if (balance <= 0) break;
    bracketBalances.set(last, balance - 1);
    end--;
  }
  return value.slice(0, end);
}

function ChatLink({ href, children }: { readonly href: string; readonly children: ReactNode }) {
  return <a className="dokod-inbox-chat-link" href={href} target="_blank" rel="noopener noreferrer">{children}</a>;
}

function renderBareLinks(text: string): ReactNode {
  const nodes: ReactNode[] = [];
  let cursor = 0;
  for (const match of text.matchAll(bareURL)) {
    const href = safeChatHref(trimBareURL(match[0]));
    if (!href) continue;
    nodes.push(
      <Fragment key={cursor}>{renderMentionedText(text.slice(cursor, match.index))}</Fragment>,
      <ChatLink key={`link-${match.index}`} href={href}>{href}</ChatLink>,
    );
    cursor = match.index + href.length;
  }
  nodes.push(<Fragment key={cursor}>{renderMentionedText(text.slice(cursor))}</Fragment>);
  return nodes;
}

export function InboxChatText({ text }: { readonly text: string }) {
  const nodes: ReactNode[] = [];
  let cursor = 0;
  for (const link of findRichTextMarkdownLinks(text, { includeImages: true, skipCode: true })) {
    const isImage = text[link.index - 1] === "!";
    const href = isImage ? undefined : safeChatHref(link.href.replace(/^<([^<>]*)>$/u, "$1"));
    const label = renderMentionedText(link.label || link.href);
    nodes.push(
      <Fragment key={cursor}>{renderBareLinks(text.slice(cursor, isImage ? link.index - 1 : link.index))}</Fragment>,
      href
        ? <ChatLink key={`link-${link.index}`} href={href}>{label}</ChatLink>
        : <Fragment key={`label-${link.index}`}>{label}</Fragment>,
    );
    cursor = link.to;
  }
  nodes.push(<Fragment key={cursor}>{renderBareLinks(text.slice(cursor))}</Fragment>);
  return nodes;
}
