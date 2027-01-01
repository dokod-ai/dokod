import { useId, useState, type KeyboardEvent } from "react";
import { Button } from "@dokod/ui-system/components/button";
import { RadioIndicator } from "@dokod/ui-system/components/radio-indicator";
import { ChevronDownIcon } from "@dokod/ui-system/icons";
import { useDokodI18n } from "../../../i18n";
import { preloadPlanUpgrade } from "../../../shared/planUpgrade";
import type { ComputerSizeOption } from "../domain/computerSize";

const CARD_CLASS =
  "flex min-w-0 rounded-[var(--radius-row)] border px-3 py-2.5 text-left";
const SELECTED_CARD_CLASS = "border-transparent bg-[var(--nav-active-bg)]";
const UNSELECTED_CARD_CLASS = "border-[var(--border-1)] bg-transparent hover:bg-[var(--background-hover)]";

const planTiers = new Set(["free", "lite", "plus", "ultra"]);

/**
 * The Cloud Computer sizes the create dialog offers: the ones the account's plan allows. One line below says how
 * large a higher plan goes and offers the upgrade; it unfolds to the larger sizes and the tier each needs.
 */
export function CloudComputerSizePicker({
  options,
  selected,
  onSelect,
  onUpgrade,
}: {
  options: readonly ComputerSizeOption[];
  /** Memory of the chosen size. */
  selected: number | undefined;
  onSelect(memoryMib: number): void;
  onUpgrade(): void;
}) {
  const { t } = useDokodI18n();
  const [expanded, setExpanded] = useState(false);
  const lockedId = useId();
  const choosable = options.filter(option => !option.locked);
  const locked = options.filter(option => option.locked);
  const largest = locked[locked.length - 1];
  const planName = (plan: string) =>
    planTiers.has(plan) ? t(`common.requestErrors.planTier.${plan as "plus"}`) : plan;
  const spec = (option: ComputerSizeOption) =>
    t("workspaces.create.sizeSpec", { cpu: option.cpuCount, memory: option.memoryGib });

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const at = choosable.findIndex(option => option.memoryMib === selected);
    let next: number;
    if (event.key === "ArrowRight" || event.key === "ArrowDown") next = at + 1;
    else if (event.key === "ArrowLeft" || event.key === "ArrowUp") next = at - 1;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = choosable.length - 1;
    else return;
    event.preventDefault();
    const option = choosable[(next + choosable.length) % choosable.length];
    if (!option) return;
    onSelect(option.memoryMib);
    event.currentTarget.querySelector<HTMLButtonElement>(`[data-size="${option.memoryMib}"]`)?.focus();
  };

  return (
    <section aria-labelledby="create-workspace-size-label" className="mb-5 flex min-w-0 flex-col gap-2">
      <h3 id="create-workspace-size-label" className="m-0 type-small-strong text-[var(--text-primary)]">
        {t("workspaces.create.sizeTitle")}
      </h3>
      <div
        role="radiogroup"
        aria-label={t("workspaces.create.sizeGroupAria")}
        className={`grid grid-cols-2 gap-3 ${choosable.length > 2 && choosable.length !== 4 ? "sm:grid-cols-3" : ""}`}
        onKeyDown={onKeyDown}
      >
        {choosable.map(option => {
          const checked = option.memoryMib === selected;
          return (
            <button
              key={option.memoryMib}
              type="button"
              role="radio"
              aria-checked={checked}
              tabIndex={checked ? 0 : -1}
              data-size={option.memoryMib}
              data-testid="create-cloud-size"
              onClick={() => onSelect(option.memoryMib)}
              className={`dokod-selectable-card ${CARD_CLASS} cursor-pointer items-start gap-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--border-focus)] ${
                checked ? SELECTED_CARD_CLASS : UNSELECTED_CARD_CLASS
              }`}
            >
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span
                  className={`type-small leading-[18px] ${
                    checked
                      ? "font-semibold text-[var(--text-primary-strong)]"
                      : "font-medium text-[var(--text-primary)]"
                  }`}
                >
                  {spec(option)}
                  {option.default ? (
                    <span className="ml-1.5 type-meta font-normal text-[var(--text-tertiary)]">
                      {t("workspaces.create.sizeDefault")}
                    </span>
                  ) : null}
                </span>
                <span className="type-meta leading-[16px] text-[var(--text-tertiary)]">
                  {t("workspaces.create.sizeMinutes", { minutes: option.minutesPerHour })}
                </span>
              </span>
              <RadioIndicator checked={checked} />
            </button>
          );
        })}
      </div>
      {largest ? (
        <>
          <div className="flex items-center justify-between gap-2">
            <Button
              type="button"
              variant="ghost"
              size="xs"
              className="-ml-2 h-auto min-w-0 shrink justify-start whitespace-normal py-1 text-left"
              aria-expanded={expanded}
              aria-controls={lockedId}
              data-testid="create-cloud-size-more"
              onClick={() => setExpanded(open => !open)}
            >
              <span className="min-w-0">{t("workspaces.create.sizeMore", { spec: spec(largest) })}</span>
              <ChevronDownIcon aria-hidden size={13} className={`shrink-0 ${expanded ? "rotate-180" : ""}`} />
            </Button>
            <Button
              type="button"
              variant="outline"
              size="xs"
              className="shrink-0"
              data-testid="create-cloud-size-upgrade"
              onPointerEnter={() => preloadPlanUpgrade()}
              onFocus={() => preloadPlanUpgrade()}
              onClick={onUpgrade}
            >
              {t("common.requestErrors.upgradePlan")}
            </Button>
          </div>
          <ul id={lockedId} hidden={!expanded} className={`m-0 list-none grid-cols-2 gap-3 p-0 sm:grid-cols-3 ${expanded ? "grid" : "hidden"}`}>
            {locked.map(option => (
              <li
                key={option.memoryMib}
                data-testid="create-cloud-size-locked"
                className={`${CARD_CLASS} flex-col gap-0.5 border-[var(--border-1)]`}
              >
                <span className="type-small font-medium leading-[18px] text-[var(--text-tertiary)]">{spec(option)}</span>
                <span className="type-meta leading-[16px] text-[var(--text-tertiary)]">
                  {t("workspaces.create.sizeMinutes", { minutes: option.minutesPerHour })}
                </span>
                {option.requiredPlan ? (
                  <span className="type-meta font-medium leading-[16px] text-[var(--text-secondary)]">
                    {t("workspaces.create.sizeLockedFrom", { plan: planName(option.requiredPlan) })}
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </section>
  );
}
