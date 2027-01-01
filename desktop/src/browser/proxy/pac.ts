/**
 * The proxy configuration of a browser session that has rules. Chromium takes one
 * configuration, so this script has the rules and what the user's system does with every
 * other site. Those sites never reach dokod's own proxy.
 */

export type SystemProxy =
  | { readonly kind: "direct" }
  | {
      readonly kind: "manual";
      /** host:port of each proxy. */
      readonly http?: string;
      readonly https?: string;
      readonly socks?: string;
      /** Hosts that go around the proxies, as macOS writes them: `*.local`, `169.254/16`, `example.com:8080`. */
      readonly exceptions: readonly string[];
      readonly excludeSimpleHostnames: boolean;
    }
  | { readonly kind: "script"; readonly text: string };

// These run in the PAC engine of Chromium, which has no URL, and may be older than Node.
const manualScript = `
function __number(ip) {
  var p = ip.split('.');
  while (p.length < 4) p.push('0');
  return ((+p[0] << 24) | (+p[1] << 16) | (+p[2] << 8) | +p[3]) >>> 0;
}
function __excepted(host, port) {
  if (__system.excludeSimpleHostnames && host.indexOf('.') < 0 && host.indexOf(':') < 0) return true;
  for (var i = 0; i < __system.exceptions.length; i++) {
    var rule = __system.exceptions[i].toLowerCase();
    var range = /^([\\d.]+)\\/(\\d+)$/.exec(rule);
    if (range) {
      if (!/^\\d+\\.\\d+\\.\\d+\\.\\d+$/.test(host)) continue;
      var size = Math.pow(2, 32 - range[2]);
      if (Math.floor(__number(host) / size) === Math.floor(__number(range[1]) / size)) return true;
      continue;
    }
    var withPort = /^([^:]+):(\\d+)$/.exec(rule);
    if (withPort) {
      if (withPort[2] !== port) continue;
      rule = withPort[1];
    }
    if (shExpMatch(host, rule.charAt(0) === '.' ? '*' + rule : rule)) return true;
  }
  return false;
}
function __others(url, host) {
  var scheme = url.substring(0, url.indexOf(':'));
  var port = /^[a-z]+:\\/\\/(?:\\[[^\\]]*\\]|[^:\\/]*):(\\d+)/.exec(url);
  if (__excepted(host, port ? port[1] : scheme === 'http' || scheme === 'ws' ? '80' : '443')) return 'DIRECT';
  var http = __system.http && 'PROXY ' + __system.http;
  var https = __system.https && 'PROXY ' + __system.https;
  var socks = __system.socks && 'SOCKS5 ' + __system.socks;
  if (scheme === 'http') return http || socks || 'DIRECT';
  if (scheme === 'https') return https || socks || 'DIRECT';
  return socks || https || http || 'DIRECT';
}`;

function othersScript(system: SystemProxy): string {
  switch (system.kind) {
    case "direct": return "function __others() { return 'DIRECT'; }";
    case "manual": return `var __system = ${JSON.stringify(system)};${manualScript}`;
    // The script of the user keeps its own names.
    case "script": return `var __others = (function () {\n${system.text}\n;return FindProxyForURL;})();`;
  }
}

/** `patterns` are sorted. Their hosts have no other route, so a proxy that is down never sends them to the live site. */
export function pacScript(patterns: readonly string[], port: number, system: SystemProxy): string {
  return `${othersScript(system)}
var __patterns = ${JSON.stringify(patterns)};
FindProxyForURL = function (url, host) {
  var name = host.toLowerCase().replace(/\\.$/, '');
  for (var i = 0; i < __patterns.length; i++) {
    var p = __patterns[i];
    if (p.indexOf('*.') === 0 ? name === p.slice(2) || name.slice(1 - p.length) === p.slice(1) : name === p) return 'PROXY 127.0.0.1:${port}';
  }
  return __others(url, host);
};`;
}

export function pacUrl(script: string): string {
  return `data:application/x-ns-proxy-autoconfig;base64,${Buffer.from(script).toString("base64")}`;
}
