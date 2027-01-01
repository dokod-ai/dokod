import { useShortcuts } from "../../../shared/useShortcuts";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type RefObject,
} from "react";
import {
  parseUiSoundAttribute,
  playUiSound,
  type UiSoundAttributeValue,
} from "@dokod/ui-system/sound";
import { RollingNumber } from "@dokod/ui-system/components/rolling-number";
import type {
  ImageFilePreviewHandle,
  ImageFilePreviewMetrics,
} from "@dokod/file-viewer/image";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@dokod/ui-system/components/dialog";
import { isImeKeyboardEvent } from "@dokod/ui-system/utils";
import {
  OverflowTooltip,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@dokod/ui-system/components/tooltip";
import { toast } from "@dokod/ui-system/components/sonner";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  CheckIcon,
  CloseIcon,
  CopyIcon,
  FileTextIcon,
  ImageFileIcon,
  LinkIcon,
  PencilLinedIcon,
  RotateCcwIcon,
  ZoomInIcon,
  ZoomOutIcon,
} from "@dokod/ui-system/icons";
import { useDokodI18n } from "../../../i18n";
import { copyImageUrlToClipboard } from "../../../shared/copyImage";

export { isPreviewImageResource } from "../domain/models";

const FULLSCREEN_ESCAPE_GRACE_MS = 150;

function getFullscreenElement(): Element | null {
  if (typeof document === "undefined") return null;
  const doc = document as Document & { webkitFullscreenElement?: Element | null };
  return doc.fullscreenElement ?? doc.webkitFullscreenElement ?? null;
}

function exitDocumentFullscreen(): void {
  if (typeof document === "undefined") return;
  const doc = document as Document & {
    webkitFullscreenElement?: Element | null;
    webkitExitFullscreen?: () => Promise<void> | void;
  };
  if (doc.fullscreenElement && typeof doc.exitFullscreen === "function") {
    void Promise.resolve(doc.exitFullscreen()).catch(() => {});
  } else if (
    doc.webkitFullscreenElement &&
    typeof doc.webkitExitFullscreen === "function"
  ) {
    void Promise.resolve(doc.webkitExitFullscreen()).catch(() => {});
  }
}

export function LightboxActionButton({
  label,
  icon,
  onClick,
  disabled = false,
  tone = "default",
  sound,
}: {
  label: string;
  icon: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  tone?: "default" | "success";
  sound?: UiSoundAttributeValue;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          className={`drive-lightbox-circle${tone === "success" ? " is-success" : ""}`}
          aria-label={label}
          data-sound={sound}
          disabled={disabled}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation();
            if (!disabled) {
              const cue = parseUiSoundAttribute(sound);
              if (cue) {
                playUiSound(cue, { event });
              }
            }
            onClick?.();
          }}
        >
          {icon}
        </button>
      </TooltipTrigger>
      <TooltipContent side="bottom">{label}</TooltipContent>
    </Tooltip>
  );
}

export function DriveLightboxFrame({
  open,
  title,
  description,
  isDirectImage,
  isLinkItem = false,
  showImageName = false,
  longImage = false,
  copyImageUrl,
  annotating = false,
  canAnnotate = false,
  onToggleAnnotate,
  imageRef,
  imageMetrics,
  galleryIndex = -1,
  galleryTotal = 0,
  onPrevious,
  onNext,
  onClose,
  actions,
  warnings,
  children,
}: {
  open: boolean;
  title: string;
  description: string;
  isDirectImage: boolean;
  isLinkItem?: boolean;
  /** Shows the file name pill on an image too. */
  showImageName?: boolean;
  /** A long image resets to filling its short side, not to the whole image. */
  longImage?: boolean;
  copyImageUrl?: string;
  annotating?: boolean;
  canAnnotate?: boolean;
  onToggleAnnotate?: () => void;
  imageRef?: RefObject<ImageFilePreviewHandle | null>;
  imageMetrics?: ImageFilePreviewMetrics | null;
  galleryIndex?: number;
  galleryTotal?: number;
  onPrevious?: () => void;
  onNext?: () => void;
  onClose: () => void;
  actions?: ReactNode;
  warnings?: readonly string[];
  children: ReactNode;
}) {
  const shortcuts = useShortcuts();
  const { t } = useDokodI18n();
  const resetLabel = t(longImage ? "drive.preview.resetView" : "drive.preview.fitToWindow");
  const contentRef = useRef<HTMLDivElement | null>(null);
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<number | null>(null);
  const pointerDownRef = useRef<{ x: number; y: number; onBackdrop: boolean } | null>(
    null,
  );
  const wasFullscreenRef = useRef(false);
  const lastFullscreenExitAtRef = useRef(Number.NEGATIVE_INFINITY);

  const shouldConsumeEscapeForFullscreen = useCallback(() => {
    if (getFullscreenElement()) {
      exitDocumentFullscreen();
      return true;
    }
    return performance.now() - lastFullscreenExitAtRef.current <= FULLSCREEN_ESCAPE_GRACE_MS;
  }, []);

  const hasGallery = galleryTotal > 1 && galleryIndex >= 0;
  const canPrev = hasGallery && galleryIndex > 0 && Boolean(onPrevious);
  const canNext =
    hasGallery && galleryIndex < galleryTotal - 1 && Boolean(onNext);

  useEffect(() => {
    setCopied(false);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
  }, [copyImageUrl, open]);

  useEffect(
    () => () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    },
    [],
  );

  useEffect(() => {
    if (!open || typeof document === "undefined") {
      wasFullscreenRef.current = false;
      return;
    }
    wasFullscreenRef.current = Boolean(getFullscreenElement());
    const handleFullscreenChange = () => {
      const active = Boolean(getFullscreenElement());
      if (wasFullscreenRef.current && !active) {
        lastFullscreenExitAtRef.current = performance.now();
      }
      wasFullscreenRef.current = active;
    };
    document.addEventListener("fullscreenchange", handleFullscreenChange);
    document.addEventListener("webkitfullscreenchange", handleFullscreenChange);
    return () => {
      document.removeEventListener("fullscreenchange", handleFullscreenChange);
      document.removeEventListener("webkitfullscreenchange", handleFullscreenChange);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || isImeKeyboardEvent(event)) return;
      const target = event.target as HTMLElement | null;
      const editing =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable);

      if (editing || annotating) return;

      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        if (shouldConsumeEscapeForFullscreen()) return;
        onClose();
        return;
      }

      if (getFullscreenElement()) return;

      if (
        event.key === " " &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey &&
        !event.shiftKey
      ) {
        const handlesSpace = Boolean(
          target?.closest(
            'button, a[href], input, textarea, select, summary, video, audio, iframe, [contenteditable="true"], [role="button"], [role="menuitem"], [role="option"], [role="slider"], [role="checkbox"], [role="switch"], [role="tab"], [data-presentation-reader="true"], [data-media-player-root="true"]',
          ),
        );
        if (!handlesSpace) {
          event.preventDefault();
          event.stopPropagation();
          onClose();
          return;
        }
      }

      const insidePresentationReader = Boolean(
        target?.closest("[data-presentation-reader='true']"),
      );
      if (event.key === "ArrowLeft" && canPrev && !insidePresentationReader) {
        event.preventDefault();
        playUiSound("tick", { event });
        onPrevious?.();
        return;
      }
      if (event.key === "ArrowRight" && canNext && !insidePresentationReader) {
        event.preventDefault();
        playUiSound("tick", { event });
        onNext?.();
        return;
      }
      if (isDirectImage && imageRef?.current) {
        const action = shortcuts.action(event);
        if (action === "zoomIn" || action === "zoomInAlt") {
          event.preventDefault();
          imageRef.current.zoomIn();
        } else if (action === "zoomOut") {
          event.preventDefault();
          imageRef.current.zoomOut();
        } else if (action === "resetZoom") {
          event.preventDefault();
          imageRef.current.reset();
        }
      }
    };
    window.addEventListener("keydown", handleKeyDown, false);
    return () => window.removeEventListener("keydown", handleKeyDown, false);
  }, [shortcuts, open, onClose, canPrev, canNext, onPrevious, onNext, isDirectImage, imageRef, annotating, shouldConsumeEscapeForFullscreen]);

  const handleCopyImage = useCallback(async () => {
    if (!copyImageUrl) return;
    try {
      const ok = await copyImageUrlToClipboard(copyImageUrl);
      if (!ok) {
        toast.error(t("drive.preview.copyImageFailed"));
        return;
      }
      setCopied(true);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        copyTimerRef.current = null;
        setCopied(false);
      }, 1500);
    } catch {
      toast.error(t("drive.preview.copyImageFailed"));
    }
  }, [copyImageUrl, t]);

  const handleSurfacePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || annotating || getFullscreenElement()) return;
    const target = event.target as HTMLElement | null;
    const onBackdrop = Boolean(
      target &&
        !target.closest(
          "img, button, a, input, textarea, [data-lightbox-chrome='true'], [data-lightbox-card='true'], [data-media-player-root='true'], .drive-file-viewer",
        ),
    );
    pointerDownRef.current = { x: event.clientX, y: event.clientY, onBackdrop };
  };

  const handleSurfacePointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const start = pointerDownRef.current;
    pointerDownRef.current = null;
    if (!start || !start.onBackdrop) return;
    const moved = Math.hypot(event.clientX - start.x, event.clientY - start.y);
    if (moved < 5) {
      onClose();
    }
  };

  const scale = imageMetrics?.scale ?? null;
  const minScale = imageMetrics?.minScale ?? 0.1;
  const maxScale = imageMetrics?.maxScale ?? 8;
  const percent = imageMetrics?.scalePercent ?? null;
  const imageReady = scale !== null && percent !== null;
  const canZoomOut = imageReady && scale > minScale + 0.005;
  const canZoomIn = imageReady && scale < maxScale - 0.005;

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose();
      }}
    >
      <DialogContent
        ref={contentRef}
        showCloseButton={false}
        overlayClassName="drive-lightbox-overlay"
        className="drive-lightbox-shell !top-0 !left-0 !right-0 !bottom-0 !h-dvh !w-screen !max-w-none !translate-x-0 !translate-y-0 !rounded-none !border-0 !bg-transparent !p-0 !shadow-none !ring-0"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          contentRef.current?.focus({ preventScroll: true });
        }}
        onEscapeKeyDown={(event) => {
          event.preventDefault();
          if (isImeKeyboardEvent(event)) return;
          if (shouldConsumeEscapeForFullscreen()) return;
          if (!annotating) onClose();
        }}
      >
        <DialogTitle className="sr-only">{title}</DialogTitle>
        <DialogDescription className="sr-only">{description}</DialogDescription>

        <div
          className="drive-lightbox-viewport"
          onPointerDown={handleSurfacePointerDown}
          onPointerUp={handleSurfacePointerUp}
        >
              {/* Top-left floating filename pill */}
              {!isDirectImage || showImageName ? (
                <div
                  className="drive-lightbox-tl"
                  data-lightbox-chrome="true"
                  onPointerDown={(event) => event.stopPropagation()}
                >
                  <span className="drive-lightbox-tl-ico" aria-hidden="true">
                    {isLinkItem ? (
                      <LinkIcon size={14} />
                    ) : isDirectImage ? (
                      <ImageFileIcon size={14} />
                    ) : (
                      <FileTextIcon size={14} />
                    )}
                  </span>
                  <OverflowTooltip
                    label={<span className="drive-tooltip-text">{title}</span>}
                  >
                    <span className="drive-lightbox-tl-name">
                      {title}
                    </span>
                  </OverflowTooltip>
                  {hasGallery && !isDirectImage ? (
                    <span className="drive-lightbox-tl-count">
                      <RollingNumber value={galleryIndex + 1} /> / <RollingNumber value={galleryTotal} />
                    </span>
                  ) : null}
                </div>
              ) : null}

              {/* Top-right floating circular actions */}
              <div
                className="drive-lightbox-tr"
                data-lightbox-chrome="true"
                onPointerDown={(event) => event.stopPropagation()}
              >
                {actions}
                {isDirectImage && canAnnotate && onToggleAnnotate ? (
                  <button
                    type="button"
                    className={`drive-lightbox-circle${annotating ? " is-active" : ""}`}
                    aria-label={t("drive.preview.annotate.annotateImage")}
                    aria-pressed={annotating}
                    data-action="toggle-image-annotate"
                    onPointerDown={(event) => event.stopPropagation()}
                    onClick={(event) => {
                      event.stopPropagation();
                      playUiSound("tick", { event });
                      onToggleAnnotate();
                    }}
                  >
                    <PencilLinedIcon size={15} aria-hidden="true" />
                  </button>
                ) : null}
                {isDirectImage && copyImageUrl ? (
                  <LightboxActionButton
                    label={
                      copied
                        ? t("drive.preview.imageCopied")
                        : t("drive.preview.copyImage")
                    }
                    icon={copied ? <CheckIcon size={15} /> : <CopyIcon size={15} />}
                    tone={copied ? "success" : "default"}
                    onClick={() => void handleCopyImage()}
                  />
                ) : null}
                <LightboxActionButton
                  label={t("drive.preview.closePreview")}
                  icon={<CloseIcon size={15} />}
                  sound="off"
                  onClick={onClose}
                />
              </div>

              {/* Left & Right prev/next floating arrows when browsing a multi-item collection */}
              {hasGallery && !annotating ? (
                <>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <button
                        type="button"
                        className="drive-lightbox-nav drive-lightbox-nav--prev"
                        data-lightbox-chrome="true"
                        aria-label={t("drive.preview.previousItem")}
                        disabled={!canPrev}
                        onPointerDown={(event) => event.stopPropagation()}
                        onClick={(event) => {
                          event.stopPropagation();
                          playUiSound("tick", { event });
                          onPrevious?.();
                        }}
                      >
                        <ArrowLeftIcon size={18} aria-hidden="true" />
                      </button>
                    </TooltipTrigger>
                    <TooltipContent side="right">
                      {t("drive.preview.previousItem")}
                    </TooltipContent>
                  </Tooltip>

                  <Tooltip>
                    <TooltipTrigger asChild>
                      <button
                        type="button"
                        className="drive-lightbox-nav drive-lightbox-nav--next"
                        data-lightbox-chrome="true"
                        aria-label={t("drive.preview.nextItem")}
                        disabled={!canNext}
                        onPointerDown={(event) => event.stopPropagation()}
                        onClick={(event) => {
                          event.stopPropagation();
                          playUiSound("tick", { event });
                          onNext?.();
                        }}
                      >
                        <ArrowRightIcon size={18} aria-hidden="true" />
                      </button>
                    </TooltipTrigger>
                    <TooltipContent side="left">
                      {t("drive.preview.nextItem")}
                    </TooltipContent>
                  </Tooltip>
                </>
              ) : null}

              {/* Main stage */}
              <div
                className={`drive-lightbox-canvas${
                  isDirectImage ? " is-image" : " is-document"
                }${hasGallery ? " has-gallery" : ""}`}
              >
                {children}
              </div>

              {warnings && warnings.length > 0 ? (
                <div
                  role="status"
                  className="drive-lightbox-warning-pill"
                  data-lightbox-chrome="true"
                  onPointerDown={(event) => event.stopPropagation()}
                >
                  {warnings.join(t("drive.preview.warningSeparator"))}
                </div>
              ) : null}

              {/* Bottom-center floating zoom controls for images */}
              {isDirectImage && imageRef && !annotating ? (
                <div
                  className="drive-lightbox-bottom"
                  data-lightbox-chrome="true"
                  role="toolbar"
                  aria-label={t("drive.preview.zoom")}
                  onPointerDown={(event) => event.stopPropagation()}
                >
                  <div className="drive-lightbox-zoom-pill">
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <button
                          type="button"
                          className="drive-lightbox-zoom-btn"
                          aria-label={t("drive.preview.zoomOut")}
                          disabled={!canZoomOut}
                          onClick={() => imageRef.current?.zoomOut()}
                        >
                          <ZoomOutIcon size={15} aria-hidden="true" />
                        </button>
                      </TooltipTrigger>
                      <TooltipContent side="top">
                        {t("drive.preview.zoomOut")}
                      </TooltipContent>
                    </Tooltip>

                    <Tooltip>
                      <TooltipTrigger asChild>
                        <button
                          type="button"
                          className="drive-lightbox-zoom-pct"
                          aria-label={t("drive.preview.zoomReset")}
                          disabled={!imageReady}
                          onClick={() => imageRef.current?.toggleActualSize()}
                        >
                          {percent !== null ? (
                            <>
                              <RollingNumber
                                value={percent}
                                identityKey={copyImageUrl ?? `${galleryIndex}:${title}`}
                              />%
                            </>
                          ) : (
                            "100%"
                          )}
                        </button>
                      </TooltipTrigger>
                      <TooltipContent side="top">
                        {imageMetrics?.isAtFitScale
                          ? t("drive.preview.actualSize")
                          : t("drive.preview.fitToWindow")}
                      </TooltipContent>
                    </Tooltip>

                    <Tooltip>
                      <TooltipTrigger asChild>
                        <button
                          type="button"
                          className="drive-lightbox-zoom-btn"
                          aria-label={resetLabel}
                          disabled={!imageReady}
                          onClick={() => imageRef.current?.reset()}
                        >
                          <RotateCcwIcon size={15} aria-hidden="true" />
                        </button>
                      </TooltipTrigger>
                      <TooltipContent side="top">
                        {resetLabel}
                      </TooltipContent>
                    </Tooltip>

                    <Tooltip>
                      <TooltipTrigger asChild>
                        <button
                          type="button"
                          className="drive-lightbox-zoom-btn"
                          aria-label={t("drive.preview.zoomIn")}
                          disabled={!canZoomIn}
                          onClick={() => imageRef.current?.zoomIn()}
                        >
                          <ZoomInIcon size={15} aria-hidden="true" />
                        </button>
                      </TooltipTrigger>
                      <TooltipContent side="top">
                        {t("drive.preview.zoomIn")}
                      </TooltipContent>
                    </Tooltip>
                  </div>

                  {hasGallery ? (
                    <span className="drive-lightbox-counter-pill" aria-live="polite">
                      <RollingNumber value={galleryIndex + 1} /> / <RollingNumber value={galleryTotal} />
                    </span>
                  ) : null}
                </div>
              ) : null}
            </div>
      </DialogContent>
    </Dialog>
  );
}
