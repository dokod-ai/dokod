import "./reasoningDial.css";
import { Button } from "@dokod/ui-system/components/button";
import { OverflowTooltip, QuickTooltip } from "@dokod/ui-system/components/tooltip";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@dokod/ui-system/components/popover";
import {
  ChevronDownIcon,
  ThinkingIcon,
} from "@dokod/ui-system/icons/system-icons";
import { usePrefersReducedMotion } from "@dokod/ui-system/motion";
import { playUiSound } from "@dokod/ui-system/sound";
import { isImeKeyboardEvent } from "@dokod/ui-system/utils";
import { useEffect, useId, useMemo, useRef, useState, type PointerEvent } from "react";
import { useDokodI18n } from "../../i18n";
import { shortModelLabel } from "./compactModelLabel";
import { ModelLabel } from "./ModelLabel";
import { formatReasoningEffortLabel, resolveReasoningEffortLabel } from "./reasoningEffortLabel";
import {
  computeReasoningTrackMetrics,
  continuousEnergyToHeadFrac,
  isDocumentDarkTheme,
  ReasoningSliderBayerRenderer,
  resolveContinuousSliderPointer,
  stepSliderSpring,
} from "./reasoningSliderCanvas";

interface ComposerChoice {
  value: string;
  label: string;
  description?: string;
}

const DRUM_ROW_HEIGHT = 24;

/** Compact flat concentric reasoning effort slider (R03 + I01 + M2 + C02 + S01) with 120fps spring drag. */
function ComposerReasoningSlider({
  value,
  choices,
  defaultValue,
  modelLabel,
  disabled,
  onChange,
}: {
  value: string;
  choices: readonly ComposerChoice[];
  defaultValue?: string;
  modelLabel?: string;
  disabled?: boolean;
  onChange(value: string): void;
}) {
  const { t } = useDokodI18n();
  const reducedMotion = usePrefersReducedMotion();
  const brainGradId = useId();
  const stops = useMemo(
    () => choices.filter((choice) => choice.value !== ""),
    [choices],
  );
  const stopLabels = useMemo(
    () => stops.map((stop) => formatReasoningEffortLabel(stop.value, stop.label)),
    [stops],
  );
  const stopsKey = useMemo(
    () => stops.map((stop) => stop.value).join("|"),
    [stops],
  );

  const selectedIndex = stops.findIndex((choice) => choice.value === value);
  const defaultIndex = stops.findIndex((choice) => choice.value === defaultValue);
  const [previewIndex, setPreviewIndex] = useState<number | null>(null);
  const [dragging, setDragging] = useState(false);
  const [modelScanCount, setModelScanCount] = useState(0);

  const trackRef = useRef<HTMLDivElement>(null);
  const fillRef = useRef<HTMLDivElement>(null);
  const thumbRef = useRef<HTMLDivElement>(null);
  const dotsRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const pendingIndex = useRef<number | null>(null);
  const draggingPointer = useRef<number | null>(null);
  const draggingRef = useRef(false);
  const hasDraggedRef = useRef(false);
  const pointerDownXRef = useRef(0);
  const dragBoundsRef = useRef<{ left: number; width: number } | null>(null);
  const stopCountRef = useRef(stops.length);
  stopCountRef.current = stops.length;

  const index = previewIndex ?? (value === "" ? defaultIndex : selectedIndex);
  const active = index >= 0 ? stops[index] : undefined;
  const automatic = value === "" && previewIndex === null;
  const custom = value !== "" && !active;

  const { energy } = computeReasoningTrackMetrics(index, stops.length);
  const hasSelection = index >= 0;

  // Hot animation state driven directly at native 60/120fps with zero per-pixel React re-renders
  const displayFracRef = useRef(energy);
  const velocityRef = useRef(0);
  const targetFracRef = useRef(energy);
  const overdragRef = useRef(0);
  const overdragVelRef = useRef(0);
  const overdragTargetRef = useRef(0);
  const pressScaleRef = useRef(0);
  const pressScaleVelRef = useRef(0);
  const wakeRef = useRef<(() => void) | null>(null);
  const burstRef = useRef(0);
  const hasSelectionRef = useRef(hasSelection);
  const trackWidthRef = useRef(262);
  const prevStopsKeyRef = useRef(stopsKey);

  hasSelectionRef.current = hasSelection;
  // Sync spring target whenever committed/preview index changes outside active continuous drag
  if (!draggingRef.current) {
    targetFracRef.current = energy;
  }

  useEffect(() => {
    if (trackRef.current && trackRef.current.tabIndex >= 0) {
      trackRef.current.focus();
    }
  }, []);

  useEffect(() => {
    if (prevStopsKeyRef.current !== stopsKey) {
      prevStopsKeyRef.current = stopsKey;
      displayFracRef.current = energy;
      velocityRef.current = 0;
      targetFracRef.current = energy;
      burstRef.current = 0.7;
      setModelScanCount((count) => count + 1);
    }
  }, [energy, stopsKey]);

  const activeLabel = index >= 0 ? (stopLabels[index] ?? "") : "";
  const staticTitle = automatic
    ? activeLabel || t("common.chat.reasoningDial.auto")
    : activeLabel || formatReasoningEffortLabel(value) || t("common.chat.reasoningDial.custom");

  const subtitle = modelLabel
    ? modelLabel
    : automatic
      ? t("common.chat.reasoningDial.followModel")
      : custom
        ? t("common.chat.reasoningDial.keepCurrent")
        : "";

  const ariaValueText = automatic
    ? activeLabel
      ? `${t("common.chat.reasoningDial.followModel")} (${activeLabel})`
      : t("common.chat.reasoningDial.followModel")
    : custom
      ? `${staticTitle} (${formatReasoningEffortLabel(value)})`
      : staticTitle;

  const useDrum = !custom && index >= 0 && stopLabels.length > 0;
  const brainActive = !disabled && index >= 0 && energy >= 0.12;
  const brainPeak = brainActive && energy > 0.52;

  // Apply GPU-composited geometry (zero layout thrash: clip-path + translate3d + progressive dot opacity)
  const applyGeometry = useRef((frac: number, overdragPx: number, pressAmt: number) => {
    const track = trackRef.current;
    const fill = fillRef.current;
    const thumb = thumbRef.current;
    const dots = dotsRef.current;
    const width = trackWidthRef.current;
    const travel = Math.max(0, width - 26);
    const activeFrac = hasSelectionRef.current ? Math.max(0, Math.min(1, frac)) : 0;

    if (fill) {
      const visibleFillW = hasSelectionRef.current ? 22 + travel * activeFrac : 20;
      const fillFullW = Math.max(0, width - 4);
      const rightClip = Math.max(0, fillFullW - visibleFillW);
      fill.style.clipPath = `inset(0 ${rightClip.toFixed(2)}px 0 0 round 7px)`;
    }

    if (thumb) {
      const thumbCenterX = 13 + travel * activeFrac;
      const tx = thumbCenterX - 8;
      const sx = 1 - pressAmt * 0.045;
      const sy = 1 + pressAmt * 0.055;
      thumb.style.transform = `translate3d(${tx.toFixed(2)}px, 0, 0) scale(${sx.toFixed(4)}, ${sy.toFixed(4)})`;
    }

    if (track) {
      track.style.transform =
        Math.abs(overdragPx) > 0.02 ? `translate3d(${overdragPx.toFixed(2)}px, 0, 0)` : "";
    }

    if (dots) {
      const count = stopCountRef.current;
      const children = dots.children;
      for (let i = 0; i < children.length; i += 1) {
        const dotEl = children[i] as HTMLElement;
        if (!hasSelectionRef.current) {
          dotEl.style.opacity = "1";
          continue;
        }
        const dotFrac = count > 1 ? i / (count - 1) : 1;
        // Dissolve each dot cleanly over ~15px right before the rounded fill nose reaches it
        const alpha = Math.max(0, Math.min(1, (dotFrac - activeFrac - 0.048) * 16));
        dotEl.style.opacity = alpha <= 0.01 ? "0" : alpha >= 0.99 ? "1" : alpha.toFixed(3);
      }
    }
  });

  // Master native-refresh-rate (60/120fps) spring physics + M2 Bayer canvas driver
  useEffect(() => {
    const canvas = canvasRef.current;
    const track = trackRef.current;
    if (!canvas || !track) return;

    const renderer = new ReasoningSliderBayerRenderer(canvas);
    let dark = isDocumentDarkTheme();
    let frameId: number | null = null;
    let lastTs = performance.now();
    let disposed = false;

    const syncTrackWidth = () => {
      const measured = Math.max(124, Math.round(track.clientWidth));
      trackWidthRef.current = measured;
      renderer.syncSize(Math.max(120, measured - 4), 24);
    };
    syncTrackWidth();

    const drawStatic = () => {
      if (disposed) return;
      const f = targetFracRef.current;
      displayFracRef.current = f;
      velocityRef.current = 0;
      overdragRef.current = 0;
      pressScaleRef.current = 0;
      applyGeometry.current(f, 0, 0);
      renderer.render(dark, 0.55, f, 0, continuousEnergyToHeadFrac(f));
    };

    const resizeObserver =
      typeof ResizeObserver === "function"
        ? new ResizeObserver(() => {
            syncTrackWidth();
            if (reducedMotion) drawStatic();
            else wake();
          })
        : null;
    resizeObserver?.observe(track);

    const handleThemeChange = () => {
      dark = isDocumentDarkTheme();
      renderer.invalidatePalette();
      if (reducedMotion) drawStatic();
      else wake();
    };

    const themeObserver =
      typeof MutationObserver === "function"
        ? new MutationObserver(handleThemeChange)
        : null;
    themeObserver?.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme"],
    });

    const colorSchemeQuery =
      typeof window.matchMedia === "function"
        ? window.matchMedia("(prefers-color-scheme: dark)")
        : null;
    colorSchemeQuery?.addEventListener?.("change", handleThemeChange);

    // Paint frame 0 immediately without waiting for first rAF tick
    applyGeometry.current(displayFracRef.current, 0, 0);
    renderer.render(
      dark,
      reducedMotion ? 0.55 : lastTs / 1000,
      displayFracRef.current,
      0,
      continuousEnergyToHeadFrac(displayFracRef.current),
    );

    function wake() {
      if (disposed || frameId !== null || document.visibilityState !== "visible") return;
      lastTs = performance.now();
      frameId = window.requestAnimationFrame(tick);
    }

    function tick(now: number) {
      frameId = null;
      if (disposed || document.visibilityState !== "visible") return;
      const dt = Math.min(0.032, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;

      // Razor-sharp 1:1 lock while dragging; plush critically damped glide on tap/release/keyboard
      const stiffness = hasDraggedRef.current ? 7200 : draggingRef.current ? 640 : 480;
      const damping = hasDraggedRef.current ? 170 : draggingRef.current ? 51 : 44;
      const nextPos = stepSliderSpring(
        displayFracRef.current,
        velocityRef.current,
        targetFracRef.current,
        dt,
        stiffness,
        damping,
      );
      displayFracRef.current = nextPos.value;
      velocityRef.current = nextPos.velocity;

      const nextOverdrag = stepSliderSpring(
        overdragRef.current,
        overdragVelRef.current,
        overdragTargetRef.current,
        dt,
        560,
        47,
      );
      overdragRef.current = nextOverdrag.value;
      overdragVelRef.current = nextOverdrag.velocity;

      const nextPress = stepSliderSpring(
        pressScaleRef.current,
        pressScaleVelRef.current,
        draggingRef.current ? 1 : 0,
        dt,
        720,
        54,
      );
      pressScaleRef.current = nextPress.value;
      pressScaleVelRef.current = nextPress.velocity;

      // Frame-rate independent burst decay
      if (burstRef.current > 0) {
        burstRef.current *= Math.pow(0.86, dt * 60);
        if (burstRef.current < 0.008) burstRef.current = 0;
      }

      const f = displayFracRef.current;
      applyGeometry.current(f, overdragRef.current, pressScaleRef.current);
      renderer.render(
        dark,
        now / 1000,
        f,
        burstRef.current,
        continuousEnergyToHeadFrac(f),
      );

      if (!nextPos.settled || !nextOverdrag.settled || !nextPress.settled || burstRef.current > 0) {
        frameId = window.requestAnimationFrame(tick);
      }
    }

    if (!reducedMotion) {
      wakeRef.current = wake;
      document.addEventListener("visibilitychange", wake);
    }

    return () => {
      wakeRef.current = null;
      document.removeEventListener("visibilitychange", wake);
      disposed = true;
      resizeObserver?.disconnect();
      themeObserver?.disconnect();
      colorSchemeQuery?.removeEventListener?.("change", handleThemeChange);
      if (frameId !== null) window.cancelAnimationFrame(frameId);
    };
  }, [reducedMotion]);

  useEffect(() => {
    wakeRef.current?.();
  }, [energy, hasSelection, reducedMotion, stopsKey, value]);

  // Immediate repaint under reduced motion whenever selected tier changes
  useEffect(() => {
    if (!reducedMotion) return;
    const canvas = canvasRef.current;
    const track = trackRef.current;
    if (!canvas || !track) return;
    trackWidthRef.current = Math.max(124, Math.round(track.clientWidth));
    displayFracRef.current = energy;
    targetFracRef.current = energy;
    applyGeometry.current(energy, 0, 0);
    const renderer = new ReasoningSliderBayerRenderer(canvas);
    renderer.syncSize(Math.max(120, trackWidthRef.current - 4), 24);
    renderer.render(isDocumentDarkTheme(), 0.55, energy, 0, continuousEnergyToHeadFrac(energy));
  }, [energy, reducedMotion]);

  function previewStep(nextIndex: number) {
    wakeRef.current?.();
    if (stops.length === 0) return;
    const next = Math.max(0, Math.min(stops.length - 1, nextIndex));
    if (pendingIndex.current !== next) {
      playUiSound("ratchet", { volume: 0.65 });
      burstRef.current = 0.72;
      pendingIndex.current = next;
      setPreviewIndex(next);
    }
  }

  function cancel() {
    wakeRef.current?.();
    pendingIndex.current = null;
    draggingRef.current = false;
    hasDraggedRef.current = false;
    dragBoundsRef.current = null;
    overdragTargetRef.current = 0;
    setPreviewIndex(null);
    setDragging(false);
    const restingIndex = value === "" ? defaultIndex : selectedIndex;
    targetFracRef.current = computeReasoningTrackMetrics(restingIndex, stops.length).energy;
  }

  function commit(nextIndex = pendingIndex.current) {
    wakeRef.current?.();
    const resolved =
      nextIndex !== null ? Math.max(0, Math.min(stops.length - 1, nextIndex)) : null;
    pendingIndex.current = null;
    draggingRef.current = false;
    hasDraggedRef.current = false;
    dragBoundsRef.current = null;
    overdragTargetRef.current = 0;
    // Clamp release velocity so rapid flicks land softly into the detent without bounce
    velocityRef.current = Math.max(-2.4, Math.min(2.4, velocityRef.current));
    setPreviewIndex(null);
    setDragging(false);
    if (resolved !== null) {
      targetFracRef.current = computeReasoningTrackMetrics(resolved, stops.length).energy;
    }
    if (
      !disabled &&
      resolved !== null &&
      stops[resolved] &&
      stops[resolved].value !== value
    ) {
      playUiSound("detent");
      burstRef.current = 0.85;
      onChange(stops[resolved].value);
    }
  }

  function captureDragBounds(el: HTMLDivElement) {
    const rect = el.getBoundingClientRect();
    const width = Math.max(124, Math.round(el.clientWidth));
    // Strip the 1px border and current overdrag translate so pointer math stays drift-free
    const left = rect.left + el.clientLeft - overdragRef.current;
    trackWidthRef.current = width;
    dragBoundsRef.current = { left, width };
    return dragBoundsRef.current;
  }

  function handlePointerUpdate(event: PointerEvent<HTMLDivElement>) {
    const bounds = dragBoundsRef.current ?? captureDragBounds(event.currentTarget);
    const pointer = resolveContinuousSliderPointer(
      event.clientX,
      bounds.left,
      bounds.width,
      stops.length,
    );
    hasSelectionRef.current = true;
    targetFracRef.current = pointer.visualFrac;
    overdragTargetRef.current = pointer.overdragPx;
    if (reducedMotion) {
      displayFracRef.current = pointer.visualFrac;
      applyGeometry.current(pointer.visualFrac, 0, 0);
    }
    previewStep(pointer.stepIndex);
  }

  function handleResetToDefault() {
    cancel();
    burstRef.current = 0.7;
    targetFracRef.current = computeReasoningTrackMetrics(defaultIndex, stops.length).energy;
    if (value !== "") {
      playUiSound("detent");
      onChange("");
    }
  }

  return (
    <div
      className="composer-reasoning-slider"
      data-disabled={disabled || undefined}
      data-peak={brainPeak || undefined}
    >
      {/* Shared hidden SVG gradient defs for I01 ThinkingIcon (zero raw colors) */}
      <svg
        width="0"
        height="0"
        aria-hidden="true"
        className="composer-reasoning-slider__defs"
      >
        <defs>
          <linearGradient id={brainGradId} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="var(--reasoning-slider-brain-from)" />
            <stop
              offset="100%"
              stopColor={
                brainPeak
                  ? "var(--reasoning-slider-brain-to)"
                  : "var(--reasoning-slider-accent)"
              }
            />
          </linearGradient>
        </defs>
      </svg>

      <div className="composer-reasoning-slider__head">
        <div
          className="composer-reasoning-slider__icon"
          data-active={brainActive || undefined}
          aria-hidden="true"
        >
          <ThinkingIcon
            size={16}
            strokeWidth={1.75}
            stroke={brainActive ? `url(#${brainGradId})` : undefined}
          />
        </div>

        <div className="composer-reasoning-slider__center">
          <div
            className="composer-reasoning-slider__aperture"
            data-drum={useDrum || undefined}
          >
            {useDrum ? (
              <div
                key={stopsKey}
                className="composer-reasoning-slider__drum"
                style={{
                  transform: `translateY(${-index * DRUM_ROW_HEIGHT}px)`,
                }}
              >
                {stopLabels.map((stopLabel, stopIndex) => (
                  <div
                    key={stops[stopIndex]?.value ?? stopIndex}
                    className="composer-reasoning-slider__drum-item"
                  >
                    {stopLabel}
                  </div>
                ))}
              </div>
            ) : (
              <span className="composer-reasoning-slider__static-title">
                {staticTitle}
              </span>
            )}
          </div>
          {subtitle ? (
            <OverflowTooltip
              label={subtitle}
              alwaysShow={Boolean(modelLabel && subtitle !== shortModelLabel(modelLabel))}
            >
              <div className="composer-reasoning-slider__subtitle">
                {modelLabel ? <ModelLabel label={modelLabel} title={null} /> : subtitle}
              </div>
            </OverflowTooltip>
          ) : null}
          <div
            key={modelScanCount}
            className={
              modelScanCount > 0
                ? "composer-reasoning-slider__scan composer-reasoning-slider__scan--go"
                : "composer-reasoning-slider__scan"
            }
            aria-hidden="true"
          >
            <i />
          </div>
        </div>

        <QuickTooltip label={t("common.chat.reasoningDial.followModel")} side="top">
          <Button
            type="button"
            variant="chrome"
            size="xs"
            sound={false}
            className="composer-reasoning-slider__reset justify-self-end rounded-full"
            aria-label={t("common.chat.reasoningDial.followModel")}
            aria-pressed={automatic}
            disabled={disabled}
            onClick={handleResetToDefault}
          >
            {t("common.chat.reasoningDial.auto")}
          </Button>
        </QuickTooltip>
      </div>

      <div
        ref={trackRef}
        className="composer-reasoning-slider__track"
        data-dragging={dragging || undefined}
        role="slider"
        tabIndex={disabled ? -1 : 0}
        aria-label={t("common.chat.modelPicker.reasoningEffort")}
        aria-valuemin={0}
        aria-valuemax={Math.max(0, stops.length - 1)}
        aria-valuenow={Math.max(0, index)}
        aria-valuetext={ariaValueText}
        aria-disabled={disabled}
        onPointerDown={(event) => {
          if (disabled || event.button !== 0) return;
          event.preventDefault();
          event.currentTarget.focus();
          event.currentTarget.setPointerCapture(event.pointerId);
          draggingPointer.current = event.pointerId;
          draggingRef.current = true;
          hasDraggedRef.current = false;
          pointerDownXRef.current = event.clientX;
          captureDragBounds(event.currentTarget);
          setDragging(true);
          handlePointerUpdate(event);
        }}
        onPointerMove={(event) => {
          if (disabled) return;
          if (draggingPointer.current === event.pointerId) {
            if (!hasDraggedRef.current && Math.abs(event.clientX - pointerDownXRef.current) >= 2) {
              hasDraggedRef.current = true;
            }
            handlePointerUpdate(event);
          } else {
            wakeRef.current?.();
          }
        }}
        onPointerUp={(event) => {
          if (draggingPointer.current !== event.pointerId) return;
          draggingPointer.current = null;
          commit();
        }}
        onPointerCancel={() => {
          draggingPointer.current = null;
          cancel();
        }}
        onLostPointerCapture={() => {
          if (draggingPointer.current !== null) {
            draggingPointer.current = null;
            cancel();
          }
        }}
        onKeyDown={(event) => {
          if (disabled || isImeKeyboardEvent(event)) return;
          const current = pendingIndex.current ?? index;
          let next: number;
          switch (event.key) {
            case "ArrowRight":
            case "ArrowUp":
            case "PageUp":
              next = current + 1;
              break;
            case "ArrowLeft":
            case "ArrowDown":
            case "PageDown":
              next = current < 0 ? 0 : current - 1;
              break;
            case "Home":
              next = 0;
              break;
            case "End":
              next = stops.length - 1;
              break;
            case "Escape":
              cancel();
              return;
            default:
              return;
          }
          event.preventDefault();
          event.stopPropagation();
          const clampedNext = Math.max(0, Math.min(stops.length - 1, next));
          targetFracRef.current = computeReasoningTrackMetrics(clampedNext, stops.length).energy;
          previewStep(clampedNext);
        }}
        onKeyUp={(event) => {
          if (isImeKeyboardEvent(event)) return;
          if (
            [
              "ArrowRight",
              "ArrowUp",
              "ArrowLeft",
              "ArrowDown",
              "PageUp",
              "PageDown",
              "Home",
              "End",
            ].includes(event.key)
          ) {
            event.stopPropagation();
            commit();
          }
        }}
        onBlur={() => {
          draggingPointer.current = null;
          if (pendingIndex.current !== null) commit();
          else {
            draggingRef.current = false;
            hasDraggedRef.current = false;
            dragBoundsRef.current = null;
            overdragTargetRef.current = 0;
            setDragging(false);
          }
        }}
      >
        <div
          ref={fillRef}
          className="composer-reasoning-slider__fill"
          aria-hidden="true"
        >
          <canvas ref={canvasRef} className="composer-reasoning-slider__canvas" />
        </div>

        <div ref={dotsRef} className="composer-reasoning-slider__dots" aria-hidden="true">
          {stops.map((stop, stopIndex) => {
            const frac = stops.length > 1 ? stopIndex / (stops.length - 1) : 1;
            return (
              <span
                key={stop.value}
                className="composer-reasoning-slider__dot"
                style={{ left: `calc(13px + (100% - 26px) * ${frac.toFixed(4)})` }}
              />
            );
          })}
        </div>

        <div
          ref={thumbRef}
          className="composer-reasoning-slider__thumb"
          aria-hidden="true"
        />
      </div>
    </div>
  );
}

/** Compact popover reasoning effort slider backed by the locked dokod R03 + M2 + C02 + S01 spec. */
export function ReasoningDialPicker({
  value,
  choices,
  known,
  defaultValue,
  modelLabel,
  loading,
  disabled,
  ariaLabel,
  defaultLabel,
  unsupportedTitle,
  loadingText,
  emptyKnownText,
  emptyUnknownText,
  triggerClassName,
  wrapperClassName,
  align = "start",
  onOpen,
  onSelect,
}: {
  value: string;
  choices: readonly ComposerChoice[];
  known: boolean;
  defaultValue?: string;
  modelLabel?: string;
  loading?: boolean;
  disabled?: boolean;
  ariaLabel: string;
  defaultLabel: string;
  unsupportedTitle: string;
  loadingText: string;
  emptyKnownText: string;
  emptyUnknownText: string;
  triggerClassName?: string;
  wrapperClassName?: string;
  align?: "start" | "center" | "end";
  onOpen?(): void;
  onSelect(value: string): void;
}) {
  const { t } = useDokodI18n();
  const [open, setOpen] = useState(false);
  const nonEmptyChoices = choices.filter((choice) => choice.value !== "");
  const hasValue = value.trim().length > 0;
  const label = resolveReasoningEffortLabel(value, nonEmptyChoices, defaultLabel);
  const unsupported = known && !nonEmptyChoices.length && !hasValue;

  return (
    <Popover
      open={open}
      onOpenChange={(nextOpen) => {
        setOpen(nextOpen);
        if (nextOpen) onOpen?.();
      }}
    >
      <OverflowTooltip
        label={unsupported ? unsupportedTitle : label}
        side="top"
        disabled={open}
        targetSelector=".truncate"
        alwaysShow={unsupported}
      >
        <span className={wrapperClassName ? `inline-flex min-w-0 ${wrapperClassName}` : "inline-flex min-w-0"}>
          <PopoverTrigger asChild disabled={disabled || unsupported}>
            <button
              type="button"
              className={triggerClassName}
              aria-label={ariaLabel}
            >
              <span className="min-w-0 truncate">{label}</span>
              <ChevronDownIcon aria-hidden className="size-3.5 shrink-0 opacity-60" />
            </button>
          </PopoverTrigger>
        </span>
      </OverflowTooltip>
      <PopoverContent
        align={align}
        collisionPadding={16}
        className="w-[288px] max-w-[calc(100vw-32px)] p-3"
      >
        {nonEmptyChoices.length ? (
          <ComposerReasoningSlider
            value={value}
            choices={nonEmptyChoices}
            defaultValue={defaultValue}
            modelLabel={modelLabel}
            disabled={disabled || !known || loading}
            onChange={onSelect}
          />
        ) : loading ? (
          <p
            role="status"
            className="m-0 px-1 py-1 type-meta text-[var(--text-tertiary)]"
          >
            {loadingText}
          </p>
        ) : (
          <div className="flex flex-col gap-2 px-1 py-1">
            <p role="status" className="m-0 type-meta text-[var(--text-tertiary)]">
              {known ? emptyKnownText : emptyUnknownText}
            </p>
            {hasValue ? (
              <div className="flex items-center justify-between gap-2">
                <span className="truncate type-meta text-[var(--text-secondary)]">
                  {label}
                </span>
                <button
                  type="button"
                  disabled={disabled}
                  className="cursor-pointer rounded-full border border-[var(--border-weak)] px-2.5 py-1 type-meta text-[var(--text-secondary)] hover:bg-[var(--transparency-block)] disabled:opacity-45"
                  onClick={() => {
                    onSelect("");
                    setOpen(false);
                  }}
                >
                  {t("common.chat.reasoningDial.followModel")}
                </button>
              </div>
            ) : null}
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
