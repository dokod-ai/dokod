import {
  app,
  dialog,
  shell,
  type BaseWindow,
  type Session,
  type WebContents,
} from "electron";

import { text } from "../../app/i18n/current.ts";
import { opensExternally } from "../../app/navigation.ts";
import { AppLinkGate, type AppLinkSystem } from "./app-links.ts";

const system: AppLinkSystem = {
  appNameFor: (url) => app.getApplicationNameForProtocol(url),
  open: (url) => shell.openExternal(url),
};

const gates = new WeakMap<WebContents, AppLinkGate>();

/**
 * Lets a tab ask to start apps. `windowForPrompt` returns the window the person
 * is looking at the tab in, or null when the tab must not ask at all.
 */
export function allowAppLinks(
  contents: WebContents,
  windowForPrompt: () => BaseWindow | null,
): void {
  const gate = new AppLinkGate(
    {
      mayAsk: () => windowForPrompt() !== null,
      confirm: async ({ appName, requester }) => {
        const window = windowForPrompt();
        if (!window) return false;
        const { response } = await dialog.showMessageBox(window, {
          message: text.openApp.title(appName),
          detail: text.openApp.detail(requester),
          buttons: [text.cancel, text.openApp.open(appName)],
          // The page raises this on its own schedule, so a Return meant for
          // something else must not start an app.
          defaultId: 0,
          cancelId: 0,
        });
        return response === 1;
      },
    },
    system,
  );
  gates.set(contents, gate);
  contents.on("before-mouse-event", (_event, mouse) => {
    if (mouse.type === "mouseDown") gate.renew();
  });
  contents.on("before-input-event", (_event, input) => {
    if (input.type === "keyDown") gate.renew();
  });
  contents.on("did-start-navigation", (details) => {
    // No initiator means the shell loaded it for the person (address bar, a
    // link in the workbench, reload); a page reloading itself earns nothing.
    if (details.isMainFrame && !details.isSameDocument && !details.initiator) gate.renew();
  });
}

function requestAppLink(contents: WebContents, target: string, pageUrl: string): void {
  void gates.get(contents)?.request(target, pageUrl).catch((error: unknown) => {
    console.warn("Could not open an app link", error instanceof Error ? error.message : error);
  });
}

/** A top-level navigation or popup that points outside the web. */
export function leaveWeb(contents: WebContents, target: string): void {
  // Mail and phone links name an address, not an app's content.
  if (opensExternally(target)) void shell.openExternal(target);
  else requestAppLink(contents, target, contents.getURL());
}

/**
 * Sites get only the permissions an agent granted on a tab it controls.
 * Chromium also routes app links here, including the ones from iframes that
 * never reach `will-navigate`; those become a question.
 */
export function installPermissionPolicy(
  target: Session,
  isGranted: (contents: WebContents, permission: string, origin: string) => boolean,
  /** Whether the host may film the page at the moment. */
  isRecorded: (contents: WebContents) => boolean,
): void {
  target.setPermissionRequestHandler((contents, permission, callback, details) => {
    if (permission === "openExternal") {
      // Always refused to Chromium: the gate opens the link itself once agreed.
      callback(false);
      if ("externalURL" in details && details.externalURL) {
        requestAppLink(contents, details.externalURL, details.requestingUrl);
      }
      return;
    }
    // Chromium asks the page that is filmed. The other side is our recorder only when it is a local file, which no tab shows.
    if (permission === "display-capture") {
      return callback("securityOrigin" in details && details.securityOrigin === "file:///" && contents !== null && isRecorded(contents));
    }
    const origin = URL.parse(details.requestingUrl)?.origin;
    callback(origin !== undefined && contents !== null && isGranted(contents, permission, origin));
  });
}
