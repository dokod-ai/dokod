import {
  createElement,
  Suspense,
  useContext,
  useState,
  type ComponentProps,
} from "react";
import { parseRichTextMentionHref } from "@dokod/ui-rich-text/core";
import { MentionPill } from "@dokod/ui-system/components/mention-pill";
import { Spinner } from "@dokod/ui-system/components/spinner";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@dokod/ui-system/components/tooltip";
import { MousePointerClickLinedIcon } from "@dokod/ui-system/icons/linear-icons";
import { ImageFileIcon } from "@dokod/ui-system/icons/system-icons";
import {
  registerAgentCustomMentionKind,
  type AgentCustomMentionChipContext,
} from "../../../../shared/chat/mentions";
import { preloadableLazy } from "../../../../shared/preloadableLazy";
import { FallbackErrorBoundary } from "../../../../shared/SurfaceErrorBoundary";
import {
  parseWebsiteCommentMentionPayload,
  WEBSITE_COMMENT_MENTION_KIND,
} from "../../domain/websiteCommentMentions";
import { InputMentionsContext } from "../../presentation/inputMentionsContext";
import { WebsiteCommentImagesContext } from "../../presentation/websiteCommentImagesContext";

const PREVIEW_FRAME_CLASS =
  "relative flex h-[220px] w-[300px] items-center justify-center overflow-hidden rounded-[calc(var(--radius-card)-4px)] bg-[var(--background-soft)]";

const ImagePreview = preloadableLazy(() =>
  import("./websiteCommentImagePreview").then(({ WebsiteCommentImagePreview }) => ({
    default: WebsiteCommentImagePreview,
  })),
).Component;

function WebsiteCommentMentionChip({
  context,
}: {
  context: AgentCustomMentionChipContext;
}) {
  const images = useContext(WebsiteCommentImagesContext);
  const mentions = useContext(InputMentionsContext);
  const [open, setOpen] = useState(false);
  const parsed = parseRichTextMentionHref(context.href, context.name);
  const payload = parseWebsiteCommentMentionPayload(
    parsed?.scope?.payload ?? (parsed ? mentions?.get(`${WEBSITE_COMMENT_MENTION_KIND}/${parsed.entityId}`) : undefined),
  );
  const isRectangle = payload?.selection === "rectangle";
  const imageSource =
    isRectangle && payload.image ? images?.get(payload.image) ?? null : null;

  const icon = isRectangle
    ? createElement(ImageFileIcon, {
        size: 14,
        className: "size-3.5",
        "aria-hidden": true,
      })
    : createElement(MousePointerClickLinedIcon, {
        size: 14,
        className: "size-3.5",
        "aria-hidden": true,
      });

  const pillProps: ComponentProps<typeof MentionPill> = {
    kind: "app",
    icon,
    label: context.name,
    className: "top-0 max-w-full",
    removable: context.isEditable,
    removeButtonProps: context.removeButtonProps,
    tooltipEnabled: !imageSource,
    withTooltipProvider: !imageSource,
  };
  const pill = createElement(MentionPill, pillProps);

  if (!imageSource || context.inline) {
    return pill;
  }

  const previewNode = createElement(
    "span",
    { className: PREVIEW_FRAME_CLASS },
    createElement(FallbackErrorBoundary, {
      fallback: createElement(
        "span",
        { className: "p-3 text-center type-meta text-[var(--text-secondary)]" },
        context.name,
      ),
      children: createElement(
        Suspense,
        { fallback: createElement(Spinner, { size: 16 }) },
        createElement(ImagePreview, { source: imageSource, alt: context.name, active: open }),
      ),
    }),
  );

  return createElement(
    TooltipProvider,
    {
      delayDuration: 120,
      children: createElement(
        Tooltip,
        { open, onOpenChange: setOpen },
        createElement(TooltipTrigger, { asChild: true }, pill),
        createElement(
          TooltipContent,
          {
            variant: "card",
            side: "top",
            sideOffset: 6,
            className:
              "max-w-none overflow-hidden rounded-[var(--radius-card)] border border-[var(--border-1)] bg-[var(--background-fronted)] p-1.5 shadow-lg",
          },
          previewNode,
        ),
      ),
    },
  );
}

/** Static rich-text presentation, registered before the composer and timeline mount. */
export function registerWebsiteCommentMentions(): void {
  registerAgentCustomMentionKind({
    kind: WEBSITE_COMMENT_MENTION_KIND,
    clickable: false,
    present(mention) {
      // History carries only the placeholder; its data comes with the message.
      const label = mention.label.trim().replace(/^@+/, "").trim();
      const payload = mention.scope?.payload;
      return label && label.length <= 160 && (payload === undefined || parseWebsiteCommentMentionPayload(payload)) ? { name: label } : null;
    },
    renderChip(context) {
      return createElement(WebsiteCommentMentionChip, { context });
    },
  });
}
