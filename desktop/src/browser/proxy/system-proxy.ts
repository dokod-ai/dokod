/**
 * Reads what the user's system does with proxies, as Chromium does by itself for a session
 * without rules, and tells when it changes. The dokod-proxy helper asks macOS.
 */

import { execFile, spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

import type { SystemProxy } from "./pac.ts";

/** Where a network finds its script when macOS is to discover it. */
const DISCOVERY_URL = "http://wpad/wpad.dat";

export interface SystemProxySource {
  read(): Promise<SystemProxy>;
  /** Calls `changed` when the settings or the network may have changed. Returns what ends that. */
  watch(changed: () => void): () => void;
}

type Settings = Readonly<Record<string, unknown>>;

/** `fetchScript` gets a script without any proxy, and `text` one that is in the settings themselves. */
export async function systemProxyOf(settings: Settings, fetchScript: (url: string) => Promise<string>): Promise<SystemProxy> {
  const on = (key: string) => Number(settings[key] ?? 0) !== 0;
  const text = (key: string) => (typeof settings[key] === "string" ? settings[key] : "");
  // The order in which Chromium tries them. One that cannot be loaded leaves it to the next.
  const scripts = [
    ...(on("ProxyAutoDiscoveryEnable") ? [() => fetchScript(DISCOVERY_URL)] : []),
    ...(on("ProxyAutoConfigEnable")
      ? [async () => text("ProxyAutoConfigJavaScript") || fetchScript(text("ProxyAutoConfigURLString"))]
      : []),
  ];
  for (const load of scripts) {
    const script = await load().catch(() => "");
    if (script.includes("FindProxyForURL")) return { kind: "script", text: script };
  }
  const proxy = (scheme: "HTTP" | "HTTPS" | "SOCKS", usualPort: number) => {
    const host = on(`${scheme}Enable`) ? text(`${scheme}Proxy`) : "";
    return host && `${host.includes(":") ? `[${host}]` : host}:${Number(settings[`${scheme}Port`]) || usualPort}`;
  };
  const [http, https, socks] = [proxy("HTTP", 80), proxy("HTTPS", 80), proxy("SOCKS", 1080)];
  if (!http && !https && !socks) return { kind: "direct" };
  const exceptions = Array.isArray(settings["ExceptionsList"]) ? settings["ExceptionsList"].filter((item) => typeof item === "string") : [];
  return {
    kind: "manual",
    ...(http ? { http } : {}),
    ...(https ? { https } : {}),
    ...(socks ? { socks } : {}),
    exceptions,
    excludeSimpleHostnames: on("ExcludeSimpleHostnames"),
  };
}

export function macSystemProxy(helper: string, fetchDirect: (url: string) => Promise<string>): SystemProxySource {
  const fetchScript = (url: string) => (url.startsWith("file:") ? readFile(fileURLToPath(url), "utf8") : fetchDirect(url));
  return {
    async read() {
      const output = await new Promise<string>((resolve, reject) => {
        execFile(helper, ["--settings"], { timeout: 5_000 }, (error, stdout) => (error ? reject(error) : resolve(stdout)));
      });
      return systemProxyOf(JSON.parse(output) as Settings, fetchScript);
    },
    watch(changed) {
      // It ends with its stdin, so also when this app does.
      const monitor = spawn(helper, ["--monitor"], { stdio: ["pipe", "pipe", "ignore"] });
      monitor.on("error", () => {});
      monitor.stdin.on("error", () => {});
      createInterface({ input: monitor.stdout }).on("line", (line) => {
        if (/^(?:proxy|route|wake)\b/u.test(line)) changed();
      });
      return () => monitor.stdin.end();
    },
  };
}
