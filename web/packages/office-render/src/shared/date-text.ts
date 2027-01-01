const MONTH = new Intl.DateTimeFormat("en-US", {
  month: "long",
  timeZone: "UTC"
});
const WEEKDAY = new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC",
  weekday: "long"
});
const LITERALS = /"[^"]*"|\\.|\[[^\]]*\]|[_*]./gu;
// An m next to hours or seconds is a minute.
const TOKENS =
  /"([^"]*)"|\\(.)|\[[^\]]*\]|[_*].|((?<=h[^a-z]*)mm?|mm?(?=[^a-z]*s))|y+|m+|d+|h+|s+|am\/pm/giu;

/** The text of an Excel serial date, or undefined when the format is not a date. */
export function dateText(
  serial: number | undefined,
  formatCode: string | undefined,
  date1904 = false
): string | undefined {
  const format = formatCode?.split(";")[0] ?? "";
  const units = format.replace(LITERALS, "");
  if (
    serial === undefined ||
    serial < 0 ||
    !/[ymdhs]/iu.test(units) ||
    /[0#?]/u.test(units) ||
    /\[[hms]+\]/iu.test(format)
  ) {
    return undefined;
  }

  const days = serial + (date1904 ? 1462 : 0);
  const date = new Date(
    Date.UTC(1899, 11, 30) + Math.round(days * 86_400) * 1000
  );
  const hours = date.getUTCHours();
  return format.replace(
    TOKENS,
    (token: string, quoted?: string, escaped?: string, minute?: string) => {
      const number = (value: number) =>
        String(value).padStart(token.length, "0");
      if (minute) {
        return number(date.getUTCMinutes());
      }
      switch (token.toLowerCase()) {
        case "yyyy":
          return number(date.getUTCFullYear());
        case "yy":
          return number(date.getUTCFullYear() % 100);
        case "mmmm":
          return MONTH.format(date);
        case "mmm":
          return MONTH.format(date).slice(0, 3);
        case "mm":
        case "m":
          return number(date.getUTCMonth() + 1);
        case "dddd":
          return WEEKDAY.format(date);
        case "ddd":
          return WEEKDAY.format(date).slice(0, 3);
        case "dd":
        case "d":
          return number(date.getUTCDate());
        case "hh":
        case "h":
          return number(/am\/pm/iu.test(units) ? hours % 12 || 12 : hours);
        case "ss":
        case "s":
          return number(date.getUTCSeconds());
        case "am/pm":
          return hours < 12 ? "AM" : "PM";
        default:
          return quoted ?? escaped ?? "";
      }
    }
  );
}
