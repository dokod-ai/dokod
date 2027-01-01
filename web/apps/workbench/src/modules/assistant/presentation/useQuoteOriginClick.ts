import { useCallback, useContext } from "react";
import { MarkdownPullRequestContext, openQuoteOrigin } from "../../../shared/chat/MarkdownPullRequestContext";
import { parseMessageQuoteMentionHref } from "../../agent/domain/messageQuoteMentions";

/** Chip clicks in a draft composer: a quote from outside the conversation opens where it comes from. */
export function useQuoteOriginClick(): (href: string) => void {
  const bridge = useContext(MarkdownPullRequestContext);
  return useCallback((href) => {
    const payload = parseMessageQuoteMentionHref(href)?.payload;
    if (payload?.origin) {
      openQuoteOrigin(payload.origin.url, bridge, {
        title: payload.origin.title,
        locate: {
          text: payload.text,
          ...(payload.origin.location ? { location: payload.origin.location } : {}),
        },
      });
    }
  }, [bridge]);
}
