import { DriveSaveAction } from "../../modules/drive/presentation";
import { useShortcuts } from "../useShortcuts";
import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type Ref,
  type RefObject,
} from "react";
import { Spinner } from "@dokod/ui-system/components/spinner";
import { toast } from "@dokod/ui-system/components/sonner";
import {
  ArrowUpRightIcon,
  CloseIcon,
  DeleteIcon,
  PencilLinedIcon,
  SendToChatLinedIcon,
  UndoIcon,
} from "@dokod/ui-system/icons";
import { playUiSound } from "@dokod/ui-system/sound";
import { isImeKeyboardEvent } from "@dokod/ui-system/utils";
import { useDokodI18n } from "../../i18n";
import { downloadBlob } from "../fileDownload";
import "./imageAnnotation.css";
import {
  exportAnnotatedImagePng,
  exportAnnotatedOriginalPng,
  prewarmAnnotatedImageSource,
  renderImageAnnotations,
  textFontSizeFor,
  type PrewarmedImageSourceHandle,
} from "./render";
import {
  DEFAULT_ANNOTATION_COLOR,
  IMAGE_ANNOTATION_SWATCHES,
  isDarkAnnotationColor,
  type ArrowAnnotation,
  type ImageAnnotationItem,
  type ImageAnnotationPoint,
  type ImageAnnotationTool,
  type PenAnnotation,
  type RectAnnotation,
} from "./types";

type DraftAnnotation = PenAnnotation | ArrowAnnotation | RectAnnotation;

interface RenderedImageBox {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

interface PendingTextInput {
  readonly position: ImageAnnotationPoint;
  readonly value: string;
}

function RectToolIcon({ size = 15 }: { size?: number }) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <rect x="4" y="5" width="16" height="14" rx="2.5" />
    </svg>
  );
}

function TextToolIcon({ size = 15 }: { size?: number }) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M5 6V5h14v1" />
      <path d="M12 5v14" />
      <path d="M9 19h6" />
    </svg>
  );
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function boxEqual(a: RenderedImageBox | null, b: RenderedImageBox | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    Math.abs(a.left - b.left) < 0.5 &&
    Math.abs(a.top - b.top) < 0.5 &&
    Math.abs(a.width - b.width) < 0.5 &&
    Math.abs(a.height - b.height) < 0.5
  );
}

function inverseTextShadow(color: string): string {
  const halo = isDarkAnnotationColor(color)
    ? "rgba(255, 255, 255, 0.94)"
    : "rgba(18, 18, 20, 0.9)";
  return [
    `-1px -1px 0 ${halo}`,
    `1px -1px 0 ${halo}`,
    `-1px 1px 0 ${halo}`,
    `1px 1px 0 ${halo}`,
    `0 0 3px ${halo}`,
  ].join(", ");
}

export interface ImageAnnotationOverlayHandle {
  /** Downloads the image with its annotations. False when nothing is drawn, so the caller downloads the original. */
  downloadAnnotated(): boolean;
}

export interface ImageAnnotationOverlayProps {
  readonly allowDriveSave?: boolean;
  readonly ref?: Ref<ImageAnnotationOverlayHandle>;
  /** Container wrapping <ImageFilePreview> so the annotation canvas aligns directly over the rendered <img>. */
  readonly hostRef: RefObject<HTMLElement | null>;
  /** Preferred high-resolution URL used when flattening the annotated PNG. */
  readonly imageUrl: string;
  /** Optional fallback image URL if the primary URL cannot be fetched via CORS. */
  readonly fallbackImageUrl?: string;
  /** Base filename used to generate the exported annotated PNG name. */
  readonly fileName: string;
  /** Changes whenever scale/pan/image changes so the overlay re-syncs with the rendered <img>. */
  readonly layoutVersion?: string;
  /** Visual placement tuning for sidebar preview vs full-screen lightbox. */
  readonly variant: "sidebar" | "lightbox";
  /** Sends the flattened PNG File into the active composer. Return false to keep overlay open on failure. */
  readonly onAddToChat: (file: File) => boolean | Promise<boolean>;
  /** Exits annotation mode cleanly. */
  readonly onClose: () => void;
}

export function ImageAnnotationOverlay({
  allowDriveSave = true,
  ref,
  hostRef,
  imageUrl,
  fallbackImageUrl,
  fileName,
  layoutVersion,
  variant,
  onAddToChat,
  onClose,
}: ImageAnnotationOverlayProps) {
  const { t } = useDokodI18n();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const textInputRef = useRef<HTMLInputElement | null>(null);
  const imgElementRef = useRef<HTMLImageElement | null>(null);
  const prewarmerRef = useRef<PrewarmedImageSourceHandle | null>(null);

  const [tool, setTool] = useState<ImageAnnotationTool>("pen");
  const [color, setColor] = useState<string>(DEFAULT_ANNOTATION_COLOR);
  const [items, setItems] = useState<ImageAnnotationItem[]>([]);
  const [draft, setDraft] = useState<DraftAnnotation | null>(null);
  const [pendingText, setPendingText] = useState<PendingTextInput | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [imageBox, setImageBox] = useState<RenderedImageBox | null>(null);

  const activePointerIdRef = useRef<number | null>(null);
  const draftRef = useRef<DraftAnnotation | null>(null);
  draftRef.current = draft;
  const pendingTextRef = useRef<PendingTextInput | null>(null);
  pendingTextRef.current = pendingText;
  const colorRef = useRef<string>(color);
  colorRef.current = color;
  const itemsRef = useRef<ImageAnnotationItem[]>(items);
  itemsRef.current = items;

  const measureImageBox = useCallback(() => {
    const host = hostRef.current;
    if (!host) return;
    const img = host.querySelector<HTMLImageElement>(".file-image-preview img");
    imgElementRef.current = img;
    if (!img) {
      setImageBox(null);
      return;
    }
    const hostRect = host.getBoundingClientRect();
    const imgRect = img.getBoundingClientRect();
    if (imgRect.width < 2 || imgRect.height < 2) {
      setImageBox(null);
      return;
    }
    const next: RenderedImageBox = {
      left: imgRect.left - hostRect.left,
      top: imgRect.top - hostRect.top,
      width: imgRect.width,
      height: imgRect.height,
    };
    setImageBox((prev) => (boxEqual(prev, next) ? prev : next));
  }, [hostRef]);

  useLayoutEffect(() => {
    measureImageBox();
    const host = hostRef.current;
    if (!host) return;

    let rafId: number | null = null;
    const scheduleMeasure = () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        measureImageBox();
      });
    };

    const resizeObserver = new ResizeObserver(scheduleMeasure);
    resizeObserver.observe(host);

    const img = host.querySelector<HTMLImageElement>(".file-image-preview img");
    if (img) resizeObserver.observe(img);

    const mutationObserver = new MutationObserver(scheduleMeasure);
    mutationObserver.observe(host, {
      subtree: true,
      attributes: true,
      attributeFilter: ["style", "class"],
    });

    window.addEventListener("resize", scheduleMeasure);
    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      mutationObserver.disconnect();
      window.removeEventListener("resize", scheduleMeasure);
    };
  }, [hostRef, layoutVersion, measureImageBox]);

  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !imageBox) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    const pixelWidth = Math.max(1, Math.round(imageBox.width * dpr));
    const pixelHeight = Math.max(1, Math.round(imageBox.height * dpr));
    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
      canvas.width = pixelWidth;
      canvas.height = pixelHeight;
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, imageBox.width, imageBox.height);
    renderImageAnnotations(ctx, imageBox.width, imageBox.height, items, draft);
  }, [draft, imageBox, items]);

  useEffect(() => {
    const handle = prewarmAnnotatedImageSource({
      imageUrl,
      fallbackImageUrl,
    });
    prewarmerRef.current = handle;
    return () => {
      if (prewarmerRef.current === handle) {
        prewarmerRef.current = null;
      }
      handle?.dispose();
    };
  }, [imageUrl, fallbackImageUrl]);

  useEffect(() => {
    if (pendingText) {
      textInputRef.current?.focus({ preventScroll: true });
    }
  }, [pendingText?.position]);

  const commitPendingText = useCallback((valueOverride?: string): ImageAnnotationItem | null => {
    const current = pendingTextRef.current;
    if (!current) return null;
    pendingTextRef.current = null;
    setPendingText(null);
    const trimmed = (valueOverride ?? current.value).trim();
    if (!trimmed) return null;
    const nextItem: ImageAnnotationItem = {
      id: crypto.randomUUID(),
      kind: "text",
      color: colorRef.current,
      position: current.position,
      text: trimmed,
    };
    const nextItems = [...itemsRef.current, nextItem];
    itemsRef.current = nextItems;
    setItems(nextItems);
    return nextItem;
  }, []);

  const handleUndo = useCallback(() => {
    if (pendingTextRef.current) {
      pendingTextRef.current = null;
      setPendingText(null);
      return true;
    }
    setDraft(null);
    const hadItems = itemsRef.current.length > 0;
    if (hadItems) {
      itemsRef.current = itemsRef.current.slice(0, -1);
    }
    setItems((prev) => {
      const next = prev.length > 0 ? prev.slice(0, -1) : prev;
      itemsRef.current = next;
      return next;
    });
    return hadItems;
  }, []);

  const handleClear = useCallback(() => {
    pendingTextRef.current = null;
    setPendingText(null);
    setDraft(null);
    itemsRef.current = [];
    setItems([]);
  }, []);

  const shortcuts = useShortcuts();
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (isImeKeyboardEvent(event)) return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        if (pendingText) {
          setPendingText(null);
          return;
        }
        if (paletteOpen) {
          setPaletteOpen(false);
          return;
        }
        onClose();
        return;
      }
      if (shortcuts.action(event) === "undoAction") {
        event.preventDefault();
        event.stopPropagation();
        if (handleUndo()) {
          playUiSound("tick", { event });
        }
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [shortcuts, handleUndo, onClose, paletteOpen, pendingText]);

  const normalizedPoint = (event: ReactPointerEvent<HTMLCanvasElement>): ImageAnnotationPoint => {
    const rect = event.currentTarget.getBoundingClientRect();
    return {
      x: clamp01((event.clientX - rect.left) / Math.max(rect.width, 1)),
      y: clamp01((event.clientY - rect.top) / Math.max(rect.height, 1)),
    };
  };

  const handleCanvasPointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (event.button !== 0 || exporting) return;
    event.preventDefault();
    event.stopPropagation();
    if (paletteOpen) setPaletteOpen(false);

    const point = normalizedPoint(event);
    if (pendingText) {
      commitPendingText();
    }

    if (tool === "text") {
      setPendingText({ position: point, value: "" });
      return;
    }

    activePointerIdRef.current = event.pointerId;
    event.currentTarget.setPointerCapture(event.pointerId);

    const id = crypto.randomUUID();
    if (tool === "pen") {
      setDraft({ id, kind: "pen", color, points: [point] });
    } else if (tool === "arrow") {
      setDraft({ id, kind: "arrow", color, start: point, end: point });
    } else {
      setDraft({ id, kind: "rect", color, start: point, end: point });
    }
  };

  const handleCanvasPointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (activePointerIdRef.current !== event.pointerId) return;
    const current = draftRef.current;
    if (!current) return;
    event.preventDefault();
    event.stopPropagation();
    const point = normalizedPoint(event);

    if (current.kind === "pen") {
      const last = current.points[current.points.length - 1];
      if (last && Math.hypot(point.x - last.x, point.y - last.y) < 0.0015) {
        return;
      }
      setDraft({ ...current, points: [...current.points, point] });
    } else {
      setDraft({ ...current, end: point });
    }
  };

  const finishStroke = (event: ReactPointerEvent<HTMLCanvasElement>, cancelled = false) => {
    if (activePointerIdRef.current !== event.pointerId) return;
    activePointerIdRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    const current = draftRef.current;
    setDraft(null);
    if (cancelled || !current || !imageBox) return;

    if (current.kind === "pen") {
      setItems((prev) => [...prev, current]);
      return;
    }
    const dx = Math.abs(current.end.x - current.start.x) * imageBox.width;
    const dy = Math.abs(current.end.y - current.start.y) * imageBox.height;
    if (current.kind === "arrow" && Math.hypot(dx, dy) >= 6) {
      setItems((prev) => [...prev, current]);
    } else if (current.kind === "rect" && dx >= 4 && dy >= 4) {
      setItems((prev) => [...prev, current]);
    }
  };

  const handleSelectTool = (nextTool: ImageAnnotationTool) => {
    if (pendingText) commitPendingText();
    setPaletteOpen(false);
    setTool(nextTool);
  };

  const handleAddToChat = async () => {
    if (exporting) return;
    commitPendingText();
    const finalItems = itemsRef.current;
    if (finalItems.length === 0) return;

    setExporting(true);
    try {
      const imageElement =
        imgElementRef.current ??
        hostRef.current?.querySelector<HTMLImageElement>(".file-image-preview img") ??
        null;
      const file = await exportAnnotatedImagePng({
        imageUrl,
        fallbackImageUrl,
        imageElement,
        prewarmedSource: prewarmerRef.current,
        fileName,
        items: finalItems,
      });
      const added = await onAddToChat(file);
      if (added) {
        toast.success(t("drive.preview.annotate.addedToChat"));
        onClose();
      } else {
        toast.error(t("drive.preview.annotate.addToChatUnavailable"));
      }
    } catch {
      toast.error(t("drive.preview.annotate.exportFailed"));
    } finally {
      setExporting(false);
    }
  };

  useImperativeHandle(ref, () => ({
    downloadAnnotated() {
      if (exporting) return true;
      commitPendingText();
      const finalItems = itemsRef.current;
      if (finalItems.length === 0) return false;
      setExporting(true);
      void exportAnnotatedOriginalPng({
        imageUrl,
        prewarmedSource: prewarmerRef.current,
        fileName,
        items: finalItems,
      })
        .then((file) => downloadBlob(file, file.name))
        .catch(() => toast.error(t("drive.preview.annotate.exportFailed")))
        .finally(() => setExporting(false));
      return true;
    },
  }));

  const handleTextKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (isImeKeyboardEvent(event)) return;
    if (event.key === "Enter") {
      event.preventDefault();
      event.stopPropagation();
      commitPendingText();
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      setPendingText(null);
    }
  };

  const hasAnnotations = items.length > 0 || Boolean(pendingText?.value.trim());
  const exportKey = useMemo(() => crypto.randomUUID(), [items, pendingText, imageUrl]);
  const textEditorStyle =
    pendingText && imageBox
      ? {
          left: Math.max(
            8,
            Math.min(
              imageBox.left + pendingText.position.x * imageBox.width,
              Math.max(8, imageBox.left + imageBox.width - 140),
            ),
          ),
          top: Math.max(
            8,
            Math.min(
              imageBox.top + pendingText.position.y * imageBox.height,
              Math.max(8, imageBox.top + imageBox.height - 36),
            ),
          ),
          fontSize: `${textFontSizeFor(imageBox.width, imageBox.height)}px`,
          color,
          textShadow: inverseTextShadow(color),
        }
      : undefined;

  const toolButtons: readonly {
    readonly id: ImageAnnotationTool;
    readonly label: string;
    readonly icon: React.ReactNode;
  }[] = [
    {
      id: "pen",
      label: t("drive.preview.annotate.toolPen"),
      icon: <PencilLinedIcon size={15} aria-hidden="true" />,
    },
    {
      id: "arrow",
      label: t("drive.preview.annotate.toolArrow"),
      icon: <ArrowUpRightIcon size={16} aria-hidden="true" />,
    },
    {
      id: "rect",
      label: t("drive.preview.annotate.toolRect"),
      icon: <RectToolIcon size={15} />,
    },
    {
      id: "text",
      label: t("drive.preview.annotate.toolText"),
      icon: <TextToolIcon size={15} />,
    },
  ];

  const swatchLabel = (id: (typeof IMAGE_ANNOTATION_SWATCHES)[number]["id"]): string => {
    switch (id) {
      case "crimson":
        return t("drive.preview.annotate.colorRed");
      case "terracotta":
        return t("drive.preview.annotate.colorOrange");
      case "cobalt":
        return t("drive.preview.annotate.colorBlue");
      case "sage":
        return t("drive.preview.annotate.colorGreen");
      case "orchid":
        return t("drive.preview.annotate.colorPurple");
      case "ink":
        return t("drive.preview.annotate.colorDark");
      case "chalk":
        return t("drive.preview.annotate.colorLight");
    }
  };

  return (
    <div
      className="image-annotation-stage"
      data-lightbox-chrome="true"
      data-image-annotation-active="true"
      onPointerDown={(event) => {
        event.stopPropagation();
        if (paletteOpen) setPaletteOpen(false);
        if (pendingText && event.target === event.currentTarget) {
          commitPendingText();
        }
      }}
      onPointerUp={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
    >
      <div className="image-annotation-canvas-clip">
        {imageBox ? (
          <canvas
            ref={canvasRef}
            className="image-annotation-canvas"
            data-testid="image-annotation-canvas"
            data-tool={tool}
            aria-label={t("drive.preview.annotate.canvasAria")}
            style={{
              left: imageBox.left,
              top: imageBox.top,
              width: imageBox.width,
              height: imageBox.height,
            }}
            onPointerDown={handleCanvasPointerDown}
            onPointerMove={handleCanvasPointerMove}
            onPointerUp={(event) => finishStroke(event, false)}
            onPointerCancel={(event) => finishStroke(event, true)}
          />
        ) : null}

        {pendingText && textEditorStyle ? (
          <input
            ref={textInputRef}
            type="text"
            className="image-annotation-text-editor"
            data-testid="image-annotation-text-input"
            aria-label={t("drive.preview.annotate.textPlaceholder")}
            placeholder={t("drive.preview.annotate.textPlaceholder")}
            value={pendingText.value}
            style={textEditorStyle}
            onPointerDown={(event) => event.stopPropagation()}
            onChange={(event) =>
              setPendingText((prev) => (prev ? { ...prev, value: event.target.value } : null))
            }
            onKeyDown={handleTextKeyDown}
            onBlur={(event) => {
              commitPendingText(event.currentTarget.value);
            }}
          />
        ) : null}
      </div>

      <div
        className="image-annotation-dock"
        data-variant={variant}
        data-lightbox-chrome="true"
        onPointerDown={(event) => event.stopPropagation()}
      >
        {paletteOpen ? (
          <div
            className="image-annotation-palette-popover"
            role="radiogroup"
            aria-label={t("drive.preview.annotate.colorPaletteAria")}
          >
            {IMAGE_ANNOTATION_SWATCHES.map((swatch) => (
              <button
                key={swatch.id}
                type="button"
                role="radio"
                aria-checked={color === swatch.hex}
                aria-label={swatchLabel(swatch.id)}
                className="image-annotation-swatch"
                style={{ backgroundColor: swatch.hex }}
                onClick={(event) => {
                  playUiSound("tick", { event });
                  setColor(swatch.hex);
                  setPaletteOpen(false);
                }}
              />
            ))}
          </div>
        ) : null}

        <div
          className="image-annotation-toolbar"
          role="toolbar"
          data-testid="image-annotation-toolbar"
          aria-label={t("drive.preview.annotate.toolbarAria")}
        >
          <div className="image-annotation-group" role="group" aria-label={t("drive.preview.annotate.toolsAria")}>
            {toolButtons.map((entry) => (
              <button
                key={entry.id}
                type="button"
                className="image-annotation-tool-btn"
                data-tool-id={entry.id}
                aria-label={entry.label}
                aria-pressed={tool === entry.id}
                onClick={(event) => {
                  playUiSound("tick", { event });
                  handleSelectTool(entry.id);
                }}
              >
                {entry.icon}
              </button>
            ))}
          </div>

          <span className="image-annotation-divider" aria-hidden="true" />

          <div
            className="image-annotation-swatches"
            role="radiogroup"
            aria-label={t("drive.preview.annotate.colorPaletteAria")}
          >
            {IMAGE_ANNOTATION_SWATCHES.map((swatch) => (
              <button
                key={swatch.id}
                type="button"
                role="radio"
                aria-checked={color === swatch.hex}
                aria-label={swatchLabel(swatch.id)}
                className="image-annotation-swatch"
                style={{ backgroundColor: swatch.hex }}
                onClick={(event) => {
                  playUiSound("tick", { event });
                  setColor(swatch.hex);
                }}
              />
            ))}
          </div>

          <div className="image-annotation-palette-compact">
            <button
              type="button"
              className="image-annotation-palette-trigger"
              aria-label={t("drive.preview.annotate.colorPaletteAria")}
              aria-expanded={paletteOpen}
              onClick={(event) => {
                playUiSound("tick", { event });
                setPaletteOpen((prev) => !prev);
              }}
            >
              <span
                className="image-annotation-palette-dot"
                style={{ backgroundColor: color }}
                aria-hidden="true"
              />
            </button>
          </div>

          <span className="image-annotation-divider" aria-hidden="true" />

          <div className="image-annotation-group">
            <button
              type="button"
              className="image-annotation-tool-btn"
              data-action="undo"
              aria-label={t("drive.preview.annotate.undo")}
              disabled={items.length === 0 && !pendingText}
              onClick={(event) => {
                if (handleUndo()) {
                  playUiSound("tick", { event });
                }
              }}
            >
              <UndoIcon size={15} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="image-annotation-tool-btn"
              data-action="clear"
              data-sound="off"
              aria-label={t("drive.preview.annotate.clear")}
              disabled={items.length === 0 && !pendingText}
              onClick={(event) => {
                playUiSound("off", { event });
                handleClear();
              }}
            >
              <DeleteIcon size={15} aria-hidden="true" />
            </button>
          </div>

          <span className="image-annotation-divider" aria-hidden="true" />

          {allowDriveSave && hasAnnotations ? (
            <DriveSaveAction input={{
              kind: "file", key: exportKey,
              createFile: () => {
                commitPendingText();
                return exportAnnotatedOriginalPng({
                  imageUrl, prewarmedSource: prewarmerRef.current, fileName, items: itemsRef.current,
                });
              },
            }} />
          ) : null}
          <button
            type="button"
            className="image-annotation-send-btn"
            data-action="add-to-chat"
            aria-label={t("drive.preview.annotate.addToChat")}
            disabled={!hasAnnotations || exporting}
            onClick={(event) => {
              playUiSound("press", { event });
              void handleAddToChat();
            }}
          >
            {exporting ? (
              <Spinner size={13} aria-hidden="true" />
            ) : (
              <SendToChatLinedIcon size={14} aria-hidden="true" />
            )}
            <span className="image-annotation-send-label">
              {t("drive.preview.annotate.addToChat")}
            </span>
          </button>

          <button
            type="button"
            className="image-annotation-tool-btn"
            data-action="close-annotate"
            data-sound="off"
            aria-label={t("drive.preview.annotate.exit")}
            onClick={(event) => {
              playUiSound("off", { event });
              onClose();
            }}
          >
            <CloseIcon size={14} aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  );
}
