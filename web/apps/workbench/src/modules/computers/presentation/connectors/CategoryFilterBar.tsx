import { prefersReducedMotion } from "@dokod/ui-system/motion";
import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@dokod/ui-system/components/dropdown-menu";
import { OverflowTooltip } from "@dokod/ui-system/components/tooltip";
import { CheckIcon, ChevronDownIcon } from "@dokod/ui-system/icons/system-icons";
import { useDokodI18n } from "../../../../i18n";
import { formatCategoryLabel } from "./builtInConnectors";
import { useSlidingIndicator } from "../../../../shared/useSlidingIndicator";

const filterPillActiveClass =
  "inline-flex h-[26px] shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-full border-0 bg-[var(--nav-active-bg)] px-3 text-[12px] font-medium text-[var(--text-primary-strong,var(--text-primary))] transition-colors";

const filterPillInactiveClass =
  "inline-flex h-[26px] shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-full border-0 bg-transparent px-3 text-[12px] font-normal text-[var(--text-secondary)] transition-colors hover:bg-[var(--background-hover)] hover:text-[var(--text-primary)]";

const moreTriggerInactiveClass =
  "dokod-cat-more inline-flex h-[26px] shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-full border border-[var(--border-1)] bg-transparent px-2.5 text-[12px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--background-hover)] hover:text-[var(--text-primary)]";

interface ScrollState {
  overflowing: boolean;
  canScrollLeft: boolean;
  canScrollRight: boolean;
}

const initialScrollState: ScrollState = {
  overflowing: false,
  canScrollLeft: false,
  canScrollRight: false,
};

export const CategoryFilterBar = memo(function CategoryFilterBar({
  categories,
  activeCategory,
  onSelectCategory,
}: {
  categories: readonly string[];
  activeCategory: string;
  onSelectCategory(category: string): void;
}) {
  const { t } = useDokodI18n();
  const scrollRef = useRef<HTMLDivElement>(null);
  const pillRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [scrollState, setScrollState] = useState<ScrollState>(initialScrollState);
  const [menuOpen, setMenuOpen] = useState(false);
  const categoryIndicator = useSlidingIndicator(activeCategory, categories.length);
  const bindScrollRef = useCallback(
    (node: HTMLDivElement | null) => {
      scrollRef.current = node;
      categoryIndicator.containerRef(node);
    },
    [categoryIndicator.containerRef],
  );

  const updateScrollState = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const overflowing = el.scrollWidth > el.clientWidth + 1;
    const canScrollLeft = el.scrollLeft > 1;
    const canScrollRight = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
    setScrollState((prev) =>
      prev.overflowing === overflowing &&
      prev.canScrollLeft === canScrollLeft &&
      prev.canScrollRight === canScrollRight
        ? prev
        : { overflowing, canScrollLeft, canScrollRight },
    );
  }, []);

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    updateScrollState();
    const observer = new ResizeObserver(updateScrollState);
    observer.observe(el);
    let cancelled = false;
    void document.fonts?.ready.then(() => {
      if (!cancelled) updateScrollState();
    });
    return () => {
      cancelled = true;
      observer.disconnect();
    };
  }, [categories, updateScrollState]);

  useEffect(() => {
    const target = pillRefs.current[activeCategory];
    if (!target) return;
    target.scrollIntoView({ behavior: prefersReducedMotion() ? "instant" : "smooth", inline: "nearest", block: "nearest" });
  }, [activeCategory]);

  const maskGradient =
    scrollState.canScrollLeft && scrollState.canScrollRight
      ? "linear-gradient(to right, transparent 0, black 28px, black calc(100% - 36px), transparent 100%)"
      : scrollState.canScrollRight
        ? "linear-gradient(to right, black 0, black calc(100% - 36px), transparent 100%)"
        : scrollState.canScrollLeft
          ? "linear-gradient(to right, transparent 0, black 28px, black 100%)"
          : undefined;

  return (
    <div
      role="tablist"
      aria-label={t("computers.connectors.filterBar.ariaLabel")}
      className="flex w-full min-w-0 flex-nowrap items-center gap-2"
    >
      <div
        ref={bindScrollRef}
        onScroll={updateScrollState}
        style={
          maskGradient
            ? { maskImage: maskGradient, WebkitMaskImage: maskGradient }
            : undefined
        }
        className={`relative flex min-w-0 flex-1 flex-nowrap items-center gap-1.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden${
          scrollState.canScrollRight ? " pr-4" : ""
        }`}
      >
        {categoryIndicator.style ? (
          <span
            aria-hidden
            data-animated={categoryIndicator.animated ? "true" : undefined}
            style={categoryIndicator.style}
            className="dokod-cat-indicator dokod-sliding-indicator z-0 rounded-full"
          />
        ) : null}
        <FilterPill
          indicatorKey=""
          hasIndicator={Boolean(categoryIndicator.style)}
          buttonRef={(el) => {
            pillRefs.current[""] = el;
          }}
          label={t("computers.connectors.filterBar.all")}
          active={activeCategory === ""}
          onClick={() => onSelectCategory("")}
        />
        {categories.map((cat) => (
          <FilterPill
            key={cat}
            indicatorKey={cat}
            hasIndicator={Boolean(categoryIndicator.style)}
            buttonRef={(el) => {
              pillRefs.current[cat] = el;
            }}
            label={formatCategoryLabel(cat)}
            active={activeCategory === cat}
            onClick={() => onSelectCategory(cat)}
          />
        ))}
      </div>

      {scrollState.overflowing ? (
        <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              aria-label={t("computers.connectors.filterBar.moreCategoriesAria")}
              className={moreTriggerInactiveClass}
            >
              <span>{t("computers.connectors.filterBar.more")}</span>
              <ChevronDownIcon aria-hidden size={14} />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="end"
            className="max-h-72 w-max min-w-48 max-w-[min(320px,calc(100vw-24px))]"
          >
            {menuOpen
              ? categories.map((cat) => {
                  const label = formatCategoryLabel(cat);
                  return (
                    <DropdownMenuItem
                      key={cat}
                      onSelect={() => onSelectCategory(cat)}
                    >
                      <OverflowTooltip label={label}>
                        <span className="min-w-0 flex-1 truncate">
                          {label}
                        </span>
                      </OverflowTooltip>
                      {activeCategory === cat ? (
                        <CheckIcon aria-hidden size={14} className="shrink-0 text-[var(--text-primary)]" />
                      ) : null}
                    </DropdownMenuItem>
                  );
                })
              : null}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
    </div>
  );
});

function FilterPill({
  indicatorKey,
  hasIndicator,
  buttonRef,
  label,
  active,
  onClick,
}: {
  indicatorKey: string;
  hasIndicator: boolean;
  buttonRef?: (el: HTMLButtonElement | null) => void;
  label: string;
  active: boolean;
  onClick(): void;
}) {
  return (
    <button
      ref={buttonRef}
      type="button"
      role="tab"
      aria-selected={active}
      data-active={active ? "true" : undefined}
      data-has-indicator={hasIndicator ? "true" : "false"}
      data-indicator-key={indicatorKey}
      onClick={onClick}
      className={`dokod-cat-pill relative z-10 ${
        active
          ? hasIndicator
            ? "inline-flex h-[26px] shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-full border-0 bg-transparent px-3 text-[12px] font-medium text-[var(--text-primary-strong,var(--text-primary))] transition-colors"
            : filterPillActiveClass
          : filterPillInactiveClass
      }`}
    >
      <span>{label}</span>
    </button>
  );
}
