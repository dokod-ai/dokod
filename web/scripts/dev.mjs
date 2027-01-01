import { createHash, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { createServer as createHttpServer } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { extname, join, resolve, sep } from 'node:path';
import { Readable } from 'node:stream';
import { connect as connectTls } from 'node:tls';
import { brotliDecompressSync, gunzipSync, inflateSync } from 'node:zlib';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build as esbuild } from 'esbuild';
import { blogFiles } from '../apps/landing/scripts/blog.mjs';
import { LOCALES, route } from '../apps/landing/src/landing/i18n/registry.ts';
import { acquireDokodProject } from './whistle-project.mjs';

const web = fileURLToPath(new URL('..', import.meta.url));
const app = resolve(web, 'apps/workbench');
const webConfigPath = resolve(app, 'static/web-config.json');
const landingDir = resolve(web, 'apps/landing/src/landing');
const sdkDir = resolve(web, '../clients/sdk');
const sdkPackageJsonPath = resolve(sdkDir, 'package.json');
const sdkSrcDir = resolve(sdkDir, 'src');
const landingPaths = LOCALES.map(route);
// Rendered from source on every request, so copy edits show on refresh.
async function landingModule(name) {
  const { outputFiles } = await esbuild({
    entryPoints: [resolve(landingDir, name)],
    bundle: true, format: 'esm', platform: 'node', target: 'node22', write: false,
  });
  return import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString('base64')}`);
}
async function landingPage(pathname) {
  const { localeAt, render } = await landingModule('render.ts');
  return render(await readFile(resolve(landingDir, 'index.html'), 'utf8'), localeAt(pathname) ?? localeAt('/'));
}
const landingMimeTypes = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
};
const args = process.argv.slice(2);
let port = 8080;
let whistle = false;
let whistleOrigin = 'http://127.0.0.1:8899';
let apiOrigin = null;
let apiHeaders = [];
let realtimePort = 8443;
let storagePort = 8445;
for (let index = 0; index < args.length; index++) {
  switch (args[index]) {
    case '--whistle': whistle = true; break;
    case '--port': port = Number(args[++index]); break;
    case '--whistle-origin': whistleOrigin = args[++index]; break;
    case '--api': apiOrigin = args[++index]; break;
    case '--realtime-port': realtimePort = Number(args[++index]); break;
    case '--storage-port': storagePort = Number(args[++index]); break;
    case '--api-header': {
      const entry = args[++index];
      const separator = entry?.indexOf(':') ?? -1;
      if (!entry || separator < 1) throw new Error('--api-header expects "Name: value"');
      const name = entry.slice(0, separator).trim();
      const value = entry.slice(separator + 1).trim();
      if (!name || !value) throw new Error('--api-header expects "Name: value"');
      apiHeaders.push({ name, value });
      break;
    }
    case '--help':
      process.stdout.write('pnpm dev [--port 8080] [--realtime-port 8443] [--storage-port 8445] [--whistle] [--whistle-origin http://127.0.0.1:8899] [--api http://127.0.0.1:18100] [--api-header "Name: value"]\n');
      process.exit(0);
    default: throw new Error(`Unknown development option: ${args[index]}`);
  }
}
if (apiHeaders.length > 0 && apiOrigin !== null && !/^https?:\/\//.test(apiOrigin)) throw new Error('--api expects an http(s) origin');
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Development port must be an integer between 1024 and 65535');
if (!Number.isInteger(realtimePort) || realtimePort < 1024 || realtimePort > 65535) throw new Error('Realtime port must be an integer between 1024 and 65535');
if (!Number.isInteger(storagePort) || storagePort < 1024 || storagePort > 65535) throw new Error('Storage proxy port must be an integer between 1024 and 65535');
const { origin: publicOrigin, hostname: publicHostname, host: publicHost } = new URL(
  JSON.parse(await readFile(webConfigPath, 'utf8')).publicOrigin,
);
const appConfigPath = resolve(app, 'static/web-config.app.json');
const appOrigin = new URL(JSON.parse(await readFile(appConfigPath, 'utf8')).publicOrigin);
const whistleHostnames = [publicHostname, appOrigin.hostname];
// Workspace preview URLs preserve `<id>-preview.dokod.ai` as the Host header.
const allowedHosts = [...whistleHostnames, '.dokod.ai'];
const publicWebSocketOrigin = `wss://${publicHost}`;
const localOrigin = `http://127.0.0.1:${port}`;
const require = createRequire(resolve(app, 'package.json'));
const { createServer } = await import(pathToFileURL(require.resolve('vite')).href);
const owner = randomUUID();
let project;
let server;
let realtimeServer;
const realtimeSockets = new Set();
let storageProxyServer;
// The attachment URL validators require https, so the proxy speaks https too.
const storageProxyOrigin = `https://127.0.0.1:${storagePort}`;
// The signed storage URLs only answer CORS for the production workbench origin,
// so the browser cannot fetch them from localhost. Local previews read through
// this loopback proxy instead, and API responses are rewritten to point at it.
function loopbackCertificate() {
  const dir = mkdtempSync(join(tmpdir(), 'dokod-web-dev-cert-'));
  try {
    execFileSync('openssl', [
      'req', '-x509', '-newkey', 'rsa:2048', '-nodes',
      '-keyout', join(dir, 'key.pem'), '-out', join(dir, 'cert.pem'),
      '-days', '30', '-subj', '/CN=127.0.0.1',
      '-addext', 'subjectAltName=IP:127.0.0.1,DNS:localhost',
    ], { stdio: 'ignore' });
    return { key: readFileSync(join(dir, 'key.pem')), cert: readFileSync(join(dir, 'cert.pem')) };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
function rewriteStorageOrigin(text) {
  return text.replaceAll('https://storage.googleapis.com', storageProxyOrigin);
}
async function startStorageProxy() {
  storageProxyServer = createHttpsServer(loopbackCertificate(), async (request, response) => {
    response.setHeader('Access-Control-Allow-Origin', '*');
    response.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
    response.setHeader('Access-Control-Allow-Headers', '*');
    if (request.method === 'OPTIONS') { response.statusCode = 204; response.end(); return; }
    if (request.method !== 'GET' && request.method !== 'HEAD') { response.statusCode = 405; response.end(); return; }
    try {
      const headers = {};
      for (const name of ['range', 'if-range', 'if-none-match', 'if-modified-since']) {
        if (request.headers[name]) headers[name] = request.headers[name];
      }
      const upstream = await fetch(`https://storage.googleapis.com${request.url}`, { method: request.method, headers });
      response.statusCode = upstream.status;
      for (const name of ['content-type', 'content-length', 'content-range', 'accept-ranges', 'etag', 'last-modified', 'cache-control', 'content-disposition']) {
        const value = upstream.headers.get(name);
        if (value) response.setHeader(name, value);
      }
      if (request.method === 'HEAD' || !upstream.body) { response.end(); return; }
      Readable.fromWeb(upstream.body).pipe(response);
    } catch (error) {
      report('storage_proxy_failed', { message: error.message });
      response.statusCode = 502;
      response.end();
    }
  });
  storageProxyServer.on('error', (error) => report('storage_proxy_failed', { message: error.message }));
  await new Promise((resolve, reject) => {
    storageProxyServer.once('error', reject);
    storageProxyServer.listen(storagePort, '127.0.0.1', () => {
      storageProxyServer.off('error', reject);
      resolve();
    });
  });
}
function rewriteStorageResponse(proxyRes, response) {
  const type = String(proxyRes.headers['content-type'] ?? '');
  if (!/application\/json/i.test(type)) {
    response.writeHead(proxyRes.statusCode ?? 502, proxyRes.headers);
    proxyRes.pipe(response);
    return;
  }
  const chunks = [];
  proxyRes.on('data', (chunk) => chunks.push(chunk));
  proxyRes.on('end', () => {
    const headers = { ...proxyRes.headers };
    let body = Buffer.concat(chunks);
    try {
      const encoding = headers['content-encoding'];
      const decoded = encoding === 'gzip' ? gunzipSync(body)
        : encoding === 'br' ? brotliDecompressSync(body)
        : encoding === 'deflate' ? inflateSync(body)
        : body;
      const text = decoded.toString('utf8');
      if (text.includes('https://storage.googleapis.com')) {
        body = Buffer.from(rewriteStorageOrigin(text), 'utf8');
        delete headers['content-encoding'];
      }
    } catch {}
    delete headers['transfer-encoding'];
    headers['content-length'] = String(body.length);
    response.writeHead(proxyRes.statusCode ?? 502, headers);
    response.end(body);
  });
  proxyRes.on('error', () => response.destroy());
}
let closing;
let initializing = true;
let stopRequested = false;
const httpServer = createHttpServer((request, response) => {
  server.middlewares(request, response, () => { response.statusCode = 404; response.end(); });
});
function report(event, fields = {}) {
  console.log('[dokod-web-dev] ' + JSON.stringify({ event, ...fields }));
}
function loadDevSessionId() {
  for (const host of ['127.0.0.1', 'localhost']) {
    const origin = `http://${host}:${port}`;
    const dir = createHash('sha256').update(origin).digest('hex');
    try {
      const session = JSON.parse(readFileSync(join(homedir(), '.dokod', 'desktop-dev', dir, 'auth.json'), 'utf8'));
      if (session?.dokodOrigin === origin && typeof session.sessionId === 'string') return session.sessionId;
    } catch {}
  }
  return undefined;
}

function parseCookieHeader(header) {
  const cookies = {};
  for (const part of (header ?? '').split(';')) {
    const index = part.indexOf('=');
    if (index < 1) continue;
    cookies[part.slice(0, index).trim()] = part.slice(index + 1).trim();
  }
  return cookies;
}

// The realtime gateway accepts only the production workbench Origin and reads
// the same-site session cookie. Local development reaches it through this
// loopback relay so the page keeps its own origin and cookie.
async function startRealtimeRelay() {
  realtimeServer = createHttpsServer(loopbackCertificate());
  realtimeServer.on('connection', (socket) => {
    realtimeSockets.add(socket);
    socket.on('close', () => realtimeSockets.delete(socket));
  });
  realtimeServer.on('upgrade', (request, clientSocket, head) => {
    const sessionId = parseCookieHeader(request.headers.cookie).session_id ?? loadDevSessionId();
    const upstream = connectTls({ host: 'ws.dokod.ai', port: 443, servername: 'ws.dokod.ai' }, () => {
      const headers = [
        `GET ${request.url} HTTP/1.1`,
        'Host: ws.dokod.ai',
        'Upgrade: websocket',
        'Connection: Upgrade',
        `Sec-WebSocket-Key: ${request.headers['sec-websocket-key']}`,
        `Sec-WebSocket-Version: ${request.headers['sec-websocket-version'] ?? '13'}`,
        `Origin: ${publicOrigin}`,
      ];
      if (sessionId) headers.push(`Cookie: session_id=${sessionId}`);
      if (request.headers['sec-websocket-protocol']) headers.push(`Sec-WebSocket-Protocol: ${request.headers['sec-websocket-protocol']}`);
      if (request.headers['sec-websocket-extensions']) headers.push(`Sec-WebSocket-Extensions: ${request.headers['sec-websocket-extensions']}`);
      upstream.write(`${headers.join('\r\n')}\r\n\r\n`);
      if (head?.length) upstream.write(head);
      upstream.pipe(clientSocket);
      clientSocket.pipe(upstream);
    });
    const drop = () => { upstream.destroy(); clientSocket.destroy(); };
    upstream.on('error', drop);
    clientSocket.on('error', drop);
  });
  realtimeServer.on('error', (error) => report('realtime_failed', { message: error.message }));
  await new Promise((resolve, reject) => {
    realtimeServer.once('error', reject);
    realtimeServer.listen(realtimePort, '127.0.0.1', () => {
      realtimeServer.off('error', reject);
      resolve();
    });
  });
}

function loadDokodSdkSourceEntries() {
  const manifest = JSON.parse(readFileSync(sdkPackageJsonPath, 'utf8'));
  const entries = new Map();
  for (const [subpath, target] of Object.entries(manifest.exports ?? {})) {
    const importTarget = typeof target === 'string' ? target : target?.import;
    if (typeof importTarget !== 'string') continue;
    const match = /^\.\/output\/(.+)\.js$/.exec(importTarget);
    if (!match) continue;
    if (subpath !== '.' && !subpath.startsWith('./')) continue;
    const specifier = subpath === '.' ? manifest.name : `${manifest.name}/${subpath.slice(2)}`;
    entries.set(specifier, resolve(sdkSrcDir, `${match[1]}.ts`));
  }
  return entries;
}
function createDokodSdkSourcePlugin() {
  let entries = loadDokodSdkSourceEntries();
  return {
    name: 'dokod-sdk-dev-source',
    enforce: 'pre',
    configureServer(instance) {
      instance.watcher.add([sdkSrcDir, sdkPackageJsonPath]);
      instance.watcher.on('change', (file) => {
        if (resolve(file) === sdkPackageJsonPath) {
          try { entries = loadDokodSdkSourceEntries(); } catch {}
        }
      });
    },
    resolveId(source) {
      const [specifier, query] = source.split('?', 2);
      if (specifier !== '@dokod/sdk' && !specifier.startsWith('@dokod/sdk/')) return null;
      let target = entries.get(specifier);
      if (!target) {
        try { entries = loadDokodSdkSourceEntries(); } catch {}
        target = entries.get(specifier);
      }
      if (!target) return null;
      return query ? `${target}?${query}` : target;
    },
  };
}
async function close() {
  if (closing) return closing;
  closing = (async () => {
    let error;
    try { await project?.release(); } catch (failure) { error = failure; }
    await server?.close();
    for (const socket of realtimeSockets) socket.destroy();
    realtimeSockets.clear();
    if (realtimeServer?.listening) await new Promise((resolve, reject) => realtimeServer.close((failure) => failure ? reject(failure) : resolve()));
    if (storageProxyServer?.listening) {
      storageProxyServer.closeAllConnections?.();
      await new Promise((resolve, reject) => storageProxyServer.close((failure) => failure ? reject(failure) : resolve()));
    }
    if (httpServer.listening) await new Promise((resolve, reject) => httpServer.close((failure) => failure ? reject(failure) : resolve()));
    if (error) throw error;
  })();
  return closing;
}
async function shutdown() {
  stopRequested = true;
  if (initializing) return;
  try { await close(); } catch (error) { report('cleanup_failed', { message: error.message }); process.exitCode = 1; }
}
process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
try {
  server = await createServer({
    root: app,
    cacheDir: process.env.DOKOD_VITE_CACHE_DIR,
    configFile: resolve(app, 'vite.config.ts'),
    appType: 'spa',
    plugins: [createDokodSdkSourcePlugin(), {
      name: 'dokod-public-dev-config',
      configureServer(instance) {
        instance.middlewares.use(async (request, response, next) => {
          const rawUrl = request.url ?? '';
          const queryIndex = rawUrl.indexOf('?');
          const pathname = queryIndex >= 0 ? rawUrl.slice(0, queryIndex) : rawUrl;
          const search = queryIndex >= 0 ? rawUrl.slice(queryIndex) : '';
          if (pathname === '/v1/realtime/endpoint' && apiOrigin === null) {
            try {
              const upstream = await fetch(`${publicOrigin}/v1/realtime/endpoint`, {
                headers: {
                  accept: 'application/json',
                  ...(request.headers.cookie ? { cookie: request.headers.cookie } : {}),
                },
              });
              const payload = await upstream.json();
              if (payload?.data && typeof payload.data.url === 'string') {
                payload.data.url = `wss://127.0.0.1:${realtimePort}/v2`;
              }
              response.statusCode = upstream.status;
              response.setHeader('Content-Type', 'application/json');
              response.setHeader('Cache-Control', 'no-store');
              response.end(JSON.stringify(payload));
            } catch {
              response.statusCode = 502;
              response.end();
            }
            return;
          }
          const isApp = request.headers.host?.split(':')[0].toLowerCase() === appOrigin.hostname ||
            (whistle && request.headers['x-dokod-dev-host'] === appOrigin.hostname);
          if (pathname === '/web-config.json') {
            try {
              const config = await readFile(isApp ? appConfigPath : webConfigPath);
              response.setHeader('Content-Type', 'application/json');
              response.setHeader('Cache-Control', 'no-store');
              response.end(config);
            } catch (error) { next(error); }
            return;
          }
          const hasSession = (request.headers.cookie ?? '')
            .split(';')
            .some((part) => {
              const eq = part.indexOf('=');
              if (eq < 0 || part.slice(0, eq).trim() !== 'session_id') return false;
              return part.slice(eq + 1).trim().length > 0;
            });
          const workbenchRootPrefixes = [
            '/tasks',
            '/activity',
            '/drive',
            '/usage',
            '/computers',
            '/workspaces',
            '/channels',
            '/extensions',
            '/automations',
            '/html-preview',
            '/ui-showcase',
          ];
          const isWorkbenchRootRoute = (p) =>
            workbenchRootPrefixes.some((prefix) => p === prefix || p.startsWith(`${prefix}/`));
          const serveWorkbenchHtml = async () => {
            const template = await readFile(resolve(app, 'index.html'), 'utf8');
            const html = await instance.transformIndexHtml('/workbench/index.html', template, rawUrl);
            response.statusCode = 200;
            response.setHeader('Content-Type', 'text/html; charset=utf-8');
            response.setHeader('Cache-Control', 'no-store');
            response.setHeader('Vary', 'Cookie');
            response.end(html);
          };
          if (pathname === '/') {
            if (isApp || hasSession) {
              try {
                await serveWorkbenchHtml();
              } catch (error) { next(error); }
              return;
            }
            try {
              const html = await landingPage(pathname);
              response.setHeader('Content-Type', 'text/html; charset=utf-8');
              response.setHeader('Cache-Control', 'no-store');
              response.setHeader('Vary', 'Cookie');
              response.end(html);
            } catch (error) { next(error); }
            return;
          }
          if (isWorkbenchRootRoute(pathname)) {
            try {
              await serveWorkbenchHtml();
            } catch (error) { next(error); }
            return;
          }
          if (
            hasSession &&
            (pathname === '/workbench' ||
              pathname === '/workbench/' ||
              (pathname.startsWith('/workbench/') && isWorkbenchRootRoute(pathname.slice('/workbench'.length))))
          ) {
            const stripped = pathname === '/workbench' || pathname === '/workbench/'
              ? '/'
              : pathname.slice('/workbench'.length);
            response.statusCode = 302;
            response.setHeader('Location', `${stripped}${search}`);
            response.setHeader('Cache-Control', 'no-store');
            response.setHeader('Vary', 'Cookie');
            response.end();
            return;
          }
          if (pathname === '/sitemap.xml' || pathname === '/blog' || pathname.startsWith('/blog/')) {
            try {
              const pages = await blogFiles({}, (await landingModule('../prerender/blogPages.ts')).renderBlog);
              const xml = pathname === '/sitemap.xml';
              const page = pages.get(xml ? pathname : pathname.replace(/\/(index\.html)?$/, '') + '/index.html');
              response.statusCode = page ? 200 : 404;
              response.setHeader('Content-Type', xml ? 'application/xml' : 'text/html; charset=utf-8');
              response.end(page);
            } catch (error) { next(error); }
            return;
          }
          if (pathname === '/home' || pathname === '/home/' || pathname === '/landing' || pathname === '/landing/' || landingPaths.includes(pathname)) {
            try {
              const html = await landingPage(pathname);
              response.setHeader('Content-Type', 'text/html; charset=utf-8');
              response.setHeader('Cache-Control', 'no-store');
              response.end(html);
            } catch (error) { next(error); }
            return;
          }
          if (pathname === '/landing/workbench-prefetch.json') {
            // Production builds emit hashed `/workbench/assets/*` here; local Vite
            // dev serves source modules directly, so return an empty manifest instead
            // of proxying production hashes that would hit Vite's HTML SPA fallback.
            response.statusCode = 200;
            response.setHeader('Content-Type', 'application/json; charset=utf-8');
            response.setHeader('Cache-Control', 'no-store');
            response.end('{"boot":[],"home":[],"locales":{}}');
            return;
          }
          if (!pathname.startsWith('/landing/')) return next();
          const rel = pathname.slice('/landing/'.length);
          const target = resolve(landingDir, rel);
          if (!target.startsWith(landingDir + sep)) {
            response.statusCode = 403;
            response.end();
            return;
          }
          if (rel === 'main.mjs' || rel === 'blog.mjs') {
            try {
              const bundled = await esbuild({
                entryPoints: [target],
                bundle: true,
                format: 'esm',
                loader: { '.png': 'dataurl', '.svg': 'dataurl' },
                platform: 'browser',
                target: 'es2022',
                write: false,
              });
              response.setHeader('Content-Type', 'application/javascript; charset=utf-8');
              response.setHeader('Cache-Control', 'no-store');
              response.end(bundled.outputFiles[0].contents);
            } catch (error) { next(error); }
            return;
          }
          try {
            const asset = await readFile(target);
            response.setHeader('Content-Type', landingMimeTypes[extname(target)] ?? 'application/octet-stream');
            response.setHeader('Cache-Control', 'no-store');
            response.end(asset);
          } catch {
            // Production prerendered landing pages (e.g. `https://dokod.ai/`) request hashed
            // `/landing/assets/*` files that do not exist in `src/landing/`. Proxy them from
            // upstream instead of falling through to Vite's workbench SPA HTML.
            try {
              const upstream = await fetch(`${publicOrigin}${request.url}`);
              const body = Buffer.from(await upstream.arrayBuffer());
              response.statusCode = upstream.status;
              const contentType = upstream.headers.get('content-type');
              if (contentType) response.setHeader('Content-Type', contentType);
              response.setHeader('Cache-Control', 'no-store');
              response.end(body);
            } catch {
              response.statusCode = 502;
              response.end();
            }
          }
        });
      },
    }],
    server: {
      middlewareMode: true,
      allowedHosts,
      hmr: { server: httpServer, ...(whistle ? { protocol: 'wss', clientPort: 443, path: '__dokod_hmr' } : {}) },
      proxy: {
        // Account auth endpoints belong to the Account gateway, never the dokod API or its PPE headers.
        '^/api/account/auth/v1/(?:login-methods|oauth_provider_config|send_auth_code|verify_auth_code_for_web_session|login_for_oauth_web_session|identity-auth/(?:begin|finish))(?:[?]|$)': {
          target: publicOrigin,
          changeOrigin: true,
          followRedirects: false,
          configure(proxy) {
            proxy.on('proxyReq', (outgoing, incoming) => {
              const session = incoming.headers.cookie?.split(';').map(value => value.trim())
                .find(value => value.startsWith('session_id='));
              outgoing.removeHeader('cookie');
              if (session) outgoing.setHeader('cookie', session);
              for (const name of ['authorization', 'x-user-id', 'x-zk-ppe-lane', 'referer']) {
                outgoing.removeHeader(name);
              }
            });
          },
        },
        // Commerce (plans, credits, invoices) also belongs to the Account gateway.
        '^/api/commerce/v1/': {
          target: publicOrigin,
          changeOrigin: true,
          followRedirects: false,
          configure(proxy) {
            proxy.on('proxyReq', (outgoing, incoming) => {
              const session = incoming.headers.cookie?.split(';').map(value => value.trim())
                .find(value => value.startsWith('session_id='));
              outgoing.removeHeader('cookie');
              if (session) outgoing.setHeader('cookie', session);
              outgoing.setHeader('origin', publicOrigin);
              for (const name of ['authorization', 'x-user-id', 'x-zk-ppe-lane', 'referer']) {
                outgoing.removeHeader(name);
              }
            });
          },
        },
        ...Object.fromEntries(['/v1', '/healthz', '/readyz'].map((path) => [path, {
          target: apiOrigin ?? publicOrigin,
          changeOrigin: true,
          ws: true,
          selfHandleResponse: true,
          configure(proxy) {
            // The API accepts only the production workbench origin on writes.
            const apply = (request) => {
              request.setHeader('origin', publicOrigin);
              for (const { name, value } of apiHeaders) request.setHeader(name, value);
            };
            proxy.on('proxyReq', apply);
            proxy.on('proxyReqWs', apply);
            proxy.on('proxyRes', (proxyRes, _request, response) => {
              if (apiOrigin === null) rewriteStorageResponse(proxyRes, response);
              else {
                response.writeHead(proxyRes.statusCode ?? 502, proxyRes.headers);
                proxyRes.pipe(response);
              }
            });
          },
        }])),
      },
    },
  });
  await new Promise((resolve, reject) => {
    httpServer.once('error', reject);
    httpServer.listen(port, '127.0.0.1', () => { httpServer.off('error', reject); resolve(); });
  });
  if (!stopRequested) await startRealtimeRelay();
  if (!stopRequested && apiOrigin === null) await startStorageProxy();
  if (whistle && !stopRequested) {
    const escapeOrigin = (origin) => origin.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const workbenchPaths = [
      '/workbench',
      '/tasks',
      '/activity',
      '/drive',
      '/usage',
      '/computers',
      '/workspaces',
      '/channels',
      '/extensions',
      '/automations',
      '/html-preview',
      '/ui-showcase',
      '/github/callback',
      '/custom-mcp/callback',
      '/connectors/mcp-callback',
      '/web-config.json',
    ];
    const frontendRules = ({ origin, host }, paths) => [
      `/^${escapeOrigin(origin)}\\/(\\?.*)?$/ ${localOrigin}/$1`,
      ...paths.map((path) => `${origin}${path} ${localOrigin}${path}`),
      `wss://${host}/workbench/ ws://127.0.0.1:${port}/workbench/`,
    ];
    const value = [
      `# dokod-web-dev-owner=${owner}`,
      ...frontendRules(new URL(publicOrigin), ['/home', '/landing/', '/blog', '/sitemap.xml', ...landingPaths.slice(1), ...workbenchPaths]),
      ...frontendRules(appOrigin, workbenchPaths).map((rule) => `${rule} reqHeaders://x-dokod-dev-host=${appOrigin.hostname}`),
      ...(apiOrigin ? [
        `^${publicOrigin}/v1/*** ${apiOrigin}/v1/$1 reqHeaders://origin=${apiOrigin}${apiHeaders.map(({ name, value }) => ` reqHeaders://${name}=${value}`).join('')}`,
        `^${publicOrigin}/internal/*** ${apiOrigin}/internal/$1 reqHeaders://origin=${apiOrigin}${apiHeaders.map(({ name, value }) => ` reqHeaders://${name}=${value}`).join('')}`,
        `^${publicOrigin}/webhooks/*** ${apiOrigin}/webhooks/$1 reqHeaders://origin=${apiOrigin}${apiHeaders.map(({ name, value }) => ` reqHeaders://${name}=${value}`).join('')}`,
        `${publicWebSocketOrigin}/v1 ws://${apiOrigin.replace(/^https?:\/\//, '')}/v1`,
      ] : []),
    ].join('\n');
    project = await acquireDokodProject({ origin: whistleOrigin, hostnames: whistleHostnames, name: `dokod-web-dev-${owner}`, value, currentPort: port });
  }
  if (!stopRequested) report('ready', {
    url: `${whistle ? publicOrigin : localOrigin}/workbench/`,
    localUrl: `${localOrigin}/workbench/`,
    authenticatedOrigin: whistle,
    ...(whistle ? { proxy: whistleOrigin } : {}),
    ...(apiOrigin ? { api: apiOrigin } : {}),
    ...(apiHeaders.length > 0 ? { apiHeaders: apiHeaders.map(({ name }) => name) } : {}),
    ...(apiOrigin === null ? { realtimeUrl: `wss://127.0.0.1:${realtimePort}/v2`, storageProxyUrl: storageProxyOrigin } : {}),
  });
} catch (error) {
  report('failed', { message: error.message });
  try { await close(); } catch (cleanupError) { report('cleanup_failed', { message: cleanupError.message }); }
  process.exitCode = 1;
} finally {
  initializing = false;
  if (stopRequested) await shutdown();
}
