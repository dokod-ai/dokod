import { appLinkScheme } from "../../app/app-link.ts";

/**
 * Links that leave the web for an app on this Mac (`lark:`, `slack:`, `zoommtg:`…).
 *
 * Any page may ask, often from a hidden iframe and without a click, so nothing
 * starts until the person agrees — the same bargain a desktop browser offers.
 */
export type AppLinkDecision = "open" | "ask" | "refuse";

/** Schemes that read files, mount shares or run code instead of naming an app's content. */
const refusedSchemes = new Set([
  "about:",
  "afp:",
  "blob:",
  "chrome:",
  "data:",
  "devtools:",
  "disk:",
  "disks:",
  "file:",
  "ftp:",
  "javascript:",
  "nfs:",
  "shell:",
  "smb:",
  "vbscript:",
  "view-source:",
]);

export function decideAppLink(target: string): AppLinkDecision {
  let url: URL;
  try {
    url = new URL(target);
  } catch {
    return "refuse";
  }
  if (url.protocol === "http:" || url.protocol === "https:") return "refuse";
  if (refusedSchemes.has(url.protocol)) return "refuse";
  // Our own link only brings the window forward; asking about it is noise.
  if (url.protocol === `${appLinkScheme}:`) return "open";
  return "ask";
}

export interface AppLinkPrompt {
  /** The app's name as people know it. */
  readonly appName: string;
  /** Host of the page that asked, or an empty string when it has none. */
  readonly requester: string;
}

export interface AppLinkSystem {
  /** Name of the app that claims the link's scheme; empty when none does. */
  appNameFor(url: string): string;
  open(url: string): Promise<void>;
}

export interface AppLinkTab {
  /** False while an agent drives the tab or nobody can see it. */
  mayAsk(): boolean;
  confirm(prompt: AppLinkPrompt): Promise<boolean>;
}

/**
 * One tab's requests to start an app. A page gets one question per visit; after
 * the answer it must wait for the person to act, so a script cannot keep a
 * dialog in their face.
 */
export class AppLinkGate {
  private readonly tab: AppLinkTab;
  private readonly system: AppLinkSystem;
  private asking = false;
  private spent = false;

  constructor(tab: AppLinkTab, system: AppLinkSystem) {
    this.tab = tab;
    this.system = system;
  }

  /** The person clicked or typed in the page, or sent the tab somewhere. */
  renew(): void {
    this.spent = false;
  }

  async request(target: string, pageUrl: string): Promise<void> {
    const decision = decideAppLink(target);
    if (decision === "refuse" || !this.tab.mayAsk()) return;
    if (this.asking || this.spent) return;
    const appName = this.system.appNameFor(target).replace(/\.app$/iu, "").trim();
    if (appName === "") return;
    this.spent = true;
    if (decision === "ask") {
      this.asking = true;
      try {
        if (!(await this.tab.confirm({ appName, requester: hostOf(pageUrl) }))) return;
      } finally {
        this.asking = false;
      }
    }
    await this.system.open(target);
  }
}

function hostOf(pageUrl: string): string {
  try {
    return new URL(pageUrl).host;
  } catch {
    return "";
  }
}
