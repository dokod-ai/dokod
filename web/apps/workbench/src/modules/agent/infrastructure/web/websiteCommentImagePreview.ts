import { createElement, Fragment, useEffect, useState } from "react";
import { useSnapshot } from "valtio";
import { Spinner } from "@dokod/ui-system/components/spinner";
import type { WebsiteCommentImageSource } from "../../presentation/websiteCommentImagesContext";

function HoverPreviewImage({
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
    Fragment,
    null,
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

  return createElement(HoverPreviewImage, {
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

/** The screenshot of a region mention, loaded with its first hover. Fills the frame the mention draws. */
export function WebsiteCommentImagePreview({
  source,
  alt,
  active,
}: {
  source: WebsiteCommentImageSource;
  alt: string;
  active: boolean;
}) {
  return source.kind === "url"
    ? createElement(HoverPreviewImage, { url: source.url, alt })
    : createElement(AttachmentHoverImage, { source, alt, active });
}
