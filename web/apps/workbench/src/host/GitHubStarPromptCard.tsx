import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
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
import { drawExcitedDoko } from "../modules/assistant/domain/assistant-avatar/flowStill.js";
import { useConfirmedPersonaCat } from "../modules/assistant/presentation/useCurrentPersonaCat";
import { useDocumentDarkTheme } from "../shared/useDocumentDarkTheme";
import "./githubStarPromptCard.css";

const DEFAULT_LEFT_PX = 12;
const DEFAULT_BOTTOM_PX = 68;
const ACCOUNT_ROW_GAP_PX = 8;
const STAR_FILL_ID = "dokod-github-star-honey";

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

/** The cat of the persona in use, as everywhere else in the workbench. */
function DokoHoldingStar({ starRef }: { readonly starRef: RefObject<HTMLSpanElement | null> }) {
  const dark = useDocumentDarkTheme();
  const cat = useConfirmedPersonaCat();
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useIsomorphicLayoutEffect(() => {
    if (canvasRef.current && cat) drawExcitedDoko(canvasRef.current, cat, dark);
  }, [cat, dark]);

  return (
    <span className="dokod-github-star-art" data-dark={dark || undefined} aria-hidden="true">
      <canvas ref={canvasRef} width={288} height={288} />
      <span ref={starRef} className="dokod-github-star-gold">
        <StarIcon fill={`url(#${STAR_FILL_ID})`}>
          <defs>
            <linearGradient id={STAR_FILL_ID} x1="0" y1="0" x2="0.36" y2="1">
              <stop />
              <stop offset="0.6" />
              <stop offset="1" />
            </linearGradient>
          </defs>
        </StarIcon>
      </span>
    </span>
  );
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
  const starRef = useRef<HTMLSpanElement>(null);
  const starNudgedRef = useRef(false);
  const [anchor, setAnchor] = useState<{ left: number; bottom: number }>({
    left: DEFAULT_LEFT_PX,
    bottom: DEFAULT_BOTTOM_PX,
  });

  useEffect(() => {
    if (!open) {
      reportedRef.current = false;
      starNudgedRef.current = false;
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

  // doko lifts the star once per invitation.
  const nudgeStar = () => {
    if (reducedMotion || starNudgedRef.current || !starRef.current) return;
    starNudgedRef.current = true;
    starRef.current.animate(
      [
        { transform: "rotate(8deg)" },
        { transform: "translateY(-3px) rotate(-6deg)" },
        { transform: "rotate(8deg)" },
      ],
      { duration: 360, easing: "ease-out" },
    );
  };

  const description = t("common.githubStarPrompt.description");
  // Chinese copy breaks after its first clause. Other languages wrap on their own.
  const clauseEnd = description.indexOf("，") + 1;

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
            className="dokod-github-star-card pointer-events-auto relative flex w-full flex-col border border-[var(--border-1)] bg-[var(--popover)] text-[var(--popover-foreground)] shadow-[var(--shadow-panel)]"
          >
            <DokoHoldingStar starRef={starRef} />
            <BareIconButton
              size="sm"
              className="dokod-github-star-close"
              aria-label={t("common.actions.close")}
              onClick={onDismiss}
            >
              <CloseIcon aria-hidden size={16} />
            </BareIconButton>

            <h2 id={titleId} className="text-[var(--text-primary)]">
              {t("common.githubStarPrompt.title")}
            </h2>

            <p id={descriptionId} className="text-[var(--text-secondary)]">
              {description.slice(0, clauseEnd)}
              {clauseEnd > 0 ? <br /> : null}
              {description.slice(clauseEnd)}
            </p>

            <div className="dokod-github-star-actions">
              <Button asChild size="sm" variant="default">
                <a
                  href={repoUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-open-external
                  onPointerEnter={nudgeStar}
                  onFocus={nudgeStar}
                  onClick={onStar}
                >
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
