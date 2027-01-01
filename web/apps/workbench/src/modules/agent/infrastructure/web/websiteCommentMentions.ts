import {
  createElement,
  useContext,
  useEffect,
  useState,
  type ComponentProps,
} from "react";
import { useSnapshot } from "valtio";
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
import {
  parseWebsiteCommentMentionPayload,
  WEBSITE_COMMENT_MENTION_KIND,
} from "../../domain/websiteCommentMentions";
import { InputMentionsContext } from "../../presentation/inputMentionsContext";
import {
  WebsiteCommentImagesContext,
  type WebsiteCommentImageSource,
} from "../../presentation/websiteCommentImagesContext";

const PREVIEW_FRAME_CLASS =
  "relative flex h-[220px] w-[300px] items-center justify-center overflow-hidden rounded-[calc(var(--radius-card)-4px)] bg-[var(--background-soft)]";

function HoverPreviewFrame({
  url,
  alt,
  error,
  onImageLoad,
  onImageError,
}: {
  url: string;
  alt: string;
  error?: string;
  onImageLoad?: () => void;
  onImageError?: () => boolean;
}) {
  const [loadedUrl, setLoadedUrl] = useState("");
  const [failedUrl, setFailedUrl] = useState("");
  const loaded = Boolean(url) && loadedUrl === url;
  const failed = Boolean(url) && failedUrl === url;

  return createElement(
    "span",
    { className: PREVIEW_FRAME_CLASS },
    url && !failed
      ? createElement("img", {
          src: url,
          alt,
          referrerPolicy: "no-referrer",
          onLoad: () => {
            setLoadedUrl(url);
            onImageLoad?.();
          },
          onError: () => {
            if (onImageError?.()) return;
            setFailedUrl(url);
          },
          className: `max-h-full max-w-full object-contain transition-opacity duration-150 ${
            loaded ? "opacity-100" : "opacity-0"
          }`,
        })
      : null,
    !loaded
      ? createElement(
          "span",
          {
            className:
              "absolute inset-0 flex items-center justify-center p-3 text-center",
          },
          error || failed
            ? createElement(
                "span",
                { className: "type-meta text-[var(--text-secondary)]" },
                error || alt,
              )
            : createElement(Spinner, { size: 16 }),
        )
      : null,
  );
}

function AttachmentHoverImage({
  source,
  alt,
  active,
}: {
  source: Extract<WebsiteCommentImageSource, { kind: "attachment" }>;
  alt: string;
  active: boolean;
}) {
  const state = useSnapshot(source.service.store);
  const access = state.items[source.attachmentId];
  const localPreview = state.localPreviews[source.attachmentId] ?? "";
  const originalUrl = access?.status === "ready" ? (access.url ?? "") : "";
  const candidatePreviewUrl =
    access?.status === "ready" && !access.previewFailed ? (access.previewUrl ?? "") : "";
  const previewUrl =
    candidatePreviewUrl && candidatePreviewUrl !== originalUrl ? candidatePreviewUrl : "";
  const [retried, setRetried] = useState(false);
  const [localFallbackPreviewUrl, setLocalFallbackPreviewUrl] = useState("");

  useEffect(() => {
    setRetried(false);
    setLocalFallbackPreviewUrl("");
  }, [source.attachmentId]);

  const showingLocal = Boolean(localPreview);
  const previewSuppressedLocally =
    Boolean(previewUrl) && localFallbackPreviewUrl === previewUrl;
  const showingPreview = !showingLocal && Boolean(previewUrl) && !previewSuppressedLocally;
  const url = localPreview || (showingPreview ? previewUrl : originalUrl);

  useEffect(() => {
    if (!active || url) return;
    if (!access || access.status === "error") {
      void source.service.prepare(source.attachmentId);
    }
  }, [access, active, source.attachmentId, source.service, url]);

  return createElement(HoverPreviewFrame, {
    url,
    alt,
    error: access?.status === "error" ? access.error || alt : undefined,
    onImageLoad: () => {
      setRetried(false);
      if (previewSuppressedLocally && url === originalUrl) {
        source.service.markPreviewFailed(source.attachmentId);
        setLocalFallbackPreviewUrl("");
      }
    },
    onImageError: () => {
      if (showingLocal) {
        source.service.releaseLocalPreview(source.attachmentId);
        if (previewUrl || originalUrl) return true;
        if (!retried) {
          setRetried(true);
          void source.service.prepare(source.attachmentId, { forceRefresh: true });
          return true;
        }
        return false;
      }
      if (showingPreview) {
        if (originalUrl) {
          setLocalFallbackPreviewUrl(previewUrl);
          return true;
        }
        if (!retried) {
          setRetried(true);
          void source.service.prepare(source.attachmentId, { forceRefresh: true });
          return true;
        }
        return false;
      }
      if (!retried) {
        setRetried(true);
        setLocalFallbackPreviewUrl("");
        void source.service.prepare(source.attachmentId, { forceRefresh: true });
        return true;
      }
      return false;
    },
  });
}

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

  const previewNode =
    imageSource.kind === "url"
      ? createElement(HoverPreviewFrame, {
          url: imageSource.url,
          alt: context.name,
        })
      : createElement(AttachmentHoverImage, {
          source: imageSource,
          alt: context.name,
          active: open,
        });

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
