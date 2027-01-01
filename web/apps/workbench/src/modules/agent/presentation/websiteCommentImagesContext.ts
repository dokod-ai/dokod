import { createContext } from "react";
import type { HistoricalAttachmentService } from "../contract";

export type WebsiteCommentImageSource =
  | { readonly kind: "url"; readonly url: string }
  | {
      readonly kind: "attachment";
      readonly attachmentId: string;
      readonly service: HistoricalAttachmentService;
    };

/**
 * Maps rectangle screenshot filenames (`website-comment-N.png`) in the current
 * message or composer draft to their preview source so hovering a region
 * mention pill reveals the screenshot on demand instead of dumping it inline.
 */
export const WebsiteCommentImagesContext = createContext<
  ReadonlyMap<string, WebsiteCommentImageSource> | null
>(null);
