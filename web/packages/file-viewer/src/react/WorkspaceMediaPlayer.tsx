import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type Ref,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import {
  Container,
  Controls,
  FullscreenButton,
  MuteButton,
  PiPButton,
  PlayButton,
  Time,
  TimeSlider,
  VolumeSlider,
  useComposedRefs,
  useContainer,
  usePlaybackRateOptions,
} from "@videojs/react";
import { Audio, AudioPlayer } from "@videojs/react/audio";
import {
  Video,
  VideoPlayer,
  usePlayer as useVideoPlayer,
} from "@videojs/react/video";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@dokod/ui-system/components/dropdown-menu";
import { QuickTooltip } from "@dokod/ui-system/components/tooltip";
import {
  DownloadIcon,
  MaximizeIcon,
  MoreHorizontalIcon,
  PauseIcon,
  PictureInPictureIcon,
  PlayIcon,
  RestoreIcon,
  VolumeOffIcon,
  VolumeOnIcon,
} from "@dokod/ui-system/icons/system-icons";
import { GaugeLinedIcon } from "@dokod/ui-system/icons/linear-icons";
import {
  computeDocumentPipWindowSize,
  getDocumentPictureInPictureApi,
  isDocumentPictureInPictureSupported,
  syncDocumentPipWindowDocument,
} from "../core/documentPictureInPicture.ts";
import { attachHiddenMediaPauseGuard } from "./mediaVisibilityPause.ts";

const PLAYBACK_RATES = [0.5, 0.75, 1, 1.25, 1.5, 2] as const;

export interface WorkspaceFileViewerMediaLabels {
  readonly play: string;
  readonly pause: string;
  readonly mute: string;
  readonly unmute: string;
  readonly volume: string;
  readonly seek: string;
  readonly enterFullscreen: string;
  readonly exitFullscreen: string;
  readonly enterPictureInPicture: string;
  readonly exitPictureInPicture: string;
  readonly playingInPictureInPicture: string;
  readonly moreOptions: string;
  readonly playbackSpeed: string;
  readonly playbackSpeedNormal: string;
  readonly download: string;
}

export const DEFAULT_MEDIA_LABELS: WorkspaceFileViewerMediaLabels = {
  play: "Play",
  pause: "Pause",
  mute: "Mute",
  unmute: "Unmute",
  volume: "Volume",
  seek: "Seek",
  enterFullscreen: "Fullscreen",
  exitFullscreen: "Exit fullscreen",
  enterPictureInPicture: "Picture in Picture",
  exitPictureInPicture: "Exit Picture in Picture",
  playingInPictureInPicture: "Playing in picture-in-picture",
  moreOptions: "More options",
  playbackSpeed: "Playback speed",
  playbackSpeedNormal: "Normal",
  download: "Download",
};

export interface WorkspaceMediaPlayerProps {
  readonly kind: "video" | "audio";
  readonly src: string;
  readonly fileName?: string;
  readonly controls?: boolean;
  /** When false (e.g. inside a collapsed keep-alive sidebar), playback is immediately paused. */
  readonly visible?: boolean;
  readonly labels?: WorkspaceFileViewerMediaLabels;
  readonly className?: string;
  readonly mediaClassName?: string;
  readonly style?: CSSProperties;
  readonly width?: number;
  readonly height?: number;
  readonly "data-known-size"?: string;
  readonly mediaRef?: Ref<HTMLVideoElement | HTMLAudioElement>;
  readonly onCanPlay?: () => void;
  readonly onLoadedMetadata?: (element: HTMLVideoElement | HTMLAudioElement) => void;
  readonly onLoadedData?: (element: HTMLVideoElement | HTMLAudioElement) => void;
  readonly onError?: () => void;
  readonly mediaMenuItems?: React.ReactNode;
  readonly onDownload?: () => void;
}

function PipPlaceholderOverlay({
  labels,
  onExit,
  onMouseEnter,
  onMouseLeave,
  withBottomControlsSpace = false,
}: {
  readonly labels: WorkspaceFileViewerMediaLabels;
  readonly onExit: () => void;
  readonly onMouseEnter?: () => void;
  readonly onMouseLeave?: () => void;
  readonly withBottomControlsSpace?: boolean;
}) {
  return (
    <div
      data-pip-overlay="true"
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      className={`absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-[var(--black-stationary)] px-4 ${
        withBottomControlsSpace ? "pb-10" : "py-4"
      } text-center text-white`}
    >
      <span
        aria-hidden="true"
        className="flex size-11 items-center justify-center rounded-full bg-white/10 text-white/90"
      >
        <PictureInPictureIcon size={20} />
      </span>
      <p className="max-w-xs text-sm font-medium text-white/90">
        {labels.playingInPictureInPicture}
      </p>
      <button
        type="button"
        aria-label={labels.exitPictureInPicture}
        onClick={onExit}
        className="inline-flex h-8 cursor-pointer items-center justify-center rounded-md border border-white/20 bg-white/10 px-3 text-xs font-medium text-white transition-colors hover:bg-white/20 focus-visible:outline-2 focus-visible:outline-white/70"
      >
        {labels.exitPictureInPicture}
      </button>
    </div>
  );
}

function MediaMoreMenu({
  labels,
  showPip = false,
  isFullscreen = false,
  isDocumentPip = false,
  useDocumentPip = false,
  isNativePip = false,
  onToggleDocumentPip,
  mediaMenuItems,
  onDownload,
  open,
  onOpenChange,
  variant = "dark",
}: {
  readonly labels: WorkspaceFileViewerMediaLabels;
  readonly showPip?: boolean;
  readonly isFullscreen?: boolean;
  readonly isDocumentPip?: boolean;
  readonly useDocumentPip?: boolean;
  readonly isNativePip?: boolean;
  readonly onToggleDocumentPip?: () => void;
  readonly mediaMenuItems?: React.ReactNode;
  readonly onDownload?: () => void;
  readonly open?: boolean;
  readonly onOpenChange?: (open: boolean) => void;
  readonly variant?: "dark" | "surface";
}) {
  const container = useContainer();
  const portalContainer = isFullscreen || isDocumentPip ? container : undefined;
  const playbackRateOptions = usePlaybackRateOptions({
    label: labels.playbackSpeed,
    formatRate: (rate) =>
      rate === 1 ? labels.playbackSpeedNormal : `${rate}x`,
  });

  const buttonClass =
    variant === "dark"
      ? "inline-flex size-8 shrink-0 items-center justify-center rounded-md text-white/90 transition-colors hover:bg-white/15 hover:text-white focus-visible:outline-2 focus-visible:outline-white/70"
      : "inline-flex size-8 shrink-0 items-center justify-center rounded-md text-[var(--text-secondary)] transition-colors hover:bg-[var(--background-hover)] hover:text-[var(--text-primary)] focus-visible:outline-2 focus-visible:outline-[var(--border-focus)]";

  return (
    <DropdownMenu open={open} onOpenChange={onOpenChange}>
      <QuickTooltip label={labels.moreOptions} portalContainer={portalContainer}>
        {/* The player focuses its container on pointer-up, dismissing the portaled menu. */}
        <DropdownMenuTrigger asChild onPointerUp={(event) => event.stopPropagation()}>
          <button
            type="button"
            className={buttonClass}
            aria-label={labels.moreOptions}
          >
            <MoreHorizontalIcon size={16} />
          </button>
        </DropdownMenuTrigger>
      </QuickTooltip>
      <DropdownMenuContent
        align="end"
        className="w-max min-w-[180px]"
        side="top"
        sideOffset={8}
        onPointerUp={(event) => event.stopPropagation()}
        portalContainer={portalContainer}
      >
        {playbackRateOptions ? (
          <DropdownMenuSub>
            <DropdownMenuSubTrigger className="whitespace-nowrap">
              <GaugeLinedIcon size={15} />
              <span className="whitespace-nowrap">{labels.playbackSpeed}</span>
              <span className="ml-auto pl-3 whitespace-nowrap text-xs text-[var(--text-tertiary)]">
                {playbackRateOptions.selectedLabel}
              </span>
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent
              mobileNavigation={{
                title: labels.playbackSpeed,
                backLabel: labels.moreOptions,
              }}
            >
              <DropdownMenuRadioGroup
                value={playbackRateOptions.value}
                onValueChange={(value) => playbackRateOptions.setValue(value)}
              >
                {playbackRateOptions.options.map((option) => (
                  <DropdownMenuRadioItem
                    key={option.value}
                    value={option.value}
                  >
                    {option.label}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        ) : null}

        {showPip ? (
          useDocumentPip && !isNativePip && onToggleDocumentPip ? (
            <DropdownMenuItem
              aria-label={
                isDocumentPip
                  ? labels.exitPictureInPicture
                  : labels.enterPictureInPicture
              }
              className="whitespace-nowrap"
              onSelect={onToggleDocumentPip}
            >
              <PictureInPictureIcon size={15} />
              <span>
                {isDocumentPip
                  ? labels.exitPictureInPicture
                  : labels.enterPictureInPicture}
              </span>
            </DropdownMenuItem>
          ) : (
            <PiPButton
              render={(pipProps, pipState) => (
                <DropdownMenuItem
                  asChild
                  disabled={Boolean(pipProps["aria-disabled"])}
                >
                  <button
                    {...pipProps}
                    type="button"
                    aria-label={
                      pipState.pip
                        ? labels.exitPictureInPicture
                        : labels.enterPictureInPicture
                    }
                    className="w-full whitespace-nowrap text-left"
                  >
                    <PictureInPictureIcon size={15} />
                    <span>
                      {pipState.pip
                        ? labels.exitPictureInPicture
                        : labels.enterPictureInPicture}
                    </span>
                  </button>
                </DropdownMenuItem>
              )}
            />
          )
        ) : null}

        {onDownload ? (
          <DropdownMenuItem className="whitespace-nowrap" onSelect={onDownload}>
            <DownloadIcon size={15} />
            <span>{labels.download}</span>
          </DropdownMenuItem>
        ) : null}
        {mediaMenuItems}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function VideoControlsOverlay({
  labels,
  mediaMenuItems,
  onDownload,
  isDocumentPip,
  useDocumentPip,
  onToggleDocumentPip,
  onExitDocumentPip,
}: {
  readonly labels: WorkspaceFileViewerMediaLabels;
  readonly mediaMenuItems?: React.ReactNode;
  readonly onDownload?: () => void;
  readonly isDocumentPip: boolean;
  readonly useDocumentPip: boolean;
  readonly onToggleDocumentPip: () => void;
  readonly onExitDocumentPip: () => void;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [hovered, setHovered] = useState(false);
  const container = useContainer();

  useEffect(() => {
    setMenuOpen(false);
    setHovered(false);
  }, [isDocumentPip]);
  const player = useVideoPlayer((state) => ({
    paused: state.paused,
    started: state.started,
    waiting: state.waiting,
    fullscreen: Boolean(state.isFullscreen),
    pip: Boolean(state.isPictureInPicture),
    controlsVisible: state.controlsVisible,
    play: state.play,
    pause: state.pause,
    exitPictureInPicture: state.exitPictureInPicture,
  }));

  const isNativePip = player.pip && !isDocumentPip;
  const portalContainer =
    player.fullscreen || isDocumentPip ? container : undefined;

  const showControls =
    menuOpen || hovered || player.paused || player.controlsVisible;

  const handleSurfaceClick = useCallback(() => {
    if (player.paused) {
      void player.play();
    } else {
      void player.pause();
    }
  }, [player]);

  const handleExitNativePictureInPicture = useCallback(() => {
    void player.exitPictureInPicture().catch(() => undefined);
  }, [player]);

  return (
    <>
      {isNativePip ? (
        <PipPlaceholderOverlay
          labels={labels}
          onExit={handleExitNativePictureInPicture}
          onMouseEnter={() => setHovered(true)}
          onMouseLeave={() => setHovered(false)}
          withBottomControlsSpace
        />
      ) : (
        <>
          <button
            type="button"
            aria-label={player.paused ? labels.play : labels.pause}
            onClick={handleSurfaceClick}
            onMouseEnter={() => setHovered(true)}
            onMouseLeave={() => setHovered(false)}
            className="absolute inset-0 z-10 flex cursor-pointer items-center justify-center bg-transparent focus:outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-white/70"
          >
            {player.paused && !player.waiting ? (
              <span className="flex size-12 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur-sm transition-transform hover:scale-105">
                <PlayIcon size={22} />
              </span>
            ) : null}
          </button>

          {player.waiting ? (
            <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center">
              <span className="size-9 animate-spin rounded-full border-2 border-white/30 border-t-white" />
            </div>
          ) : null}
        </>
      )}

      <Controls.Root visibility="always">
        <Controls.Content
          onMouseEnter={() => setHovered(true)}
          onMouseLeave={() => setHovered(false)}
          className={`absolute inset-x-0 bottom-0 z-20 flex flex-col gap-1.5 bg-gradient-to-t from-black/80 via-black/45 to-transparent px-3 pt-6 pb-2.5 text-white transition-opacity duration-150 ${
            showControls
              ? "pointer-events-auto opacity-100"
              : "pointer-events-none opacity-0"
          }`}
        >
        <TimeSlider.Root
          aria-label={labels.seek}
          className="group/slider relative flex h-4 w-full cursor-pointer touch-none items-center select-none"
        >
          <TimeSlider.Track className="relative h-1 w-full overflow-hidden rounded-full bg-white/25 transition-[height] group-hover/slider:h-1.5">
            <TimeSlider.Buffer
              className="absolute inset-y-0 left-0 rounded-full bg-white/35"
              style={{ width: "var(--media-slider-buffer, 0%)" }}
            />
            <TimeSlider.Fill
              className="absolute inset-y-0 left-0 rounded-full bg-white"
              style={{ width: "var(--media-slider-fill, 0%)" }}
            />
          </TimeSlider.Track>
          <TimeSlider.Thumb
            className="pointer-events-none absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white opacity-0 shadow transition-opacity group-hover/slider:opacity-100"
            style={{ left: "var(--media-slider-fill, 0%)" }}
          />
        </TimeSlider.Root>

        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1">
            <PlayButton
              render={(props, state) => (
                <QuickTooltip
                  label={state.paused ? labels.play : labels.pause}
                  portalContainer={portalContainer}
                >
                  <button
                    {...props}
                    type="button"
                    aria-label={state.paused ? labels.play : labels.pause}
                    className="inline-flex size-8 shrink-0 items-center justify-center rounded-md text-white/90 transition-colors hover:bg-white/15 hover:text-white focus-visible:outline-2 focus-visible:outline-white/70"
                  >
                    {state.paused ? (
                      <PlayIcon size={16} />
                    ) : (
                      <PauseIcon size={16} />
                    )}
                  </button>
                </QuickTooltip>
              )}
            />

            <div className="group/vol flex items-center gap-1">
              <MuteButton
                render={(props, state) => (
                  <QuickTooltip
                    label={state.muted ? labels.unmute : labels.mute}
                    portalContainer={portalContainer}
                  >
                    <button
                      {...props}
                      type="button"
                      aria-label={state.muted ? labels.unmute : labels.mute}
                      className="inline-flex size-8 shrink-0 items-center justify-center rounded-md text-white/90 transition-colors hover:bg-white/15 hover:text-white focus-visible:outline-2 focus-visible:outline-white/70"
                    >
                      {state.muted ? (
                        <VolumeOffIcon size={16} />
                      ) : (
                        <VolumeOnIcon size={16} />
                      )}
                    </button>
                  </QuickTooltip>
                )}
              />
              <VolumeSlider.Root
                aria-label={labels.volume}
                className="relative hidden w-16 cursor-pointer touch-none items-center py-2 select-none sm:flex"
              >
                <VolumeSlider.Track className="relative h-1 w-full overflow-hidden rounded-full bg-white/25">
                  <VolumeSlider.Fill
                    className="absolute inset-y-0 left-0 rounded-full bg-white"
                    style={{ width: "var(--media-slider-fill, 100%)" }}
                  />
                </VolumeSlider.Track>
                <VolumeSlider.Thumb
                  className="pointer-events-none absolute top-1/2 size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow"
                  style={{ left: "var(--media-slider-fill, 100%)" }}
                />
              </VolumeSlider.Root>
            </div>

            <Time.Group className="ml-1.5 flex items-center gap-1 font-mono text-xs tabular-nums text-white/85 select-none">
              <Time.Value type="current" />
              <Time.Separator className="text-white/55">/</Time.Separator>
              <Time.Value type="duration" className="text-white/70" />
            </Time.Group>
          </div>

          <div className="flex items-center gap-1">
            {isDocumentPip ? (
              <QuickTooltip
                label={labels.exitPictureInPicture}
                portalContainer={portalContainer}
              >
                <button
                  type="button"
                  aria-label={labels.exitPictureInPicture}
                  data-doc-pip-exit="true"
                  onClick={onExitDocumentPip}
                  className="inline-flex size-8 shrink-0 items-center justify-center rounded-md text-white/90 transition-colors hover:bg-white/15 hover:text-white focus-visible:outline-2 focus-visible:outline-white/70"
                >
                  <PictureInPictureIcon size={16} />
                </button>
              </QuickTooltip>
            ) : (
              <FullscreenButton
                render={(props, state) => (
                  <QuickTooltip
                    label={
                      state.fullscreen
                        ? labels.exitFullscreen
                        : labels.enterFullscreen
                    }
                    portalContainer={portalContainer}
                  >
                    <button
                      {...props}
                      type="button"
                      aria-label={
                        state.fullscreen
                          ? labels.exitFullscreen
                          : labels.enterFullscreen
                      }
                      className="inline-flex size-8 shrink-0 items-center justify-center rounded-md text-white/90 transition-colors hover:bg-white/15 hover:text-white focus-visible:outline-2 focus-visible:outline-white/70"
                    >
                      {state.fullscreen ? (
                        <RestoreIcon size={16} />
                      ) : (
                        <MaximizeIcon size={16} />
                      )}
                    </button>
                  </QuickTooltip>
                )}
              />
            )}

            <MediaMoreMenu
              labels={labels}
              showPip
              isFullscreen={player.fullscreen}
              isDocumentPip={isDocumentPip}
              useDocumentPip={useDocumentPip}
              isNativePip={isNativePip}
              onToggleDocumentPip={onToggleDocumentPip}
              mediaMenuItems={mediaMenuItems}
              onDownload={onDownload}
              open={menuOpen}
              onOpenChange={setMenuOpen}
              variant="dark"
            />
          </div>
        </div>
        </Controls.Content>
      </Controls.Root>
    </>
  );
}

function AudioControlsBar({
  labels,
  mediaMenuItems,
  onDownload,
}: {
  readonly labels: WorkspaceFileViewerMediaLabels;
  readonly mediaMenuItems?: React.ReactNode;
  readonly onDownload?: () => void;
}) {
  return (
    <Controls.Root visibility="always">
      <Controls.Content className="flex w-full items-center gap-2 rounded-[var(--radius-control)] border border-[var(--border-1)] bg-[var(--background-fronted)] px-2.5 py-2 text-[var(--text-primary)] shadow-sm">
      <PlayButton
        render={(props, state) => (
          <QuickTooltip label={state.paused ? labels.play : labels.pause}>
            <button
              {...props}
              type="button"
              aria-label={state.paused ? labels.play : labels.pause}
              className="inline-flex size-8 shrink-0 items-center justify-center rounded-md text-[var(--text-primary)] transition-colors hover:bg-[var(--background-hover)] focus-visible:outline-2 focus-visible:outline-[var(--border-focus)]"
            >
              {state.paused ? <PlayIcon size={16} /> : <PauseIcon size={16} />}
            </button>
          </QuickTooltip>
        )}
      />

      <Time.Group className="flex shrink-0 items-center gap-1 font-mono text-xs tabular-nums text-[var(--text-secondary)] select-none">
        <Time.Value type="current" />
        <Time.Separator className="text-[var(--text-tertiary)]">/</Time.Separator>
        <Time.Value type="duration" className="text-[var(--text-tertiary)]" />
      </Time.Group>

      <TimeSlider.Root
        aria-label={labels.seek}
        className="group/slider relative flex h-5 min-w-0 flex-1 cursor-pointer touch-none items-center select-none"
      >
        <TimeSlider.Track className="relative h-1.5 w-full overflow-hidden rounded-full bg-[var(--border-2)]">
          <TimeSlider.Buffer
            className="absolute inset-y-0 left-0 rounded-full bg-[var(--text-tertiary)]/30"
            style={{ width: "var(--media-slider-buffer, 0%)" }}
          />
          <TimeSlider.Fill
            className="absolute inset-y-0 left-0 rounded-full bg-[var(--text-primary)]"
            style={{ width: "var(--media-slider-fill, 0%)" }}
          />
        </TimeSlider.Track>
        <TimeSlider.Thumb
          className="pointer-events-none absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[var(--text-primary)] opacity-0 shadow transition-opacity group-hover/slider:opacity-100"
          style={{ left: "var(--media-slider-fill, 0%)" }}
        />
      </TimeSlider.Root>

      <MuteButton
        render={(props, state) => (
          <QuickTooltip label={state.muted ? labels.unmute : labels.mute}>
            <button
              {...props}
              type="button"
              aria-label={state.muted ? labels.unmute : labels.mute}
              className="inline-flex size-8 shrink-0 items-center justify-center rounded-md text-[var(--text-secondary)] transition-colors hover:bg-[var(--background-hover)] hover:text-[var(--text-primary)] focus-visible:outline-2 focus-visible:outline-[var(--border-focus)]"
            >
              {state.muted ? (
                <VolumeOffIcon size={16} />
              ) : (
                <VolumeOnIcon size={16} />
              )}
            </button>
          </QuickTooltip>
        )}
      />

      <MediaMoreMenu
        labels={labels}
        mediaMenuItems={mediaMenuItems}
        onDownload={onDownload}
        variant="surface"
      />
      </Controls.Content>
    </Controls.Root>
  );
}

function VideoPlayerSurface({
  className,
  dataKnownSize,
  style,
  composedRef,
  videoRef,
  visible,
  fileName,
  mediaClassName,
  height,
  src,
  width,
  callbacksRef,
  labels,
  mediaMenuItems,
  onDownload,
}: {
  readonly className?: string;
  readonly dataKnownSize?: string;
  readonly style?: CSSProperties;
  readonly composedRef: Ref<HTMLVideoElement>;
  readonly videoRef: RefObject<HTMLVideoElement | null>;
  readonly visible: boolean;
  readonly fileName?: string;
  readonly mediaClassName?: string;
  readonly height?: number;
  readonly src: string;
  readonly width?: number;
  readonly callbacksRef: RefObject<{
    onCanPlay?: () => void;
    onLoadedMetadata?: (element: HTMLVideoElement | HTMLAudioElement) => void;
    onLoadedData?: (element: HTMLVideoElement | HTMLAudioElement) => void;
    onError?: () => void;
  }>;
  readonly labels: WorkspaceFileViewerMediaLabels;
  readonly mediaMenuItems?: React.ReactNode;
  readonly onDownload?: () => void;
}) {
  const player = useVideoPlayer((state) => ({
    fullscreen: Boolean(state.isFullscreen),
    pip: Boolean(state.isPictureInPicture),
    exitFullscreen: state.exitFullscreen,
    requestPictureInPicture: state.requestPictureInPicture,
  }));

  const [playerHost] = useState<HTMLDivElement | null>(() => {
    if (typeof document === "undefined") return null;
    const host = document.createElement("div");
    host.className = "contents";
    return host;
  });
  const inlineSlotRef = useRef<HTMLDivElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const documentPipWindowRef = useRef<Window | null>(null);
  const openingDocumentPipRef = useRef(false);
  const pipCleanupRef = useRef<(() => void) | null>(null);
  const unmountedRef = useRef(false);
  const visibleRef = useRef(visible);
  visibleRef.current = visible;

  const [documentPipWindow, setDocumentPipWindow] = useState<Window | null>(
    null,
  );
  const [placeholderSize, setPlaceholderSize] = useState<{
    readonly width: number;
    readonly height: number;
  } | null>(null);

  const supportsDocumentPip = isDocumentPictureInPictureSupported();
  const isDocumentPip = documentPipWindow !== null;

  const restoreFromDocumentPip = useCallback(
    (closingWindow?: Window | null) => {
      const activeWin = documentPipWindowRef.current;
      if (!activeWin) return;
      if (closingWindow && activeWin !== closingWindow) return;

      documentPipWindowRef.current = null;
      pipCleanupRef.current?.();
      pipCleanupRef.current = null;

      const video = videoRef.current;
      const wasPlaying = Boolean(video && !video.paused && !video.ended);
      const savedTime = video?.currentTime;

      if (playerHost) {
        playerHost.className = "contents";
        const slot = inlineSlotRef.current;
        if (slot && playerHost.parentNode !== slot) {
          slot.appendChild(playerHost);
        }
      }

      if (video) {
        if (
          typeof savedTime === "number" &&
          Number.isFinite(savedTime) &&
          Math.abs(video.currentTime - savedTime) > 0.25
        ) {
          video.currentTime = savedTime;
        }
        if (!visibleRef.current) {
          if (!video.paused) {
            video.pause();
          }
        } else if (wasPlaying && video.paused) {
          void video.play().catch(() => undefined);
        }
      }

      if (!activeWin.closed) {
        try {
          activeWin.close();
        } catch {
          // Ignore close errors if the browser is already tearing down the PiP window.
        }
      }

      if (!unmountedRef.current) {
        setDocumentPipWindow(null);
        setPlaceholderSize(null);
      }
    },
    [playerHost, videoRef],
  );

  const enterDocumentPip = useCallback(async () => {
    if (openingDocumentPipRef.current || documentPipWindowRef.current) return;
    const docPip = getDocumentPictureInPictureApi();
    if (!docPip || !playerHost) return;

    const rect = containerRef.current?.getBoundingClientRect();
    const measuredSize =
      rect && rect.width > 0 && rect.height > 0
        ? { width: Math.round(rect.width), height: Math.round(rect.height) }
        : null;

    openingDocumentPipRef.current = true;
    try {
      if (player.fullscreen) {
        await player.exitFullscreen().catch(() => undefined);
      }
      const { width: pipWidth, height: pipHeight } =
        computeDocumentPipWindowSize(videoRef.current);
      const pipWin = await docPip.requestWindow({
        width: pipWidth,
        height: pipHeight,
      });

      if (unmountedRef.current) {
        if (!pipWin.closed) {
          try {
            pipWin.close();
          } catch {
            // Ignore close error on late resolution after unmount.
          }
        }
        return;
      }

      const cleanupStyles = syncDocumentPipWindowDocument(
        document,
        pipWin.document,
        { title: fileName || labels.enterPictureInPicture },
      );

      const video = videoRef.current;
      const wasPlaying = Boolean(video && !video.paused && !video.ended);
      const savedTime = video?.currentTime;

      playerHost.className = "flex h-full w-full items-center justify-center";
      pipWin.document.body.appendChild(playerHost);

      if (video) {
        if (
          typeof savedTime === "number" &&
          Number.isFinite(savedTime) &&
          Math.abs(video.currentTime - savedTime) > 0.25
        ) {
          video.currentTime = savedTime;
        }
        if (wasPlaying && video.paused) {
          void video.play().catch(() => undefined);
        }
      }

      const handlePipPageHide = () => {
        restoreFromDocumentPip(pipWin);
      };
      const handleOpenerPageHide = () => {
        restoreFromDocumentPip(pipWin);
      };
      pipWin.addEventListener("pagehide", handlePipPageHide);
      window.addEventListener("pagehide", handleOpenerPageHide);

      pipCleanupRef.current = () => {
        pipWin.removeEventListener("pagehide", handlePipPageHide);
        window.removeEventListener("pagehide", handleOpenerPageHide);
        cleanupStyles();
      };

      documentPipWindowRef.current = pipWin;
      setPlaceholderSize(measuredSize);
      setDocumentPipWindow(pipWin);
    } catch (error) {
      if (
        error &&
        typeof error === "object" &&
        "name" in error &&
        (error as { name?: string }).name === "NotSupportedError"
      ) {
        void player.requestPictureInPicture().catch(() => undefined);
      }
    } finally {
      openingDocumentPipRef.current = false;
    }
  }, [
    fileName,
    labels.enterPictureInPicture,
    player,
    playerHost,
    restoreFromDocumentPip,
    videoRef,
  ]);

  const exitDocumentPip = useCallback(() => {
    restoreFromDocumentPip();
  }, [restoreFromDocumentPip]);

  const toggleDocumentPip = useCallback(() => {
    if (documentPipWindowRef.current) {
      exitDocumentPip();
    } else {
      void enterDocumentPip();
    }
  }, [enterDocumentPip, exitDocumentPip]);

  // Mount the stable portal host into the inline slot synchronously when not in Document PiP.
  useLayoutEffect(() => {
    if (!playerHost || documentPipWindowRef.current) return;
    const slot = inlineSlotRef.current;
    playerHost.className = "contents";
    if (slot && playerHost.parentNode !== slot) {
      slot.appendChild(playerHost);
    }
  }, [playerHost, isDocumentPip]);

  // Keep the Document PiP window title aligned with file name / locale changes.
  useEffect(() => {
    if (!documentPipWindow || documentPipWindow.closed) return;
    documentPipWindow.document.title =
      fileName || labels.enterPictureInPicture;
  }, [documentPipWindow, fileName, labels.enterPictureInPicture]);

  // Prevent native Video PiP and Document PiP from conflicting if native PiP is triggered externally.
  useEffect(() => {
    if (player.pip && documentPipWindowRef.current) {
      restoreFromDocumentPip();
    }
  }, [player.pip, restoreFromDocumentPip]);

  // Tear down any open Document PiP window and listeners on unmount.
  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
      const activeWin = documentPipWindowRef.current;
      documentPipWindowRef.current = null;
      pipCleanupRef.current?.();
      pipCleanupRef.current = null;
      if (activeWin && !activeWin.closed) {
        try {
          activeWin.close();
        } catch {
          // Ignore close error on unmount.
        }
      }
      playerHost?.remove();
    };
  }, [playerHost]);

  const fillViewport = player.fullscreen || isDocumentPip;
  const playerContainer = (
    <Container
      ref={containerRef}
      className={`relative flex items-center justify-center overflow-hidden ${
        isDocumentPip
          ? "h-full w-full rounded-none bg-[var(--black-stationary)]"
          : player.fullscreen
            ? `rounded-none bg-[var(--black-stationary)] ${className ?? ""}`
            : `rounded-[var(--radius-control)] bg-[var(--transparency-block)] ${className ?? ""}`
      }`}
      data-doc-pip-active={isDocumentPip ? "true" : undefined}
      data-known-size={isDocumentPip ? undefined : dataKnownSize}
      data-media-player-root="true"
      style={isDocumentPip ? undefined : style}
    >
      <Video
        ref={composedRef}
        aria-label={fileName}
        className={
          fillViewport
            ? "h-full w-full object-contain outline-none"
            : (mediaClassName ??
              "max-h-full max-w-full object-contain outline-none")
        }
        disablePictureInPicture={isDocumentPip}
        height={height}
        playsInline
        preload="metadata"
        src={src}
        width={width}
        onCanPlay={() => callbacksRef.current.onCanPlay?.()}
        onError={() => callbacksRef.current.onError?.()}
        onLoadedData={(e) =>
          callbacksRef.current.onLoadedData?.(e.currentTarget)
        }
        onLoadedMetadata={(e) =>
          callbacksRef.current.onLoadedMetadata?.(e.currentTarget)
        }
      />
      <VideoControlsOverlay
        isDocumentPip={isDocumentPip}
        labels={labels}
        mediaMenuItems={mediaMenuItems}
        onDownload={onDownload}
        onExitDocumentPip={exitDocumentPip}
        onToggleDocumentPip={toggleDocumentPip}
        useDocumentPip={supportsDocumentPip}
      />
    </Container>
  );

  const placeholderStyle: CSSProperties | undefined = isDocumentPip
    ? placeholderSize
      ? {
          ...style,
          width: placeholderSize.width,
          height: placeholderSize.height,
        }
      : {
          ...style,
          minWidth: 260,
          minHeight: 180,
        }
    : undefined;

  return (
    <>
      <div
        ref={inlineSlotRef}
        className={isDocumentPip ? "hidden" : "contents"}
      />
      {isDocumentPip ? (
        <div
          className={`relative flex items-center justify-center overflow-hidden rounded-[var(--radius-control)] bg-[var(--black-stationary)] ${className ?? ""}`}
          data-known-size={dataKnownSize}
          data-media-player-root="true"
          style={placeholderStyle}
        >
          <PipPlaceholderOverlay
            labels={labels}
            onExit={exitDocumentPip}
          />
        </div>
      ) : null}
      {playerHost ? createPortal(playerContainer, playerHost) : playerContainer}
    </>
  );
}

export function WorkspaceMediaPlayer({
  kind,
  src,
  fileName,
  controls = true,
  visible = true,
  labels = DEFAULT_MEDIA_LABELS,
  className,
  mediaClassName,
  style,
  width,
  height,
  "data-known-size": dataKnownSize,
  mediaRef,
  onCanPlay,
  onLoadedMetadata,
  onLoadedData,
  onError,
  mediaMenuItems,
  onDownload,
}: WorkspaceMediaPlayerProps) {
  const internalMediaRef = useRef<HTMLVideoElement | HTMLAudioElement | null>(
    null,
  );
  const composedRef = useComposedRefs(
    internalMediaRef as Ref<HTMLVideoElement>,
    mediaRef as Ref<HTMLVideoElement>,
  );

  useEffect(
    () => attachHiddenMediaPauseGuard(internalMediaRef.current, visible),
    [controls, kind, src, visible],
  );

  // Keep latest callbacks in refs so media elements do not rebind listeners.
  const callbacksRef = useRef({
    onCanPlay,
    onLoadedMetadata,
    onLoadedData,
    onError,
  });
  callbacksRef.current = {
    onCanPlay,
    onLoadedMetadata,
    onLoadedData,
    onError,
  };

  if (kind === "audio") {
    if (!controls) {
      return (
        <audio
          ref={composedRef as Ref<HTMLAudioElement>}
          aria-label={fileName}
          className={mediaClassName ?? className}
          preload="metadata"
          src={src}
          onCanPlay={() => callbacksRef.current.onCanPlay?.()}
          onError={() => callbacksRef.current.onError?.()}
          onLoadedData={(e) =>
            callbacksRef.current.onLoadedData?.(e.currentTarget)
          }
          onLoadedMetadata={(e) =>
            callbacksRef.current.onLoadedMetadata?.(e.currentTarget)
          }
        />
      );
    }

    return (
      <AudioPlayer defaultPlaybackRates={PLAYBACK_RATES}>
        <Container
          className={className}
          data-media-player-root="true"
          style={style}
        >
          <Audio
            ref={composedRef as Ref<HTMLAudioElement>}
            aria-label={fileName}
            className="sr-only"
            preload="metadata"
            src={src}
            onCanPlay={() => callbacksRef.current.onCanPlay?.()}
            onError={() => callbacksRef.current.onError?.()}
            onLoadedData={(e) =>
              callbacksRef.current.onLoadedData?.(e.currentTarget)
            }
            onLoadedMetadata={(e) =>
              callbacksRef.current.onLoadedMetadata?.(e.currentTarget)
            }
          />
          <AudioControlsBar
            labels={labels}
            mediaMenuItems={mediaMenuItems}
            onDownload={onDownload}
          />
        </Container>
      </AudioPlayer>
    );
  }

  if (!controls) {
    return (
      <video
        ref={composedRef}
        aria-label={fileName}
        className={mediaClassName ?? className}
        data-known-size={dataKnownSize}
        height={height}
        playsInline
        preload="metadata"
        src={src}
        style={style}
        width={width}
        onCanPlay={() => callbacksRef.current.onCanPlay?.()}
        onError={() => callbacksRef.current.onError?.()}
        onLoadedData={(e) =>
          callbacksRef.current.onLoadedData?.(e.currentTarget)
        }
        onLoadedMetadata={(e) =>
          callbacksRef.current.onLoadedMetadata?.(e.currentTarget)
        }
      />
    );
  }

  return (
    <VideoPlayer defaultPlaybackRates={PLAYBACK_RATES}>
      <VideoPlayerSurface
        callbacksRef={callbacksRef}
        className={className}
        composedRef={composedRef}
        dataKnownSize={dataKnownSize}
        fileName={fileName}
        height={height}
        labels={labels}
        mediaClassName={mediaClassName}
        mediaMenuItems={mediaMenuItems}
        onDownload={onDownload}
        src={src}
        style={style}
        videoRef={internalMediaRef as RefObject<HTMLVideoElement | null>}
        visible={visible}
        width={width}
      />
    </VideoPlayer>
  );
}
