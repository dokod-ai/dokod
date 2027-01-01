/** The scheme Feishu's own link page starts its Mac client with. */
const feishuScheme = "lark:";

const feishuLinkHosts = new Set(["applink.feishu.cn", "applink.larksuite.com"]);

export interface NativeAppLink {
  /** What the system is asked to open. */
  readonly url: string;
  /** The scheme an installed app must claim, as `getApplicationNameForProtocol` takes it. */
  readonly scheme: string;
}

/**
 * The installed-app form of a web link, or `null` when the shell knows no app
 * for it. The workbench only ever names the web address: the scheme, path and
 * parameter are rebuilt here from known parts, so a page cannot use this to
 * start any other app or hand Feishu anything but a chat to open.
 */
export function nativeAppLink(target: unknown): NativeAppLink | null {
  if (typeof target !== "string") return null;
  let url: URL;
  try {
    url = new URL(target);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.port || url.username || url.password) return null;
  if (!feishuLinkHosts.has(url.hostname) || url.pathname !== "/client/chat/open") return null;
  const chatId = url.searchParams.get("openChatId");
  if (!chatId || !/^oc_[A-Za-z0-9]+$/u.test(chatId)) return null;
  return {
    url: `${feishuScheme}//${url.hostname}/client/chat/open?openChatId=${chatId}`,
    scheme: `${feishuScheme}//`,
  };
}

/** The system calls behind the two bridge methods. */
export interface NativeAppSystem {
  /** The name of the app claiming a scheme, or "" when none does. */
  applicationName(scheme: string): string;
  open(url: string): Promise<void>;
}

export function canOpenNativeApp(target: unknown, system: NativeAppSystem): boolean {
  const link = nativeAppLink(target);
  return link !== null && system.applicationName(link.scheme) !== "";
}

/** Reports whether an app took the link; the page falls back to the web on `false`. */
export async function openNativeApp(target: unknown, system: NativeAppSystem): Promise<boolean> {
  const link = nativeAppLink(target);
  if (link === null || system.applicationName(link.scheme) === "") return false;
  try {
    await system.open(link.url);
    return true;
  } catch {
    return false;
  }
}
