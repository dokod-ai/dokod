import { createContext, type ReactNode } from "react";
import type {
  RichTextMentionIdentity,
  RichTextMentionRenderActions
} from "../types/mention.ts";

export const RichTextMentionIconContext = createContext<
  ((mention: RichTextMentionIdentity) => ReactNode) | undefined
>(undefined);

/** Optional node body renderer; undefined keeps the default reference pill. */
export const RichTextMentionContentContext = createContext<
  | ((
      mention: RichTextMentionIdentity,
      actions: RichTextMentionRenderActions
    ) => ReactNode)
  | undefined
>(undefined);
