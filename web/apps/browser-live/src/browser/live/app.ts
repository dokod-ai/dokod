import { DokodClientError, DokodServerError, isDokodErrorReason, type BrowserLiveView } from "@dokod/sdk";

// The dokod mobile App shows this page to a user who is signed in to the App, not to the page.
// The App gets the access to the one tab with its own sign-in and hands it over, so the
// sign-in itself never comes here. The address, the tabs and the menu are the App's own:
// the page only shows the picture, tells the App what is in it and does what its menu asks.

/** What the App answers: the access, or why there is none. */
type Answer = { id: number } & (
  | { view: BrowserLiveView }
  /** `reason` is that of the Server. Without one the App did not get through to it. */
  | { error: { reason?: string; message: string } }
);

/** What the App shows around the picture. */
export interface AppState {
  readonly tabs: readonly { readonly id: string; readonly title: string; readonly url: string }[];
  readonly shown: string;
  readonly canNavigate: boolean;
  readonly canClose: boolean;
  readonly canType: boolean;
}

/** What the user picked in the menu of the App. */
export type AppAction =
  | { type: "back" | "forward" | "reload" | "close_tab" | "text" | "info" | "blur" }
  | { type: "navigate"; url: string }
  | { type: "show_tab"; id: string };

export interface AppAround {
  open(resume: boolean, signal: AbortSignal): Promise<BrowserLiveView>;
  tell(state: AppState): void;
}

declare global {
  interface Window {
    /** Belongs to the web view of the App. */
    ReactNativeWebView?: { postMessage(message: string): void };
    /** The App calls these two. */
    dokodBrowserView?: (answer: Answer) => void;
    dokodBrowserAction?: (action: AppAction) => void;
  }
}

/** The App around this page, or undefined in a browser. */
export function appAround(params: URLSearchParams, act: (action: AppAction) => void): AppAround | undefined {
  const app = window.ReactNativeWebView;
  if (!app || params.get("app") !== "1") return undefined;
  let last = 0, told = "";
  const waiting = new Map<number, (answer: Answer) => void>();
  window.dokodBrowserView = (answer) => waiting.get(answer.id)?.(answer);
  window.dokodBrowserAction = act;
  return {
    open: (resume, signal) =>
      new Promise((resolve, reject) => {
        const id = ++last;
        signal.addEventListener("abort", () => {
          waiting.delete(id);
          reject(signal.reason);
        });
        waiting.set(id, (answer) => {
          waiting.delete(id);
          if ("view" in answer) return resolve(answer.view);
          const { reason, message } = answer.error;
          reject(
            reason
              ? new DokodServerError(message, 0, isDokodErrorReason(reason) ? reason : "UNKNOWN")
              : new DokodClientError(message, 0, "NETWORK_UNCONFIRMED"),
          );
        });
        app.postMessage(JSON.stringify({ type: "browser_view", id, resume }));
      }),
    tell(state) {
      const message = JSON.stringify({ type: "browser_state", ...state });
      if (message !== told) app.postMessage(told = message);
    },
  };
}
