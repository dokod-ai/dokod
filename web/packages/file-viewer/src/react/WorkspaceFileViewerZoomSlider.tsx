import { Button } from "@dokod/ui-system/components/button";
import { RollingNumber } from "@dokod/ui-system/components/rolling-number";
import { QuickTooltip } from "@dokod/ui-system/components/tooltip";
import { Slider } from "./controls.tsx";

/** Visual zoom range shared by image and document viewers. */
export interface WorkspaceFileViewerZoomRange {
  readonly minScale: number;
  readonly maxScale: number;
}

/** Host-localized accessible names for the zoom slider. */
export interface WorkspaceFileViewerZoomLabels {
  readonly zoom: string;
  readonly reset: string;
}

const DEFAULT_ZOOM_LABELS: WorkspaceFileViewerZoomLabels = {
  zoom: "Zoom",
  reset: "Reset to 100%"
};

const SLIDER_STEPS = 400;
const ACTUAL_SIZE_SCALE = 1;

/**
 * Bottom-centred zoom slider for full previews. The track is logarithmic so
 * 100% stays near the middle even when the fit scale of a long image is a few
 * percent; the percentage resets to 100% when clicked.
 */
export function WorkspaceFileViewerZoomSlider({
  identityKey,
  labels = DEFAULT_ZOOM_LABELS,
  maxScale,
  minScale,
  onScaleChange,
  scale
}: WorkspaceFileViewerZoomRange & {
  readonly identityKey?: unknown;
  readonly labels?: WorkspaceFileViewerZoomLabels;
  readonly onScaleChange: (scale: number) => void;
  readonly scale: number;
}) {
  const min = Math.log(minScale);
  const max = Math.log(Math.max(maxScale, minScale));
  const step = max > min ? (max - min) / SLIDER_STEPS : 1;
  const canResetToActualSize =
    minScale <= ACTUAL_SIZE_SCALE && ACTUAL_SIZE_SCALE <= maxScale;
  return (
    <div
      className="absolute bottom-3 left-1/2 z-10 flex -translate-x-1/2 items-center gap-3 rounded-full border border-[var(--floating-edge)] bg-[var(--background-fronted)] py-1.5 pr-2 pl-4 shadow-[var(--shadow-panel)]"
      data-workspace-file-viewer-zoom-slider="true"
      onDoubleClick={(event) => event.stopPropagation()}
      onPointerDown={(event) => event.stopPropagation()}
    >
      <Slider
        aria-label={labels.zoom}
        className="w-40"
        disabled={max <= min}
        max={max}
        min={min}
        step={step}
        value={[clamp(Math.log(scale), min, max)]}
        onValueChange={([value]) => {
          if (value === undefined) return;
          onScaleChange(clamp(roundScale(Math.exp(value)), minScale, maxScale));
        }}
      />
      <QuickTooltip label={labels.reset} side="top">
        <Button variant="ghost"
          aria-label={labels.reset}
          className="min-w-12 rounded-[4px] text-center type-small leading-5 tabular-nums text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:cursor-default disabled:hover:text-[var(--text-secondary)]"
          disabled={!canResetToActualSize}
          type="button"
          onClick={() => onScaleChange(ACTUAL_SIZE_SCALE)}
        >
          <RollingNumber value={Math.round(scale * 100)} identityKey={identityKey} />%
        </Button>
      </QuickTooltip>
    </div>
  );
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/** Whole percentages keep the label, slider and renderer state in agreement. */
function roundScale(scale: number): number {
  return Math.round(scale * 100) / 100;
}
