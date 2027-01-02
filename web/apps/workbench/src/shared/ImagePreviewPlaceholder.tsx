import "./imagePreviewPlaceholder.css";
import { useLayoutEffect, useRef, type CSSProperties } from "react";

export interface ImagePreviewDimensions {
  readonly width: number;
  readonly height: number;
}

/**
 * Thumbnail placeholder sized to match ImageFilePreview's fit-to-container box
 * (24px margin above 640px container width, 12px at or below 640px), preventing
 * a size jump when the full image finishes decoding.
 */
export function ImagePreviewPlaceholder({
  src,
  metrics,
  longImage = false,
  className,
  ariaHidden,
  onLoad,
  onError,
}: {
  readonly src: string;
  readonly metrics?: ImagePreviewDimensions | null;
  readonly longImage?: boolean;
  readonly className?: string;
  readonly ariaHidden?: boolean;
  readonly onLoad?: () => void;
  readonly onError?: () => void;
}) {
  const imgRef = useRef<HTMLImageElement | null>(null);
  const onLoadRef = useRef(onLoad);
  onLoadRef.current = onLoad;

  useLayoutEffect(() => {
    const el = imgRef.current;
    if (el && el.complete && el.naturalWidth > 0) {
      onLoadRef.current?.();
    }
  }, [src]);

  const knownSize =
    !longImage &&
    metrics != null &&
    metrics.width > 0 &&
    metrics.height > 0;

  return (
    <img
      ref={imgRef}
      src={src}
      alt=""
      aria-hidden={ariaHidden || undefined}
      referrerPolicy="no-referrer"
      className={
        className
          ? `dokod-image-preview-placeholder ${className}`
          : "dokod-image-preview-placeholder"
      }
      data-known-size={knownSize ? "true" : undefined}
      style={
        knownSize
          ? ({
              "--placeholder-natural-w": `${metrics.width}px`,
              "--placeholder-aspect": String(metrics.width / metrics.height),
            } as CSSProperties)
          : undefined
      }
      onLoad={onLoad}
      onError={onError}
    />
  );
}
