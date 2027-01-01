import type { CatalogProduct } from "@dokod/sdk/account-center";
import { formatLocaleDateTime, formatLocaleNumber, type DokodTranslateFn } from "../../../../i18n";
import { currencyFormat } from "../../domain/center";
import type { ComputerSizeOffer } from "../../domain/plans";

export function money(cents: number, currency = "usd", fixed = false) {
  return formatLocaleNumber(cents / 100, currencyFormat(cents, currency, fixed));
}

/** A price per hour, to a tenth of a cent: the smallest size costs $0.075. */
export const hourlyPrice = (usd: number) =>
  formatLocaleNumber(usd, { ...currencyFormat(0, "usd", true), maximumFractionDigits: 3 });

/** What usage cost, to the cent; a dash when it is not known. */
export function usageCost(usd: number | undefined) {
  if (usd === undefined) return "—";
  const cents = (value: number) => formatLocaleNumber(value, currencyFormat(0, "usd", true));
  return usd > 0 && usd < 0.01 ? "<" + cents(0.01) : cents(usd);
}

// "18.4M" in every language: token counts are read in K and M.
export const shortTokens = (n: number) => formatLocaleNumber(n, { notation: "compact", maximumFractionDigits: 1 }, "en");

export function points(amount: number) {
  return formatLocaleNumber(amount, {
    maximumFractionDigits: Math.abs(amount) > 0 && Math.abs(amount) < 0.01 ? 6 : 2,
  });
}

// Date-only filter values are local calendar dates, not UTC instants.
export function displayDate(value: string) {
  if (!value) return "";
  return formatLocaleDateTime(value.length === 10 ? value + "T00:00:00" : value, {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
}

/** The month and day of a calendar date, YYYY-MM-DD. */
export const day = (date: string) => formatLocaleDateTime(date + "T00:00:00", { month: "2-digit", day: "2-digit" });

/** How long credits bought with this top-up last, as the catalog sets it. */
export function topupValidity(t: DokodTranslateFn, product: Pick<CatalogProduct, "credits_expire_months" | "credits_expire_days">) {
  if (product.credits_expire_months) return t("accountCenter.validMonths", { n: product.credits_expire_months });
  if (product.credits_expire_days) return t("accountCenter.validDays", { n: product.credits_expire_days });
  return t("accountCenter.forever");
}

export const specText = (t: DokodTranslateFn, size: Pick<ComputerSizeOffer, "cpuCount" | "memoryMib"> | undefined) =>
  size ? t("accountCenter.spec", { cpu: size.cpuCount, memory: size.memoryMib / 1024 }) : "";

/** A published size code such as "4C8G" as the interface writes it; anything else as it is. */
export function specCodeText(t: DokodTranslateFn, code: string) {
  const [, cpu, memory] = /^(\d+)C(\d+)G$/.exec(code) ?? [];
  return cpu && memory ? t("accountCenter.spec", { cpu, memory }) : code;
}

/** Hours to one decimal below ten, whole from there: "3.3", "125". */
export const hours = (value: number) => formatLocaleNumber(value, { maximumFractionDigits: value < 10 ? 1 : 0 });
