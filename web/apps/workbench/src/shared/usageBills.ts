import { stripWorkbenchPrefix } from "./workbenchBase.ts";

/** The usage page, and its bills. */
export const USAGE_PATH = "/usage";
export const USAGE_BILLS_PATH = `${USAGE_PATH}?tab=bills`;

/** Whether this address shows the bills of the usage page. */
export const isUsageBills = (pathname: string, search: string) =>
  stripWorkbenchPrefix(pathname) === USAGE_PATH && new URLSearchParams(search).get("tab") === "bills";
