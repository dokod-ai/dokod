import { useCallback, useEffect, useId, useMemo, useRef, useState, type JSX, type MouseEvent } from "react";
import { RollingText } from "@dokod/ui-system/components/rolling-number";
import { OverflowTooltip } from "@dokod/ui-system/components/tooltip";
import { ConfirmRetry } from "../ConfirmRetry";
import { useActionPreview } from "../actionPreview";
import { previewInComposer } from "./composerPreview";
import { MessageActionTooltip } from "./MessageActionTooltip";
import { bootstrapArtifactIconUrls } from "@dokod/ui-system/icons/icon-assets";
import {
  ChevronDownIcon,
  CloseIcon,
  EditIcon,
  RecentLinedIcon,
  WarningLinedIcon,
} from "@dokod/ui-system/icons/system-icons";
import { resolveDriveFileIconKey } from "../../modules/drive/contract";
import { AgentMessageMarkdown } from "./ChatMarkdown";
import type { AgentQueuedPrompt, AgentQueuedPromptPanelProps } from "./promptTypes";

const QUEUE_VISIBLE_ROWS = 3;
/** Long enough to absorb a double-click on the same spot without lingering. */
const REMOVED_SLOT_HOLD_MS = 1200;

interface RemovedQueueSlot {
  readonly id: string;
  readonly height: number;
  readonly precedingIds: ReadonlySet<string>;
  readonly followingIds: ReadonlySet<string>;
}

type QueueDisplayEntry =
  | { readonly kind: "live"; readonly prompt: AgentQueuedPrompt }
  | { readonly kind: "removed"; readonly slot: RemovedQueueSlot };

function mergeRemovedSlots(
  prompts: readonly AgentQueuedPrompt[],
  slots: readonly RemovedQueueSlot[],
): readonly QueueDisplayEntry[] {
  const liveIds = new Set(prompts.map((item) => item.id));
  const remaining = slots.filter((slot) => !liveIds.has(slot.id));
  const entries: QueueDisplayEntry[] = prompts.map((prompt) => ({ kind: "live", prompt }));
  if (remaining.length === 0) return entries;
  const entryId = (entry: QueueDisplayEntry) => (entry.kind === "live" ? entry.prompt.id : entry.slot.id);
  while (remaining.length > 0) {
    let placed = false;
    for (let i = remaining.length - 1; i >= 0; i -= 1) {
      const slot = remaining[i]!;
      const beforeFollowing =
        slot.followingIds.size > 0
          ? entries.findIndex((entry) => slot.followingIds.has(entryId(entry)))
          : -1;
      if (beforeFollowing >= 0) {
        entries.splice(beforeFollowing, 0, { kind: "removed", slot });
        remaining.splice(i, 1);
        placed = true;
        break;
      }
      let afterPreceding = -1;
      if (slot.precedingIds.size > 0) {
        for (let j = entries.length - 1; j >= 0; j -= 1) {
          if (slot.precedingIds.has(entryId(entries[j]!))) {
            afterPreceding = j;
            break;
          }
        }
      }
      if (afterPreceding >= 0) {
        entries.splice(afterPreceding + 1, 0, { kind: "removed", slot });
        remaining.splice(i, 1);
        placed = true;
        break;
      }
    }
    if (placed) continue;
    const headIdx = remaining.findIndex(
      (candidate) => !remaining.some((other) => other !== candidate && candidate.precedingIds.has(other.id)),
    );
    const pick = headIdx >= 0 ? headIdx : 0;
    const [slot] = remaining.splice(pick, 1);
    entries.push({ kind: "removed", slot: slot! });
  }
  return entries;
}

/**
 * Queued messages sit at the end of the scrollable conversation timeline as
 * subdued pending user bubbles so they scroll with the transcript and stay
 * clearly distinct from sent messages.
 */
function QueuedPromptImage({
  src,
  fallbackSrc,
  attachmentId,
  name,
  onPreviewFailed,
  onOriginalError,
}: {
  src: string;
  fallbackSrc?: string;
  attachmentId?: string;
  name: string;
  onPreviewFailed?: (attachmentId: string) => void;
  onOriginalError?: (attachmentId: string) => void;
}): JSX.Element {
  const [failedSrc, setFailedSrc] = useState("");
  const retriedOriginalRef = useRef(false);
  const activeSrc = fallbackSrc && failedSrc === src ? fallbackSrc : src;
  return (
    <img
      src={activeSrc}
      alt={name}
      className="chat-queue-image"
      draggable={false}
      referrerPolicy="no-referrer"
      onLoad={() => {
        retriedOriginalRef.current = false;
      }}
      onError={() => {
        if (fallbackSrc && activeSrc !== fallbackSrc) {
          if (attachmentId) onPreviewFailed?.(attachmentId);
          setFailedSrc(src);
          return;
        }
        if (attachmentId && !retriedOriginalRef.current) {
          retriedOriginalRef.current = true;
          onOriginalError?.(attachmentId);
        }
      }}
    />
  );
}

/** Before the click, the message fades in the queue and its text shows where it returns to the draft. */
function QueuedPromptEditButton({
  prompt,
  label,
  disabled,
  onEdit,
}: {
  prompt: AgentQueuedPrompt;
  label: string;
  disabled: boolean;
  onEdit: () => void;
}): JSX.Element {
  const [previewing, setPreviewing] = useState(false);
  const preview = useActionPreview(
    disabled
      ? null
      : (trigger) => {
          const text =
            prompt.text.trim() ||
            [...prompt.images, ...(prompt.files ?? [])].map((attachment) => attachment.name).join(" ");
          const hide = text ? previewInComposer({ kind: "text", text }, trigger) : undefined;
          if (!hide) return undefined;
          const item = trigger.closest<HTMLElement>(".chat-queue-item");
          if (item) item.dataset.leaving = "true";
          setPreviewing(true);
          return () => {
            hide();
            if (item) delete item.dataset.leaving;
            setPreviewing(false);
          };
        },
  );
  return (
    <MessageActionTooltip label={label} hidden={previewing}>
      <button
        type="button"
        className="chat-queue-icon-button"
        aria-label={label}
        disabled={disabled}
        onClick={onEdit}
        {...preview}
      >
        <EditIcon size={13} aria-hidden="true" />
      </button>
    </MessageActionTooltip>
  );
}

export function AgentQueuedPromptPanel({
  identityKey,
  queuedPrompts,
  drainingQueuedPromptId,
  sendQueuedPromptDisabled = false,
  labels,
  onRetryQueuedPrompt,
  onRemoveQueuedPrompt,
  onEditQueuedPrompt,
  onRemovedNoticeChange,
  onQueuedImagePreviewFailed,
  onQueuedImageError,
  onPreviewQueuedFile,
  onLinkClick,
}: AgentQueuedPromptPanelProps): JSX.Element | null {
  const [showAll, setShowAll] = useState(false);
  const [removedSlots, setRemovedSlots] = useState<readonly RemovedQueueSlot[]>([]);
  const removedSlotsRef = useRef<readonly RemovedQueueSlot[]>([]);
  const clearTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onRemovedNoticeChangeRef = useRef(onRemovedNoticeChange);
  onRemovedNoticeChangeRef.current = onRemovedNoticeChange;
  const queueListId = useId();

  const clearRemovedSlots = useCallback(() => {
    if (clearTimerRef.current !== null) {
      clearTimeout(clearTimerRef.current);
      clearTimerRef.current = null;
    }
    if (removedSlotsRef.current.length > 0) {
      removedSlotsRef.current = [];
      setRemovedSlots([]);
      onRemovedNoticeChangeRef.current?.(false);
    }
  }, []);

  useEffect(() => {
    clearRemovedSlots();
  }, [clearRemovedSlots, identityKey]);

  useEffect(() => {
    return () => {
      if (clearTimerRef.current !== null) {
        clearTimeout(clearTimerRef.current);
        clearTimerRef.current = null;
      }
      onRemovedNoticeChangeRef.current?.(false);
    };
  }, []);

  const liveIdSet = useMemo(() => new Set(queuedPrompts.map((item) => item.id)), [queuedPrompts]);

  // If a removal rolls back on server error and the item reappears, drop its placeholder immediately.
  useEffect(() => {
    if (removedSlotsRef.current.length === 0) return;
    const stillRemoved = removedSlotsRef.current.filter((slot) => !liveIdSet.has(slot.id));
    if (stillRemoved.length === removedSlotsRef.current.length) return;
    removedSlotsRef.current = stillRemoved;
    setRemovedSlots(stillRemoved);
    if (stillRemoved.length === 0) {
      if (clearTimerRef.current !== null) {
        clearTimeout(clearTimerRef.current);
        clearTimerRef.current = null;
      }
      onRemovedNoticeChangeRef.current?.(false);
    }
  }, [liveIdSet]);

  const activeRemovedSlots = useMemo(
    () => removedSlots.filter((slot) => !liveIdSet.has(slot.id)),
    [liveIdSet, removedSlots],
  );
  const mergedEntries = useMemo(
    () => mergeRemovedSlots(queuedPrompts, activeRemovedSlots),
    [activeRemovedSlots, queuedPrompts],
  );
  const mergedEntriesRef = useRef(mergedEntries);
  mergedEntriesRef.current = mergedEntries;

  const handleRemoveClick = useCallback(
    (queuedPrompt: AgentQueuedPrompt, event: MouseEvent<HTMLButtonElement>) => {
      if (removedSlotsRef.current.some((slot) => slot.id === queuedPrompt.id)) {
        return;
      }
      const itemEl = event.currentTarget.closest<HTMLElement>(".chat-queue-item");
      const height = itemEl ? itemEl.getBoundingClientRect().height : 0;
      const orderedIds = mergedEntriesRef.current.map((entry) =>
        entry.kind === "live" ? entry.prompt.id : entry.slot.id,
      );
      const index = orderedIds.indexOf(queuedPrompt.id);
      const slot: RemovedQueueSlot = {
        id: queuedPrompt.id,
        height,
        precedingIds: new Set(index > 0 ? orderedIds.slice(0, index) : []),
        followingIds: new Set(index >= 0 ? orderedIds.slice(index + 1) : []),
      };
      const nextSlots = [...removedSlotsRef.current, slot];
      removedSlotsRef.current = nextSlots;
      setRemovedSlots(nextSlots);
      onRemovedNoticeChangeRef.current?.(true);
      if (clearTimerRef.current !== null) {
        clearTimeout(clearTimerRef.current);
      }
      clearTimerRef.current = setTimeout(() => {
        clearTimerRef.current = null;
        removedSlotsRef.current = [];
        setRemovedSlots([]);
        onRemovedNoticeChangeRef.current?.(false);
      }, REMOVED_SLOT_HOLD_MS);
      onRemoveQueuedPrompt(queuedPrompt.id);
    },
    [onRemoveQueuedPrompt],
  );

  const livePositionById = useMemo(
    () => new Map(queuedPrompts.map((item, idx) => [item.id, idx + 1])),
    [queuedPrompts],
  );

  if (queuedPrompts.length === 0 && activeRemovedSlots.length === 0) {
    return null;
  }

  const collapsible = mergedEntries.length > QUEUE_VISIBLE_ROWS;
  const visibleEntries =
    collapsible && !showAll
      ? mergedEntries.slice(0, QUEUE_VISIBLE_ROWS - 1)
      : mergedEntries;

  return (
    <section
      className="chat-queue-timeline"
      aria-label={labels.queuedLabel}
      data-thread-queue="true"
    >
      <span className="chat-queue-sr-only" aria-live="polite">
        {queuedPrompts.length} {labels.queuedLabel}
      </span>
      <ol className="chat-queue-list" id={queueListId}>
          {visibleEntries.map((entry) => {
            if (entry.kind === "removed") {
              return (
                <li
                  key={entry.slot.id}
                  role="none"
                  className="chat-queue-item chat-queue-item--removed"
                  data-queue-removed="true"
                  style={entry.slot.height > 0 ? { height: entry.slot.height } : undefined}
                >
                  <span className="chat-queue-removed-badge" role="status">
                    {labels.removedQueuedPrompt ?? labels.deleteQueuedPrompt}
                  </span>
                </li>
              );
            }
            const queuedPrompt = entry.prompt;
            const isDraining =
              queuedPrompt.busy || queuedPrompt.id === drainingQueuedPromptId;
            const hasFailure = Boolean(queuedPrompt.failureDetail);
            return (
              <li
                key={queuedPrompt.id}
                className="chat-queue-item"
                aria-posinset={livePositionById.get(queuedPrompt.id)}
                aria-setsize={queuedPrompts.length}
                data-draining={isDraining ? "true" : "false"}
                data-failed={hasFailure ? "true" : undefined}
              >
                <div className="chat-queue-bubble">
                  {queuedPrompt.images.length > 0 ? (
                    <div className="chat-queue-images">
                      {queuedPrompt.images.map((image, index) => (
                        <QueuedPromptImage
                          key={image.attachmentId || `${image.src}:${index}`}
                          src={image.src}
                          fallbackSrc={image.fallbackSrc}
                          attachmentId={image.attachmentId}
                          name={image.name}
                          onPreviewFailed={onQueuedImagePreviewFailed}
                          onOriginalError={onQueuedImageError}
                        />
                      ))}
                    </div>
                  ) : null}
                  {queuedPrompt.files && queuedPrompt.files.length > 0 ? (
                    <div className="chat-queue-files">
                      {queuedPrompt.files.map((file, index) => {
                        const iconKey = resolveDriveFileIconKey(file.name, file.mimeType);
                        const canPreview = Boolean(file.attachmentId && onPreviewQueuedFile);
                        const chipBody = (
                          <>
                            <img
                              alt=""
                              draggable={false}
                              src={bootstrapArtifactIconUrls[iconKey]}
                              className="chat-queue-file-chip__icon"
                            />
                            <span className="chat-queue-file-chip__name">{file.name}</span>
                          </>
                        );
                        return (
                          <OverflowTooltip
                            key={file.attachmentId || `${file.name}:${index}`}
                            label={file.name}
                            targetSelector=".chat-queue-file-chip__name"
                          >
                            {canPreview ? (
                              <button
                                type="button"
                                className="chat-queue-file-chip chat-queue-file-chip--interactive"
                                onClick={(event) => onPreviewQueuedFile?.(file, event.currentTarget)}
                              >
                                {chipBody}
                              </button>
                            ) : (
                              <span className="chat-queue-file-chip">{chipBody}</span>
                            )}
                          </OverflowTooltip>
                        );
                      })}
                    </div>
                  ) : null}
                  {queuedPrompt.text ? (
                    <AgentMessageMarkdown
                      content={queuedPrompt.text}
                      plainFormatting
                      className="chat-queue-markdown"
                      onLinkClick={onLinkClick}
                    />
                  ) : null}
                </div>
                <div className="chat-queue-actions">
                  {hasFailure ? (
                    <span
                      className="chat-queue-status"
                      data-tone="error"
                      role="alert"
                    >
                      <WarningLinedIcon size={12} aria-hidden="true" />
                      <span>{queuedPrompt.failureDetail}</span>
                    </span>
                  ) : (
                    <span className="chat-queue-status">
                      <RecentLinedIcon size={12} aria-hidden="true" />
                      <span>{queuedPrompt.statusLabel || labels.queuedLabel}</span>
                    </span>
                  )}
                  <div className="chat-queue-controls">
                    {onRetryQueuedPrompt && queuedPrompt.canRetry ? (
                      <ConfirmRetry
                        disabled={isDraining || sendQueuedPromptDisabled}
                        onRetry={() => onRetryQueuedPrompt(queuedPrompt.id)}
                        triggerTooltip={queuedPrompt.failureDetail}
                        trigger={
                          <button
                            type="button"
                            className="chat-queue-send-button"
                            disabled={isDraining || sendQueuedPromptDisabled}
                          >
                            <span>{labels.retryQueuedPrompt}</span>
                          </button>
                        }
                      />
                    ) : null}
                    {queuedPrompt.canEdit ? (
                      <QueuedPromptEditButton
                        prompt={queuedPrompt}
                        label={labels.editQueuedPrompt}
                        disabled={isDraining}
                        onEdit={() => onEditQueuedPrompt(queuedPrompt.id)}
                      />
                    ) : null}
                    {queuedPrompt.canCancel ? (
                      <MessageActionTooltip label={labels.deleteQueuedPrompt}>
                        <button
                          type="button"
                          className="chat-queue-icon-button"
                          aria-label={labels.deleteQueuedPrompt}
                          disabled={isDraining}
                          onClick={(event) => handleRemoveClick(queuedPrompt, event)}
                        >
                          <CloseIcon size={13} aria-hidden="true" />
                        </button>
                      </MessageActionTooltip>
                    ) : null}
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
      {collapsible ? (
        <button
          type="button"
          className="chat-queue-toggle"
          aria-expanded={showAll}
          aria-controls={queueListId}
          onPointerDown={(event) => event.preventDefault()}
          onClick={() => setShowAll((value) => !value)}
        >
          <span>
            {showAll ? (
              labels.showFewerQueued ?? labels.queuedLabel
            ) : (
              <RollingText
                identityKey={identityKey}
                text={
                  labels.showAllQueued?.(queuedPrompts.length) ??
                  `${labels.queuedLabel} (${queuedPrompts.length})`
                }
              />
            )}
          </span>
          <ChevronDownIcon
            size={13}
            aria-hidden="true"
            className="chat-queue-toggle-icon"
            data-expanded={showAll ? "true" : "false"}
          />
        </button>
      ) : null}
    </section>
  );
}
