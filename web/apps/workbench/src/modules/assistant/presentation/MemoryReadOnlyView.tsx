import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@dokod/ui-system/components/empty";
import { Button } from "@dokod/ui-system/components/button";
import { ChevronDownIcon, ChevronUpIcon } from "@dokod/ui-system/icons";
import { PanelLoadingSkeleton } from "../../../shared/LoadingSkeleton";
import { splitOwnerAndDreamSections } from "../domain/memoryTree";

export interface MemoryReadOnlySection {
  readonly id: string;
  readonly title?: string;
  readonly content: string;
  /** When true, splits `<!-- dokod:dream-observed -->` into owner & observed subsections. */
  readonly splitDreamMarker?: boolean;
}

export interface MemoryReadOnlyViewProps {
  readonly sections: readonly MemoryReadOnlySection[];
  readonly loading?: boolean;
  readonly emptyTitle: string;
  readonly emptyDescription?: string;
  readonly emptyIcon?: ReactNode;
  readonly emptyVariant?: "plain" | "boxed";
  readonly ownerSectionLabel?: string;
  readonly dreamSectionLabel?: string;
  /** When set, long owner content starts collapsed so the observed section stays in view. */
  readonly ownerCollapseLabels?: { readonly expand: string; readonly collapse: string };
  readonly testId?: string;
  /** Frames the text and keeps the label above it. By default everything lies directly on the page. */
  readonly framed?: boolean;
}

function MarkdownBlock({ content }: { readonly content: string }) {
  return (
    <div className="dokod-memory-markdown break-words">
      <Markdown remarkPlugins={[remarkGfm]}>{content}</Markdown>
    </div>
  );
}

function CollapsibleMarkdownBlock({
  content,
  labels,
}: {
  readonly content: string;
  readonly labels: { readonly expand: string; readonly collapse: string };
}) {
  const bodyRef = useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [overflows, setOverflows] = useState(false);

  useLayoutEffect(() => {
    const el = bodyRef.current;
    if (!el || expanded) return;
    const measure = () => setOverflows(el.scrollHeight > el.clientHeight + 2);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [content, expanded]);

  return (
    <>
      <div
        ref={bodyRef}
        className="dokod-memory-collapsible"
        data-collapsed={!expanded || undefined}
        data-overflows={(!expanded && overflows) || undefined}
      >
        <MarkdownBlock content={content} />
      </div>
      {expanded || overflows ? (
        <Button
          type="button"
          variant="ghost"
          size="xs"
          className="mt-1.5 -ml-2 gap-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          aria-expanded={expanded}
          onClick={() => setExpanded((prev) => !prev)}
        >
          <span>{expanded ? labels.collapse : labels.expand}</span>
          {expanded ? <ChevronUpIcon size={13} aria-hidden /> : <ChevronDownIcon size={13} aria-hidden />}
        </Button>
      ) : null}
    </>
  );
}

/**
 * Pure read-only Markdown view for memory documents. Always hides the raw
 * `<!-- dokod:dream-observed -->` HTML comment marker and never provides
 * manual line-by-line editing or single-item delete controls.
 */
export function MemoryReadOnlyView({
  sections,
  loading = false,
  emptyTitle,
  emptyDescription,
  emptyIcon,
  emptyVariant = "plain",
  ownerSectionLabel,
  dreamSectionLabel,
  ownerCollapseLabels,
  testId,
  framed = false,
}: MemoryReadOnlyViewProps) {
  const headingClassName = "mb-2.5 text-[11.5px] font-medium text-[var(--text-secondary)]";
  const bodyClassName = framed ? "dokod-settings-card px-4 py-3.5" : undefined;
  const dreamBodyClassName = framed ? `${bodyClassName} bg-[var(--surface-inset)]` : undefined;
  const gapClassName = framed ? "gap-5" : "gap-8";
  if (loading) {
    return <PanelLoadingSkeleton rows={4} />;
  }

  const nonEmpty = sections
    .map((section) => {
      const split = splitOwnerAndDreamSections(section.content);
      const hasAny = split.ownerContent.length > 0 || split.dreamContent.length > 0;
      return { section, split, hasAny };
    })
    .filter((item) => item.hasAny);

  if (nonEmpty.length === 0) {
    return (
      <div
        className={emptyVariant === "boxed" ? "" : "py-8"}
        data-testid={testId ? `${testId}-empty` : undefined}
      >
        <Empty variant={emptyVariant} className={emptyVariant === "boxed" ? "py-10" : undefined}>
          <EmptyHeader className="max-w-md">
            {emptyIcon ? (
              <EmptyMedia
                variant="icon"
                className="size-9 rounded-[var(--radius-input)] border border-[var(--border-1)] bg-[var(--background)] text-[var(--text-secondary)] [&_svg:not([class*='size-'])]:size-[17px]"
              >
                {emptyIcon}
              </EmptyMedia>
            ) : null}
            <EmptyTitle className="text-[13.5px] font-medium text-[var(--text-primary)]">
              {emptyTitle}
            </EmptyTitle>
            {emptyDescription ? (
              <EmptyDescription className="text-[12.5px] leading-[19px] text-[var(--text-tertiary)]">
                {emptyDescription}
              </EmptyDescription>
            ) : null}
          </EmptyHeader>
        </Empty>
      </div>
    );
  }

  return (
    <div className={`flex flex-col ${gapClassName}`} data-testid={testId}>
      {nonEmpty.map(({ section, split }) => {
        if (section.splitDreamMarker && split.hasDreamSection) {
          return (
            <div key={section.id} className={`flex flex-col ${gapClassName}`}>
              {section.title ? (
                <h4 className="m-0 text-xs font-medium uppercase tracking-wider text-[var(--text-tertiary)]">
                  {section.title}
                </h4>
              ) : null}
              {split.ownerContent ? (
                <div>
                  {ownerSectionLabel ? (
                    <div className={headingClassName}>
                      {ownerSectionLabel}
                    </div>
                  ) : null}
                  <div className={bodyClassName}>
                    {ownerCollapseLabels ? (
                      <CollapsibleMarkdownBlock
                        content={split.ownerContent}
                        labels={ownerCollapseLabels}
                      />
                    ) : (
                      <MarkdownBlock content={split.ownerContent} />
                    )}
                  </div>
                </div>
              ) : null}
              <div>
                {dreamSectionLabel ? (
                  <div className={headingClassName}>
                    {dreamSectionLabel}
                  </div>
                ) : null}
                <div className={dreamBodyClassName}>
                  <MarkdownBlock content={split.dreamContent} />
                </div>
              </div>
            </div>
          );
        }

        const combined = [split.ownerContent, split.dreamContent].filter(Boolean).join("\n\n");
        return (
          <div key={section.id}>
            {section.title ? (
              <div className={headingClassName}>
                {section.title}
              </div>
            ) : null}
            <div className={bodyClassName}>
              <MarkdownBlock content={combined} />
            </div>
          </div>
        );
      })}
    </div>
  );
}
