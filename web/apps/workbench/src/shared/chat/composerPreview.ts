import type { ReactNode } from "react";

/** What clicking a button would put into a composer. */
export type ComposerPreviewContent =
  /** Added to the end of the assistant's draft; a mention joins the last line, a prompt starts a new one. */
  | { readonly kind: "mention" | "prompt"; readonly text: string }
  /** Added to the draft of the conversation `origin` is in: a quote joins the last line, a text starts a new one. */
  | { readonly kind: "quote" | "text"; readonly text: string }
  /** Becomes what the draft of the conversation `origin` is in replies to; `bar` draws it as the composer will. */
  | { readonly kind: "reply"; readonly messageId: string; readonly bar: (note?: string) => ReactNode };

/** `origin` is the button, or the message its click takes from when the button floats outside the conversation. */
export type ComposerPreviewHost = (
  content: ComposerPreviewContent,
  origin: HTMLElement,
) => (() => void) | undefined;

const hosts = new Set<ComposerPreviewHost>();

export function registerComposerPreviewHost(host: ComposerPreviewHost): () => void {
  hosts.add(host);
  return () => {
    hosts.delete(host);
  };
}

/**
 * Shows `content` in the composer it would go to, without touching the draft. Returns how to take
 * it back, or undefined when that composer is out of sight or cannot take it now.
 */
export function previewInComposer(content: ComposerPreviewContent, origin: HTMLElement): (() => void) | undefined {
  for (const host of hosts) {
    const hide = host(content, origin);
    if (hide) return hide;
  }
  return undefined;
}
