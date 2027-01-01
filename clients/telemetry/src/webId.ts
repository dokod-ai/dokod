const WEB_ID_RE = /^[1-8]\d{18}$/;

/**
 * Makes a DataFinder `web_id`, which must be purely numeric. 19 digits starting with 1–8 fit a
 * signed 64-bit integer and are what DataFinder's own Web SDK makes when it generates one locally.
 */
export function createWebId(): string {
  const digit = (from: number, to: number) => from + Math.floor(Math.random() * (to - from + 1));
  return `${digit(1, 8)}${Array.from({ length: 18 }, () => digit(0, 9)).join("")}`;
}

/** Whether a stored value is a `web_id` that `createWebId()` could have made. */
export function isWebId(value: unknown): value is string {
  return typeof value === "string" && WEB_ID_RE.test(value);
}
