import { proxy } from "valtio/vanilla";

/** The Threads of tabs that Agents control and that are at work now, as `BrowserWorkTracker` reads them. */
export const agentWorkStore = proxy<{ threadIds: readonly string[] }>({ threadIds: [] });
