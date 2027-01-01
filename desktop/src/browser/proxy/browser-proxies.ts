/**
 * The proxy rules of the local browser: which hosts go through a proxy that an Agent
 * published in its Workspace. All normal tabs share one set of rules, as they share their
 * sign-ins, and a private tab has its own. A later rule for the same hosts replaces the
 * earlier one. Nothing is saved: the rules end with the app.
 */

import { connect } from "node:net";
import type { Duplex } from "node:stream";

import { BrowserRpcError } from "../command/sock-rpc.ts";
import { ProxyEndedError, type ProxyConnection } from "./connection.ts";
import { pacScript, pacUrl } from "./pac.ts";
import { comparePatterns, findPattern, normalizePattern } from "./rules.ts";
import { ProxySplitter, SPLITTER_REALM, type Upstream } from "./splitter.ts";
import type { SystemProxySource } from "./system-proxy.ts";
import { dialTunnel, type ResolveProxy, type Tunnel } from "./tunnel.ts";

export const MAX_PROXY_RULES = 64;
const CHECK_INTERVAL_MS = 60_000;
// What a certificate verifier of Electron answers.
const TRUSTED = 0;
const CHROMIUM_DECIDES = -3;

/** What this uses of an Electron session. */
export interface ProxiedSession {
  setCertificateVerifyProc(verify: (request: { readonly hostname: string }, done: (result: number) => void) => void): void;
  setProxy(config: { mode: "system" } | { mode: "pac_script"; pacScript: string }): Promise<void>;
  forceReloadProxyConfig(): Promise<void>;
}

export interface BrowserProxiesOptions {
  readonly sessionOf: (partition: string) => ProxiedSession;
  /** Asks the Server. Throws ProxyEndedError when the proxy_id has ended. */
  readonly connect: (proxyId: string) => Promise<ProxyConnection>;
  /** The ID of this Mac, if it is connected to dokod. */
  readonly computerId: () => Promise<string | undefined>;
  readonly systemProxy: SystemProxySource;
  /** How this Mac reaches a URL without any of these rules. */
  readonly resolveProxy: ResolveProxy;
}

interface ProxyTarget {
  readonly proxyId: string;
  readonly port: number;
  /** Absent when the proxy listens on this Mac. */
  readonly tunnel?: Tunnel;
}

/** Rules that can be set: the hosts are valid and the proxy_id holds. */
export interface ProxyPlan extends ProxyTarget {
  readonly patterns: readonly string[];
}

export interface ProxyRule extends ProxyTarget {
  readonly pattern: string;
  /** False once the proxy_id has ended. Its hosts then go where they always went. */
  readonly active: boolean;
}

interface ProxiedPartition {
  readonly splitter: ProxySplitter;
  rules: ReadonlyMap<string, ProxyRule>;
  /** The configuration that the session has. */
  applied: string;
  /** Active patterns last confirmed applied to the Electron session (covers in-flight transitions). */
  appliedPatterns: readonly string[];
}

/** Whistle and the like listen on 127.0.0.1 or ::1. */
function dialLoopback(port: number): Upstream {
  return {
    key: String(port),
    dial: (signal) =>
      new Promise<Duplex>((resolve, reject) => {
        const socket = connect({ host: "localhost", port, noDelay: true, signal });
        socket.once("error", reject);
        socket.once("connect", () => {
          socket.off("error", reject);
          resolve(socket);
        });
      }),
  };
}

export class BrowserProxies {
  private readonly options: BrowserProxiesOptions;
  private readonly partitions = new Map<string, ProxiedPartition>();
  /** Changes run one after another, so that the session ends with the configuration of the last. */
  private tail: Promise<unknown> = Promise.resolve();
  private checkTimer: ReturnType<typeof setInterval> | null = null;
  private stopWatching: (() => void) | null = null;

  constructor(options: BrowserProxiesOptions) {
    this.options = options;
  }

  async plan(rawDomains: readonly string[], proxyId: string): Promise<ProxyPlan> {
    const patterns = this.patternsOf(rawDomains);
    const [{ computerId, port, tunnel }, ownId] = await Promise.all([this.options.connect(proxyId), this.options.computerId()]);
    return { patterns, proxyId, port, ...(computerId === ownId ? {} : { tunnel }) };
  }

  /** Sends the hosts through the proxy from now on. `wanted` says no when the tab has closed meanwhile. */
  async set(partition: string, { patterns, ...target }: ProxyPlan, wanted: () => boolean = () => true): Promise<void> {
    await this.change(partition, (rules) => {
      if (!wanted()) throw new BrowserRpcError("TAB_CLOSED", "The tab has closed.");
      for (const pattern of patterns) rules.set(pattern, { ...target, pattern, active: true });
      if (rules.size > MAX_PROXY_RULES) throw new BrowserRpcError("INVALID_ARGUMENT", `There can be ${MAX_PROXY_RULES} rules. Remove some first.`);
    });
  }

  async remove(partition: string, rawDomains: readonly string[]): Promise<void> {
    const patterns = this.patternsOf(rawDomains);
    await this.change(partition, (rules) => {
      for (const pattern of patterns) rules.delete(pattern);
    });
  }

  list(partition: string): ProxyRule[] {
    return [...(this.partitions.get(partition)?.rules.values() ?? [])].sort((a, b) => comparePatterns(a.pattern, b.pattern));
  }

  /** Forgets a private space. */
  async clear(partition: string): Promise<void> {
    await this.change(partition, (rules) => rules.clear());
    await this.exclusively(async () => {
      const proxied = this.partitions.get(partition);
      this.partitions.delete(partition);
      await proxied?.splitter.stop();
    });
  }

  /** Whether a certificate that nobody vouches for is fine: Whistle and dev servers sign their own. */
  accepts(partition: string, host: string): boolean {
    const rules = this.partitions.get(partition)?.rules;
    return rules !== undefined && findPattern(activeOf(rules).keys(), host) !== undefined;
  }

  /** Whether a landed HTTP(S) page URL goes through an active (or still-unloading) dev proxy rule of `partition`. */
  matchesUrl(partition: string, url: string): boolean {
    const parsed = URL.parse(url);
    if (!parsed || (parsed.protocol !== "http:" && parsed.protocol !== "https:")) return false;
    if (!parsed.hostname) return false;
    const proxied = this.partitions.get(partition);
    if (!proxied) return false;
    return (
      findPattern(activeOf(proxied.rules).keys(), parsed.hostname) !== undefined ||
      findPattern(proxied.appliedPatterns, parsed.hostname) !== undefined
    );
  }

  /** The answer when Chromium asks for the password of a proxy, or undefined if that is not one of these. */
  credentials(auth: { readonly isProxy: boolean; readonly host: string; readonly port: number; readonly realm: string }): { readonly username: string; readonly password: string } | undefined {
    if (!auth.isProxy || auth.host !== "127.0.0.1" || auth.realm !== SPLITTER_REALM) return undefined;
    return [...this.partitions.values()].find(({ splitter }) => splitter.port === auth.port)?.splitter;
  }

  async shutdown(): Promise<void> {
    this.follow(false);
    await Promise.all([...this.partitions.values()].map(({ splitter }) => splitter.stop()));
  }

  private patternsOf(domains: readonly string[]): string[] {
    if (domains.length === 0) throw new BrowserRpcError("INVALID_ARGUMENT", "Name at least one domain.");
    return domains.map((domain) => {
      const pattern = normalizePattern(domain);
      if (!pattern) throw new BrowserRpcError("INVALID_ARGUMENT", `Invalid domain ${JSON.stringify(domain)}. Give a hostname such as app.example.com, or *.staging.example.com.`);
      return pattern;
    });
  }

  private exclusively<T>(run: () => Promise<T>): Promise<T> {
    const result = this.tail.then(run);
    this.tail = result.catch(() => {});
    return result;
  }

  private change(partition: string, edit: (rules: Map<string, ProxyRule>) => void): Promise<void> {
    return this.exclusively(async () => {
      const before = this.partitions.get(partition);
      const rules = new Map(before?.rules);
      edit(rules);
      if (!before && rules.size === 0) return;
      const proxied = before ?? await this.start(partition);
      const old = proxied.rules;
      proxied.rules = rules;
      try {
        await this.apply(partition, proxied);
      } catch (error) {
        proxied.rules = old;
        await this.apply(partition, proxied).catch(() => {});
        throw error;
      }
      this.follow([...this.partitions.values()].some((other) => activeOf(other.rules).size > 0));
    });
  }

  /** Until its first rule, a session has no trace of all this. */
  private async start(partition: string): Promise<ProxiedPartition> {
    const proxied: ProxiedPartition = { splitter: new ProxySplitter(), rules: new Map(), applied: "", appliedPatterns: [] };
    await proxied.splitter.start();
    this.partitions.set(partition, proxied);
    this.options.sessionOf(partition).setCertificateVerifyProc(({ hostname }, done) => done(this.accepts(partition, hostname) ? TRUSTED : CHROMIUM_DECIDES));
    return proxied;
  }

  private upstreamOf({ port, tunnel }: ProxyTarget): Upstream {
    if (!tunnel) return dialLoopback(port);
    return {
      key: `${port} ${tunnel.url} ${tunnel.token}`,
      dial: (signal) => dialTunnel(tunnel, port, this.options.resolveProxy, signal),
    };
  }

  /** Makes the session follow the rules. The splitter comes first: it refuses hosts it does not know. */
  private async apply(partition: string, proxied: ProxiedPartition): Promise<void> {
    const { splitter, rules } = proxied;
    const active = activeOf(rules);
    const patterns = [...active.keys()];
    splitter.setRules(new Map([...active].map(([pattern, rule]) => [pattern, this.upstreamOf(rule)])));
    const script = patterns.length > 0 ? pacScript(patterns, splitter.port, await this.options.systemProxy.read()) : "";
    if (script === proxied.applied) {
      proxied.appliedPatterns = patterns;
      return;
    }
    const target = this.options.sessionOf(partition);
    await target.setProxy(script ? { mode: "pac_script", pacScript: pacUrl(script) } : { mode: "system" });
    // A new session can go on with the old configuration for a moment without this.
    await target.forceReloadProxyConfig();
    proxied.applied = script;
    proxied.appliedPatterns = patterns;
  }

  /** While there are rules, watches the settings of the user, and whether each proxy_id still holds. */
  private follow(on: boolean): void {
    if (on === (this.checkTimer !== null)) return;
    if (on) {
      this.stopWatching = this.options.systemProxy.watch(() => void this.applyAll());
      this.checkTimer = setInterval(() => void this.check(), CHECK_INTERVAL_MS);
      this.checkTimer.unref?.();
      return;
    }
    clearInterval(this.checkTimer!);
    this.checkTimer = null;
    this.stopWatching?.();
    this.stopWatching = null;
  }

  private async applyAll(): Promise<void> {
    await this.exclusively(async () => {
      for (const [partition, proxied] of this.partitions) await this.apply(partition, proxied);
    }).catch((error: unknown) => console.warn("Could not follow the proxy settings", error instanceof Error ? error.message : error));
  }

  /**
   * Asks the Server again about each proxy_id. Nothing else refuses a withdrawn one when the
   * proxy listens on this Mac, past the tunnel. Rules stay when the Server cannot be reached.
   */
  async check(): Promise<void> {
    const ids = new Set([...this.partitions.values()].flatMap(({ rules }) => [...activeOf(rules).values()].map(({ proxyId }) => proxyId)));
    const ended = new Set<string>();
    await Promise.all([...ids].map(async (proxyId) => {
      try {
        await this.options.connect(proxyId);
      } catch (error) {
        if (error instanceof ProxyEndedError) ended.add(proxyId);
      }
    }));
    for (const [partition, { rules }] of [...this.partitions]) {
      if (![...rules.values()].some(({ active, proxyId }) => active && ended.has(proxyId))) continue;
      await this.change(partition, (current) => {
        for (const [pattern, rule] of current) if (ended.has(rule.proxyId)) current.set(pattern, { ...rule, active: false });
      }).catch((error: unknown) => console.warn("Could not end a proxy rule", error instanceof Error ? error.message : error));
    }
    // Also gets a script of the user that could not be loaded before.
    await this.applyAll();
  }
}

function activeOf(rules: ReadonlyMap<string, ProxyRule>): Map<string, ProxyRule> {
  return new Map([...rules].filter(([, { active }]) => active).sort(([a], [b]) => comparePatterns(a, b)));
}
