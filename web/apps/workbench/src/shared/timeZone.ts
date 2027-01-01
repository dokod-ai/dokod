/** The browser's IANA time zone, which days shown to the user are split by. */
export const localTimeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
