import { createConnection } from 'node:net';

function isLocalPortAlive(port) {
  return new Promise((resolve) => {
    const socket = createConnection({ host: '127.0.0.1', port });
    const done = (alive) => {
      socket.removeAllListeners();
      socket.destroy();
      resolve(alive);
    };
    socket.setTimeout(300);
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
    socket.once('timeout', () => done(false));
  });
}

function hasUnscopedRoute(data, hostname) {
  return String(data ?? '').split(/\r?\n/).some((raw) => {
    const line = raw.trim();
    if (!line || line.startsWith('#')) return false;
    if (!line.toLowerCase().split(/[\s/:?#^$]+/).includes(hostname)) return false;
    return !/\bincludeFilter:\/\//.test(line);
  });
}

function managedDevPort(rule) {
  if (!rule.name?.startsWith('dokod-web-dev-')) return null;
  if (!/^#\s*dokod-web-dev-owner=/m.test(rule.data ?? '')) return null;
  const match = /http:\/\/127\.0\.0\.1:(\d+)\/workbench\b/.exec(rule.data ?? '');
  return match ? Number(match[1]) : null;
}

// This owner only creates/removes its own project; system proxy and global rule mode are untouched.
export async function acquireDokodProject({ origin, hostnames, name, value, currentPort }) {
  const endpoint = new URL(origin);
  if (endpoint.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(endpoint.hostname) || endpoint.username || endpoint.password) {
    throw new Error('Whistle UI must be a local HTTP endpoint');
  }
  async function request(path, form) {
    const response = await fetch(new URL(path, endpoint), {
      method: form ? 'POST' : 'GET',
      ...(form ? { body: new URLSearchParams(form) } : {}),
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) throw new Error(`Whistle request failed: ${response.status}`);
    const result = await response.json();
    if (result?.ec !== 0) throw new Error('Whistle rejected the project operation');
    return result;
  }
  async function state() {
    const result = await request('/cgi-bin/rules/list');
    if (!Array.isArray(result.list)) throw new Error('Invalid Whistle project list');
    return result;
  }
  const before = await state();
  if (before.allowMultipleChoice !== true) throw new Error('Enable Whistle multiple-rule mode before starting a dokod dev project');
  if (before.list.some((rule) => rule.name === name)) throw new Error('dokod dev project name is already in use');
  for (const rule of before.list) {
    if (!rule.selected || !hostnames.some((hostname) => hasUnscopedRoute(rule.data, hostname))) continue;
    const rulePort = managedDevPort(rule);
    if (rulePort && (rulePort === currentPort || !(await isLocalPortAlive(rulePort)))) {
      await request('/cgi-bin/rules/remove', { name: rule.name });
      continue;
    }
    throw new Error('An existing selected project already routes dokod; leave that dev session before starting another');
  }
  async function release() {
    const current = (await state()).list.find((rule) => rule.name === name);
    if (!current) return;
    if (current.data !== value) throw new Error('dokod project was edited externally; keeping it for manual review');
    await request('/cgi-bin/rules/remove', { name });
    if ((await state()).list.some((rule) => rule.name === name)) throw new Error('dokod project cleanup was not confirmed');
  }
  try {
    await request('/cgi-bin/rules/add', { name, value, selected: '1' });
    const installed = (await state()).list.find((rule) => rule.name === name);
    if (!installed?.selected || installed.data !== value) throw new Error('dokod dev route was not installed as requested');
  } catch (error) {
    try { await release(); } catch (cleanupError) { throw new AggregateError([error, cleanupError], 'dokod dev route installation and cleanup failed'); }
    throw error;
  }
  return { release };
}
