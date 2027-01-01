import type { JSX, ReactNode } from "react";
import { useEffect, useRef } from "react";
import { Tabs as TabsPrimitive } from "radix-ui";

import { BareIconButton } from "#components/bare-icon-button";
import { OverflowTooltip, QuickTooltip } from "#components/tooltip";
import { CloseIcon } from "#icons/system-icons";
import { cn } from "#lib/utils";
import { playUiSound, type UiSoundEffect } from "#sound";

export interface WorkbenchTabItem<TValue extends string> {
  ariaLabel?: string;
  closeLabel?: string;
  disabled?: boolean;
  label: ReactNode;
  leading?: ReactNode;
  testId?: string;
  title?: string;
  value: TValue;
}

export interface WorkbenchTabsProps<TValue extends string> {
  ariaLabel?: string;
  className?: string;
  /** Optional sound override for closing a tab (defaults to `"off"`, or muted when `sound={false}`). */
  closeSound?: UiSoundEffect | false;
  onClose?: (value: TValue) => void;
  onValueChange: (value: TValue) => void;
  /** Optional sound override for tab switching (defaults to `"tick"`, pass `false` to mute tabs and close buttons). */
  sound?: UiSoundEffect | false;
  tabs: ReadonlyArray<WorkbenchTabItem<TValue>>;
  testId?: string;
  value: TValue;
}

function WorkbenchTabs<TValue extends string>({
  ariaLabel,
  className,
  closeSound,
  onClose,
  onValueChange,
  sound = "tick",
  tabs,
  testId,
  value
}: WorkbenchTabsProps<TValue>): JSX.Element {
  const resolvedCloseSound: UiSoundEffect | false =
    closeSound !== undefined ? closeSound : sound === false ? false : "off";
  const tabRefs = useRef<Partial<Record<TValue, HTMLButtonElement>>>({});
  const listRef = useRef<HTMLDivElement>(null);
  const pendingCloseFocusRef = useRef<{
    readonly index: number;
    readonly tabId: TValue;
    readonly wasSelected: boolean;
  } | null>(null);

  useEffect(() => {
    // Reveal the tab only inside its strip. Mounting below the fold must
    // never move a surrounding dialog or page to the selected tab.
    const list = listRef.current;
    const item = tabRefs.current[value]?.closest('[data-slot="workbench-tabs-item"]');
    if (!list || !item || list.scrollWidth <= list.clientWidth) return;
    const bounds = list.getBoundingClientRect();
    const tab = item.getBoundingClientRect();
    if (tab.left < bounds.left) list.scrollLeft += tab.left - bounds.left;
    else if (tab.right > bounds.right) list.scrollLeft += tab.right - bounds.right;
  }, [value, tabs.length]);

  useEffect(() => {
    const pending = pendingCloseFocusRef.current;
    if (!pending || tabs.some((tab) => tab.value === pending.tabId)) {
      return;
    }
    pendingCloseFocusRef.current = null;
    const selectedTab = pending.wasSelected
      ? tabs.find((tab) => tab.value === value && !tab.disabled)
      : undefined;
    const adjacentTab =
      tabs.slice(pending.index).find((tab) => !tab.disabled) ??
      [...tabs.slice(0, pending.index)].reverse().find((tab) => !tab.disabled);
    const target = selectedTab ?? adjacentTab;
    if (target) {
      tabRefs.current[target.value]?.focus();
    }
  }, [tabs, value]);

  return (
    <TabsPrimitive.Root
      activationMode="automatic"
      className={cn("min-w-0", className)}
      orientation="horizontal"
      value={value}
      onValueChange={(nextValue) => {
        if (nextValue !== value && sound !== false) {
          playUiSound(sound);
        }
        onValueChange(nextValue as TValue);
      }}
    >
      <TabsPrimitive.List
        ref={listRef}
        aria-label={ariaLabel}
        className="flex min-w-0 w-full items-stretch gap-1 overflow-x-auto overflow-y-hidden [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        data-slot="workbench-tabs"
        data-testid={testId}
      >
        {tabs.map((tab, tabIndex) => {
          const selected = tab.value === value;
          return (
            <div
              className={
                selected
                  ? "group relative inline-flex h-6 min-w-0 shrink-0 items-center rounded-full bg-[var(--nav-active-bg)] text-[var(--text-primary-strong,var(--text-primary))]"
                  : "group relative inline-flex h-6 min-w-0 shrink-0 items-center rounded-full text-[var(--text-secondary)] hover:bg-[var(--background-hover)] hover:text-[var(--text-primary)]"
              }
              data-selected={selected ? "true" : "false"}
              data-slot="workbench-tabs-item"
              key={tab.value}
            >
              <OverflowTooltip
                label={tab.title}
                targetSelector=".truncate"
                alwaysShow={Boolean(
                  tab.title &&
                    typeof tab.label === "string" &&
                    tab.title !== tab.label
                )}
              >
                <TabsPrimitive.Trigger
                  ref={(element) => {
                    if (element) {
                      tabRefs.current[tab.value] = element;
                    } else {
                      delete tabRefs.current[tab.value];
                    }
                  }}
                  aria-label={tab.ariaLabel}
                  className={cn(
                    "inline-flex h-6 min-w-0 items-center gap-1 rounded-full px-2.5 outline-none focus-visible:inset-ring focus-visible:inset-ring-[var(--border-focus)] disabled:cursor-not-allowed disabled:text-[var(--text-disabled)]",
                    selected ? "type-small font-medium" : "type-small font-normal"
                  )}
                  data-slot="workbench-tabs-trigger"
                  data-sound={selected || sound === false ? "none" : sound}
                  data-testid={tab.testId}
                  disabled={tab.disabled}
                  value={tab.value}
                >
                  {tab.leading ? (
                    <span
                      className={
                        onClose && tab.closeLabel
                          ? "inline-flex shrink-0 transition-opacity duration-[var(--duration-tactile)] ease-[var(--ease-out)] motion-reduce:transition-none group-has-[:focus-visible]:opacity-0 group-hover:opacity-0"
                          : "inline-flex shrink-0"
                      }
                    >
                      {tab.leading}
                    </span>
                  ) : null}
                  <span className="inline-flex min-w-0 max-w-36 items-center gap-1 truncate">
                    {tab.label}
                  </span>
                </TabsPrimitive.Trigger>
              </OverflowTooltip>
              {onClose && tab.closeLabel ? (
                <QuickTooltip label={tab.closeLabel}>
                  <BareIconButton
                    aria-label={tab.closeLabel}
                    className={
                      tab.leading
                        ? "pointer-events-none absolute left-1.5 top-0.5 size-5 opacity-0 transition-opacity duration-[var(--duration-tactile)] ease-[var(--ease-out)] motion-reduce:transition-none group-has-[:focus-visible]:pointer-events-auto group-has-[:focus-visible]:opacity-100 group-hover:pointer-events-auto group-hover:opacity-100"
                        : // A tab without a leading mark keeps its close button
                          // in view.
                          "mr-0.5 size-5"
                    }
                    data-slot="workbench-tabs-close"
                    sound={resolvedCloseSound}
                    onClick={() => {
                      pendingCloseFocusRef.current = {
                        index: tabIndex,
                        tabId: tab.value,
                        wasSelected: selected
                      };
                      onClose(tab.value);
                    }}
                    size="sm"
                  >
                    <CloseIcon aria-hidden className="size-4" />
                  </BareIconButton>
                </QuickTooltip>
              ) : null}
            </div>
          );
        })}
      </TabsPrimitive.List>
    </TabsPrimitive.Root>
  );
}

export { WorkbenchTabs };
