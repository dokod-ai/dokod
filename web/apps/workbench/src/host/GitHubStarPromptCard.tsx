import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { BareIconButton } from "@dokod/ui-system/components/bare-icon-button";
import { Button } from "@dokod/ui-system/components/button";
import { CloseIcon, StarIcon } from "@dokod/ui-system/icons/system-icons";
import {
  AnimatePresence,
  DOKOD_EASE,
  motion,
  useReducedMotion,
} from "@dokod/ui-system/motion";
import { useDokodI18n } from "../i18n";
import "./githubStarPromptCard.css";

const DEFAULT_LEFT_PX = 12;
const DEFAULT_BOTTOM_PX = 68;
const ACCOUNT_ROW_GAP_PX = 8;

const useIsomorphicLayoutEffect =
  typeof window !== "undefined" ? useLayoutEffect : useEffect;

export interface GitHubStarPromptCardProps {
  readonly open: boolean;
  readonly preview?: boolean;
  readonly repoUrl: string;
  readonly onShown: () => void;
  readonly onStar: () => void;
  readonly onLater: () => void;
  readonly onDismiss: () => void;
}

/**
 * Floating GitHub Star invitation card anchored above the bottom-left user
 * avatar in the Workbench navigation rail, without obstructing the conversation.
 */
export function GitHubStarPromptCard({
  open,
  preview = false,
  repoUrl,
  onShown,
  onStar,
  onLater,
  onDismiss,
}: GitHubStarPromptCardProps) {
  const { t } = useDokodI18n();
  const reducedMotion = useReducedMotion();
  const titleId = useId();
  const descriptionId = useId();
  const reportedRef = useRef(false);
  const [anchor, setAnchor] = useState<{ left: number; bottom: number }>({
    left: DEFAULT_LEFT_PX,
    bottom: DEFAULT_BOTTOM_PX,
  });

  useEffect(() => {
    if (!open) {
      reportedRef.current = false;
      return;
    }
    if (reportedRef.current) return;
    reportedRef.current = true;
    onShown();
  }, [onShown, open]);

  useIsomorphicLayoutEffect(() => {
    if (!open || typeof window === "undefined") return;
    const measure = () => {
      const accountRow = document.querySelector<HTMLElement>(".dokod-navigation-account");
      if (!accountRow) {
        setAnchor({ left: DEFAULT_LEFT_PX, bottom: DEFAULT_BOTTOM_PX });
        return;
      }
      const rect = accountRow.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) {
        setAnchor({ left: DEFAULT_LEFT_PX, bottom: DEFAULT_BOTTOM_PX });
        return;
      }
      const nextLeft = Math.max(DEFAULT_LEFT_PX, Math.round(rect.left + 8));
      const nextBottom = Math.max(
        DEFAULT_BOTTOM_PX,
        Math.round(window.innerHeight - rect.top + ACCOUNT_ROW_GAP_PX),
      );
      setAnchor((prev) =>
        prev.left === nextLeft && prev.bottom === nextBottom
          ? prev
          : { left: nextLeft, bottom: nextBottom },
      );
    };

    measure();
    window.addEventListener("resize", measure, { passive: true });
    let observer: ResizeObserver | null = null;
    const accountRow = document.querySelector<HTMLElement>(".dokod-navigation-account");
    if (accountRow && typeof ResizeObserver === "function") {
      observer = new ResizeObserver(measure);
      observer.observe(accountRow);
    }
    return () => {
      window.removeEventListener("resize", measure);
      observer?.disconnect();
    };
  }, [open]);

  return (
    <div
      className="dokod-github-star-position"
      data-preview={preview ? "true" : undefined}
      style={{ left: anchor.left, bottom: anchor.bottom }}
    >
      <AnimatePresence>
        {open ? (
          <motion.aside
            key="github-star-prompt"
            role="region"
            aria-labelledby={titleId}
            aria-describedby={descriptionId}
            data-testid="github-star-prompt-card"
            initial={reducedMotion ? false : { opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 6 }}
            transition={{
              duration: reducedMotion ? 0 : 0.18,
              ease: DOKOD_EASE.out,
            }}
            className="pointer-events-auto flex w-full flex-col gap-2.5 rounded-[var(--radius-dialog)] border border-[var(--border-1)] bg-[var(--popover)] p-3.5 text-[var(--popover-foreground)] shadow-[var(--shadow-panel)]"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex min-w-0 items-center gap-1.5 pt-0.5">
                <StarIcon
                  aria-hidden
                  size={15}
                  className="shrink-0 text-[var(--color-tag-orange)]"
                />
                <h2
                  id={titleId}
                  className="m-0 type-small-strong text-[var(--text-primary)]"
                >
                  {t("common.githubStarPrompt.title")}
                </h2>
              </div>
              <BareIconButton
                size="sm"
                aria-label={t("common.actions.close")}
                onClick={onDismiss}
              >
                <CloseIcon aria-hidden size={14} />
              </BareIconButton>
            </div>

            <p
              id={descriptionId}
              className="m-0 type-meta leading-[18px] text-[var(--text-secondary)]"
            >
              {t("common.githubStarPrompt.description")}
            </p>

            <div className="flex flex-wrap items-center gap-2 pt-0.5">
              <Button asChild size="sm" variant="default">
                <a
                  href={repoUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-open-external
                  onClick={onStar}
                >
                  <StarIcon aria-hidden size={14} />
                  {t("common.githubStarPrompt.starAction")}
                </a>
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={onLater}
              >
                {t("common.githubStarPrompt.laterAction")}
              </Button>
            </div>
          </motion.aside>
        ) : null}
      </AnimatePresence>
    </div>
  );
}
