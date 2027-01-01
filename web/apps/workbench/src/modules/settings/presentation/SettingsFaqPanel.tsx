import { use, useId, useState, type ReactNode } from "react";
import { ChevronDownIcon } from "@dokod/ui-system/icons/system-icons";
import { playUiSound } from "@dokod/ui-system/sound";
import {
  type FaqAnswerBlock,
  type FaqTextSegment,
  type SettingsFaqCopy,
} from "./settingsFaqData";

function renderSegments(segments: readonly FaqTextSegment[]) {
  return segments.map((segment, index) => {
    if (segment.kind === "strong") {
      return (
        <strong key={index} className="font-semibold text-[var(--text-primary)]">
          {segment.value}
        </strong>
      );
    }
    if (segment.kind === "code") {
      return (
        <code
          key={index}
          className="rounded-[5px] border border-[var(--border-1)] bg-[var(--background-panel)] px-1.5 py-0.5 font-mono text-[12px] text-[var(--text-primary)]"
        >
          {segment.value}
        </code>
      );
    }
    return segment.value;
  });
}

function renderBlock(block: FaqAnswerBlock, index: number) {
  if (block.kind === "list") {
    return (
      <ul key={index} className="m-0 flex list-disc flex-col gap-2 pl-5">
        {block.items.map((item, itemIndex) => (
          <li key={itemIndex}>{renderSegments(item)}</li>
        ))}
      </ul>
    );
  }
  return (
    <p key={index} className="m-0">
      {renderSegments(block.segments)}
    </p>
  );
}

export interface ExtraFaqItem {
  readonly id: string;
  readonly question: string;
  readonly content: ReactNode;
}

export function SettingsFaqPanel({
  copy,
  minutesEnforced,
  costExtraItems,
  costFooter,
}: {
  readonly copy: SettingsFaqCopy | Promise<SettingsFaqCopy>;
  readonly minutesEnforced: boolean;
  readonly costExtraItems?: readonly ExtraFaqItem[];
  readonly costFooter?: ReactNode;
}) {
  const faq = copy instanceof Promise ? use(copy) : copy;
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const idPrefix = useId();

  return (
    <div className="flex flex-col gap-5" data-testid="settings-faq-panel">
      {faq.groups.map(group => {
        const existingIds = new Set<string>(group.items.map(item => item.id));
        const extraItems = group.id === "cost" && costExtraItems
          ? costExtraItems.filter(item => !existingIds.has(item.id))
          : [];
        const entries: readonly { readonly id: string; readonly question: string; readonly body: ReactNode }[] = [
          ...group.items.map(item => ({
            id: item.id,
            question: item.question,
            body: ((minutesEnforced && item.enforcedBlocks) || item.blocks).map(renderBlock),
          })),
          ...extraItems.map(item => ({
            id: item.id,
            question: item.question,
            body: item.content,
          })),
        ];
        return (
          <section key={group.id} aria-labelledby={`${idPrefix}-${group.id}`} className="flex flex-col gap-2">
            <h3 id={`${idPrefix}-${group.id}`} className="m-0 type-small-strong text-[var(--text-secondary)]">
              {group.title}
            </h3>
            <div className="dokod-settings-card divide-y divide-[var(--surface-divider)]">
              {entries.map((item) => {
                const open = expandedId === item.id;
                const triggerId = `${idPrefix}-trigger-${item.id}`;
                const panelId = `${idPrefix}-panel-${item.id}`;
                return (
                  <div key={item.id}>
                    <button
                      id={triggerId}
                      type="button"
                      aria-expanded={open}
                      aria-controls={panelId}
                      data-faq-id={item.id}
                      onClick={() => {
                        playUiSound("tick");
                        setExpandedId(open ? null : item.id);
                      }}
                      className="flex w-full cursor-pointer items-start justify-between gap-4 border-0 bg-transparent px-5 py-2.5 text-left text-[var(--text-primary)] transition-colors duration-[var(--duration-tactile)] hover:bg-[var(--background-hover)] focus-visible:outline-2 focus-visible:outline-[var(--border-focus)] focus-visible:-outline-offset-2 motion-reduce:transition-none"
                    >
                      <span className="min-w-0 flex-1 type-small-strong leading-5">
                        {item.question}
                      </span>
                      <ChevronDownIcon
                        aria-hidden
                        size={15}
                        className={`mt-0.5 shrink-0 text-[var(--text-tertiary)] transition-transform duration-200 motion-reduce:transition-none ${open ? "rotate-180 text-[var(--text-primary)]" : ""}`}
                      />
                    </button>
                    <div
                      id={panelId}
                      role="region"
                      aria-labelledby={triggerId}
                      className="dokod-reveal-grid"
                      data-open={open ? "true" : "false"}
                      aria-hidden={!open}
                    >
                      <div className="dokod-reveal-clip">
                        <div className="flex flex-col gap-2.5 py-2 pl-8 pr-5 type-small leading-6 text-[var(--text-secondary)]">
                          {item.body}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
            {group.id === "cost" && costFooter ? (
              <p className="m-0 px-1 type-meta text-[var(--text-tertiary)]">{costFooter}</p>
            ) : null}
          </section>
        );
      })}
    </div>
  );
}

export default SettingsFaqPanel;
