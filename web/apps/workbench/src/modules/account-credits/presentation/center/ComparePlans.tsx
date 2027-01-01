import { useLayoutEffect, useRef, type ReactNode } from "react";
import { useDokodI18n } from "../../../../i18n";
import { CheckIcon } from "@dokod/ui-system/icons";
import { defaultSize } from "../../domain/credits";
import {
  displayPlan,
  largestSize,
  paidTiers,
  planTier,
  renewalAmount,
  tierOffers,
  type PlanTier,
  type PlanTiers,
  type TierCatalog,
  type TierProduct,
} from "../../domain/plans";
import { hourlyPrice, hours, money, specText } from "./format";
import { count, tierName } from "./planText";

type Column = { key: string; name: string; tier: PlanTier; month?: TierProduct; year?: TierProduct };

type Row = [label: string, value: (column: Column) => ReactNode];

/** The plans side by side, with the rows of the website's price page. */
export function ComparePlans({ catalog, plans }: {
  catalog: TierCatalog;
  plans: PlanTiers;
}) {
  const table = useRef<HTMLTableElement>(null);
  // Horizontal overflow becomes the sticky containing block on phones. Follow the dialog's vertical scroll there.
  useLayoutEffect(() => {
    const grid = table.current;
    const header = grid?.tHead;
    const viewport = grid?.parentElement;
    const scroll = grid?.closest(".ac-scroll");
    if (!grid || !header || !viewport || !scroll) return;
    const sync = () => {
      if (grid.scrollWidth <= viewport.clientWidth) {
        header.style.removeProperty("transform");
        return;
      }
      const offset = scroll.getBoundingClientRect().top - grid.getBoundingClientRect().top;
      header.style.transform = `translateY(${Math.max(0, Math.min(offset, grid.offsetHeight - header.offsetHeight))}px)`;
    };
    const resize = new ResizeObserver(sync);
    resize.observe(scroll);
    resize.observe(grid);
    scroll.addEventListener("scroll", sync);
    sync();
    return () => {
      resize.disconnect();
      scroll.removeEventListener("scroll", sync);
    };
  }, []);
  const { t, locale } = useDokodI18n();
  const [title, pricing, usage, computers, localAndModels] = t("accountCenter.compare.title").split("\n");
  const size = defaultSize(plans);
  const spec = specText(t, size);
  const columns = ["free", ...paidTiers].flatMap<Column>(key => {
    const tier = planTier(plans, key);
    const month = tierOffers(catalog, "month").find(p => p.tier_key === key);
    const year = tierOffers(catalog, "year").find(p => p.tier_key === key);
    // A paid tier that is not on sale has no price to compare.
    if (!tier || (key !== "free" && !month && !year)) return [];
    return [{ key, tier, month, year, name: key === "free" ? t("accountCenter.tierName.free") : tierName(month ?? year, key, t) }];
  });
  const label = (row: string) => t("accountCenter.compare." + row, {
    spec, cpu: size?.cpuCount, memory: size && size.memoryMib / 1024,
  });
  const once = (tier: PlanTier, value: string) =>
    tier.plan !== "free" ? value
    : tier.trialDays > 0 ? t("accountCenter.compare.trial", { value, count: tier.trialDays })
    : t("accountCenter.compare.once", { value });
  const included = <CheckIcon size={15} role="img" aria-label={label("included")} />;
  const price = (product: TierProduct | undefined, months: number, tier: PlanTier) => {
    const listed = product && displayPlan(product);
    return listed ? money(Math.round(renewalAmount(listed) / months), listed.currency) : tier.plan === "free" ? money(0) : "—";
  };
  const duration = ({ tier }: Column) => {
    const value = hours(tier.defaultSizeHours);
    if (locale !== "zh-CN") return once(tier, value);
    if (tier.plan === "free" && tier.trialDays > 0) return t("accountCenter.compare.trialHours", { hours: value });
    return once(tier, t("accountCenter.compare.duration", { hours: value }));
  };
  const priceRows: Row[] = [
    [label("monthly"), ({ month, tier }) => price(month, 1, tier)],
    [label("yearly"), ({ year, tier }) => price(year, 12, tier)],
  ];
  const usageRows: Row[] = [
    [label("minutes"), ({ tier }) => once(tier, count(tier.monthlyMinutes || tier.signupMinutes))],
    [label("hours"), duration],
    [
      label("overage"),
      ({ tier }) =>
        tier.plan === "free"
          ? label("overageFree")
          : t("accountCenter.compare.overagePrice", { price: hourlyPrice(size?.overageUsdPerHour ?? 0) }),
    ],
  ];
  const localRows: Row[] = [
    [label("ownComputer"), () => included],
    [label("ownModels"), () => included],
  ];
  if (!localAndModels) usageRows.push(...localRows);
  const computerRows: Row[] = [
    [label("running"), ({ tier }) => locale === "zh-CN"
      ? t("accountCenter.compare.computers", { count: tier.maxRunning })
      : count(tier.maxRunning)],
    [label("largest"), ({ tier }) => specText(t, largestSize(plans, tier.maxWeight)) || "—"],
  ];
  if (plans.tiers.some(tier => tier.diskTotalGib > 0)) {
    computerRows.push([label("diskTotal"), ({ tier }) => tier.diskTotalGib > 0 ? `${count(tier.diskTotalGib)} GB` : "—"]);
  }
  computerRows.push([label("disk"), ({ tier }) => `${count(tier.diskCapGib)} GB`]);
  if (planTier(plans, "free")?.idleDeletionDays) {
    computerRows.push([
      label("idle"),
      ({ tier }) => tier.plan === "free" ? t("accountCenter.compare.idleDays", { count: tier.idleDeletionDays }) : label("idleNever"),
    ]);
  }
  const groups = [
    { key: "pricing", heading: pricing, rows: priceRows },
    { key: "usage", heading: usage, rows: usageRows },
    { key: "computers", heading: computers, rows: computerRows },
    ...(localAndModels ? [{ key: "local", heading: localAndModels, rows: localRows }] : []),
  ];
  return (
    <section className="ac-compare">
      <div className="ac-compare-scroll" role="region" tabIndex={0} aria-label={title}>
        <table ref={table}>
          <colgroup>
            <col />
            {columns.map(({ key }) => <col key={key} data-tier={key} />)}
          </colgroup>
          <thead>
            <tr>
              <th scope="col">{title}</th>
              {columns.map(({ key, name }) => (
                <th key={key} scope="col" data-tier={key}>{name}</th>
              ))}
            </tr>
          </thead>
          {groups.map(({ key, heading, rows }) => (
            <tbody key={key}>
              {heading && (
                <tr className="ac-compare-group">
                  <th scope="rowgroup" colSpan={columns.length + 1}>{heading}</th>
                </tr>
              )}
              {rows.map(([name, value]) => (
                <tr key={name}>
                  <th scope="row">{name}</th>
                  {columns.map(column => (
                    <td key={column.key}>{value(column)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      </div>
    </section>
  );
}
