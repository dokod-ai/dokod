import { formatLocaleNumber, useDokodI18n, type DokodTranslateFn as T } from "../../../../i18n";
import { Badge } from "@dokod/ui-system/components/badge";
import { paidTiers, type ComputerSizeOffer, type PlanTiers } from "../../domain/plans";
import { hourlyPrice, hours, specText } from "./format";

type Column = "weight" | "hours" | "price" | "credits" | "plan";

/** The plan a size needs: "Plus and up", or "Ultra only" for the top one. */
function planNeeded(t: T, { minPlan }: ComputerSizeOffer) {
  if (minPlan === "free") return t("accountCenter.sizes.all");
  if (!minPlan) return "—";
  return t(minPlan === paidTiers[paidTiers.length - 1] ? "accountCenter.sizes.onlyPlan" : "accountCenter.sizes.fromPlan", {
    name: t("accountCenter.tierName." + minPlan),
  });
}

/**
 * Every Cloud Computer size with how fast it uses machine minutes, how long the given minutes last on
 * it and what an hour costs. With `maxWeight`, a size the plan cannot run names the plan it needs.
 */
export function SizeTable({
  plans,
  columns,
  minutes = 0,
  hoursLabel = "",
  priceLabel,
  creditsPerUsd = 0,
  maxWeight = Infinity,
}: {
  plans: PlanTiers;
  columns: readonly Column[];
  minutes?: number;
  /** Heading of the hours column: it says what the minutes are. */
  hoursLabel?: string;
  /** Heading of the price column where "per hour" alone would not say when it applies. */
  priceLabel?: string;
  /** Credits a dollar buys; the credits column needs it. */
  creditsPerUsd?: number;
  maxWeight?: number;
}) {
  const { t } = useDokodI18n();
  const heading: Record<Column, string> = {
    plan: t("accountCenter.sizes.available"),
    weight: t("accountCenter.sizes.perMinute"),
    hours: hoursLabel,
    price: priceLabel ?? t("accountCenter.sizes.price"),
    credits: t("accountCenter.sizes.credits"),
  };
  const value: Record<Column, (size: ComputerSizeOffer) => string> = {
    plan: size => planNeeded(t, size),
    weight: size => formatLocaleNumber(size.weight),
    hours: size => hours(minutes / size.weight / 60),
    price: size => hourlyPrice(size.overageUsdPerHour),
    credits: size => formatLocaleNumber(size.overageUsdPerHour * creditsPerUsd, { maximumFractionDigits: 2 }),
  };
  return (
    <table className="ac-size-table">
      <thead>
        <tr>
          <th scope="col">{t("accountCenter.sizes.size")}</th>
          {columns.map(column => (
            <th key={column} scope="col">
              {heading[column]}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {plans.computerSizes.map(size => {
          const locked = size.weight > maxWeight;
          return (
            <tr key={`${size.cpuCount}/${size.memoryMib}`} data-default={size.default || undefined} data-locked={locked || undefined}>
              <th scope="row">{specText(t, size)}</th>
              {locked ? (
                <td colSpan={columns.length}>
                  <Badge className="ac-required-plan">{planNeeded(t, size)}</Badge>
                </td>
              ) : (
                columns.map(column => <td key={column}>{value[column](size)}</td>)
              )}
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
