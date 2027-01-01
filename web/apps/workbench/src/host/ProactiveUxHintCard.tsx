import {
  useEffect,
  useId,
  useLayoutEffect,
  useState,
} from "react";
import { BareIconButton } from "@dokod/ui-system/components/bare-icon-button";
import { Button } from "@dokod/ui-system/components/button";
import { StatusDot } from "@dokod/ui-system/components/status-dot";
import { LocalRuntimeLinedIcon } from "@dokod/ui-system/icons/runtime-location-icons";
import { CloseIcon } from "@dokod/ui-system/icons/system-icons";
import {
  AnimatePresence,
  DOKOD_EASE,
  motion,
  useReducedMotion,
} from "@dokod/ui-system/motion";
import { useDokodI18n } from "../i18n";
import { observeBottomControls } from "../shared/useBottomAnchorClearance";
import { ChannelsNavigationIcon } from "../shared/WorkbenchSurfaceIcons";
import {
  PROACTIVE_UX_HINT_TOPICS,
  type FloatingProactiveUxHintTopic,
} from "../shared/uxDiscoveryGuidance";
import { hasFloatingHintBlocker } from "./firstCloudAgentLocalWorkspaceHintState";
import "./proactiveUxHintCard.css";

const CARD_MAX_WIDTH_PX = 360;
const CARD_MAX_HEIGHT_PX = 220;
const TOP_INSET_PX = 104;
const CLEARANCE_PX = 12;

type HintPlacement = "bottom" | "top" | "unavailable";

function resolveHintPlacement(
  width: number,
  height: number,
  controls: readonly DOMRect[],
): HintPlacement {
  const compact = width <= 720;
  const right = width - (compact ? 12 : 24);
  const left = right - Math.min(CARD_MAX_WIDTH_PX, width - 32);
  const bottom = height - (compact ? 16 : 24);
  const fitsAt = (top: number) =>
    top >= 0 && top + CARD_MAX_HEIGHT_PX <= height &&
    controls.every((control) =>
      control.right + CLEARANCE_PX <= left ||
      control.left - CLEARANCE_PX >= right ||
      control.bottom + CLEARANCE_PX <= top ||
      control.top - CLEARANCE_PX >= top + CARD_MAX_HEIGHT_PX
    );

  if (fitsAt(bottom - CARD_MAX_HEIGHT_PX)) return "bottom";
  return fitsAt(TOP_INSET_PX) ? "top" : "unavailable";
}

const useIsomorphicLayoutEffect =
  typeof window !== "undefined" ? useLayoutEffect : useEffect;

export interface ProactiveUxHintCardProps {
  /** Candidate topic ready to measure clearance and claim the session budget once paintable. */
  readonly candidateTopic: FloatingProactiveUxHintTopic | null;
  /** True only when `candidateTopic` currently owns the global proactive session slot. */
  readonly claimed: boolean;
  readonly surfaceKey: string;
  readonly onClaimTopic: (topic: FloatingProactiveUxHintTopic) => void;
  readonly onConnectLocal: () => void;
  readonly onOpenChannels: () => void;
  readonly onDismiss: () => void;
}

/**
 * Single unified bottom-right floating card for cross-page, event-triggered
 * proactive recommendations (`firstCloudAgentLocalWorkspace` and `imDelivery`).
 *
 * Claims the global session budget only after the lazy card chunk has mounted,
 * a viewport position with enough clearance is available, and no panel or modal dialog
 * covers the card — so chunk errors, short viewports, or open modals never burn budget.
 */
export function ProactiveUxHintCard({
  candidateTopic,
  claimed,
  surfaceKey,
  onClaimTopic,
  onConnectLocal,
  onOpenChannels,
  onDismiss,
}: ProactiveUxHintCardProps) {
  const { t } = useDokodI18n();
  const reducedMotion = useReducedMotion();
  const titleId = useId();
  const descriptionId = useId();
  const hasCandidate = candidateTopic !== null;

  const [placement, setPlacement] = useState<HintPlacement | null>(null);

  useIsomorphicLayoutEffect(() => {
    if (!hasCandidate) return;
    return observeBottomControls((visibleRects) => {
      setPlacement(resolveHintPlacement(window.innerWidth, window.innerHeight, visibleRects));
    });
  }, [hasCandidate, surfaceKey]);

  const paintable = hasCandidate && placement !== null && placement !== "unavailable";

  useIsomorphicLayoutEffect(() => {
    if (!paintable || candidateTopic === null || claimed) return;
    if (hasFloatingHintBlocker()) {
      return;
    }
    onClaimTopic(candidateTopic);
  }, [candidateTopic, claimed, onClaimTopic, paintable]);

  const showCard = paintable && claimed;
  const isLocalWorkspace =
    candidateTopic === PROACTIVE_UX_HINT_TOPICS.firstCloudAgentLocalWorkspace;

  const testId = isLocalWorkspace
    ? "first-cloud-agent-local-workspace-hint"
    : "im-delivery-floating-hint";
  const eyebrow = isLocalWorkspace
    ? t("common.firstCloudAgentLocalWorkspaceHint.eyebrow")
    : t("common.imDeliveryFloatingHint.eyebrow");
  const title = isLocalWorkspace
    ? t("common.firstCloudAgentLocalWorkspaceHint.title")
    : t("common.imDeliveryFloatingHint.title");
  const description = isLocalWorkspace
    ? t("common.firstCloudAgentLocalWorkspaceHint.description")
    : t("common.imDeliveryFloatingHint.description");
  const dismissLabel = isLocalWorkspace
    ? t("common.firstCloudAgentLocalWorkspaceHint.dismiss")
    : t("common.imDeliveryFloatingHint.dismiss");
  const actionLabel = isLocalWorkspace
    ? t("common.firstCloudAgentLocalWorkspaceHint.connectLocal")
    : t("common.imDeliveryFloatingHint.connectAction");
  const onAction = isLocalWorkspace ? onConnectLocal : onOpenChannels;

  return (
    <div
      className="dokod-proactive-hint-position"
      data-placement={placement}
      style={{ width: CARD_MAX_WIDTH_PX, maxWidth: "calc(100vw - 32px)" }}
    >
      <AnimatePresence mode="wait">
        {showCard && candidateTopic ? (
          <motion.aside
            key={candidateTopic}
            role="region"
            aria-labelledby={titleId}
            aria-describedby={descriptionId}
            data-testid={testId}
            data-proactive-floating-hint={candidateTopic}
            initial={reducedMotion ? false : { opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 8 }}
            transition={{
              duration: reducedMotion ? 0 : 0.2,
              ease: DOKOD_EASE.out,
            }}
            style={{ maxHeight: CARD_MAX_HEIGHT_PX }}
            className="pointer-events-auto flex w-full flex-col overflow-y-auto overscroll-contain gap-3 rounded-[var(--radius-dialog)] border border-[var(--border-1)] bg-[var(--popover)] p-4 text-[var(--popover-foreground)] shadow-[var(--shadow-panel)]"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 type-meta-strong text-[var(--text-secondary)]">
                <StatusDot tone={isLocalWorkspace ? "green" : "blue"} size="xs" />
                <span>{eyebrow}</span>
              </span>
              <BareIconButton
                size="sm"
                aria-label={t("common.actions.close")}
                onClick={onDismiss}
              >
                <CloseIcon aria-hidden size={14} />
              </BareIconButton>
            </div>

            <div className="flex items-start gap-3">
              <span
                aria-hidden="true"
                className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-[var(--radius-control)] border border-[var(--border-1)] bg-[var(--glyph-surface)] text-[var(--text-primary)]"
              >
                {isLocalWorkspace ? (
                  <LocalRuntimeLinedIcon
                    size={16}
                    className="dokod-workspace-local-icon"
                  />
                ) : (
                  <ChannelsNavigationIcon size={16} />
                )}
              </span>
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <h2
                  id={titleId}
                  className="m-0 type-small-strong text-[var(--text-primary)]"
                >
                  {title}
                </h2>
                <p
                  id={descriptionId}
                  className="m-0 type-meta leading-[18px] text-[var(--text-secondary)]"
                >
                  {description}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 pt-0.5">
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={onDismiss}
              >
                {dismissLabel}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="default"
                onClick={onAction}
              >
                {isLocalWorkspace ? (
                  <LocalRuntimeLinedIcon
                    aria-hidden
                    size={14}
                    className="dokod-workspace-local-icon"
                  />
                ) : (
                  <ChannelsNavigationIcon aria-hidden size={14} />
                )}
                {actionLabel}
              </Button>
            </div>
          </motion.aside>
        ) : null}
      </AnimatePresence>
    </div>
  );
}
