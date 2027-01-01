import assert from 'node:assert/strict';
import test from 'node:test';
import {
  compareConversationCursors,
  createDokodClient,
  DokodClientError,
  DokodRequestError,
  normalizeConversationCursor,
} from '@dokod/sdk';
const signal = () => AbortSignal.timeout(5000);
const ok = data => Response.json({ code: 'OK', data, errmsg: '' });

test('bounded waits observe queued input and exact Run, stop for questions, and never mutate work', async () => {
  const calls = [];
  let count = 0;
  const client = createDokodClient({ fetch: async (path, init) => {
    calls.push({ path, method: init.method });
    if (path.includes('queued-inputs')) {
      if (++count === 1) return ok({ inputId: 'p', state: 'queued', errorCode: 'diagnostic_only' });
      if (count === 2) return ok({ inputId: 'p', state: 'queued', errorClass: 'FAILURE_CLASS_UNSPECIFIED' });
      return ok({ inputId: 'p', state: 'admitted', runId: 'r' });
    }
    return ok({ run: { id: 'r', state: 'running' }, interactions: [{ id: 'q', status: 'pending' }] });
  }});
  assert.equal((await client.agentExecute.waitForInput('p', 4000, signal())).state, 'admitted');
  assert.equal((await client.agentExecute.waitForRun('r', 2000, signal())).interactions[0].id, 'q');
  assert.ok(calls.every(call => call.method === 'GET'));
  assert.deepEqual(calls.map(call => call.path), [
    '/v1/agent-execute/queued-inputs/p', '/v1/agent-execute/queued-inputs/p', '/v1/agent-execute/queued-inputs/p', '/v1/agent-execute/runs/r',
  ]);
});

test('wait deadlines return actual latest state, cancellation/error stays observable, terminal states stop immediately', async () => {
  for (const state of ['completed', 'failed', 'canceled', 'interrupted']) {
    let calls = 0;
    const client = createDokodClient({ fetch: async () => { calls++; return ok({ run: { id: 'r', state } }); } });
    assert.equal((await client.agentExecute.waitForRun('r', 2000, signal())).run.state, state);
    assert.equal(calls, 1);
  }
  let calls = 0;
  const running = createDokodClient({ fetch: async () => { calls++; return ok({ run: { id: 'r', state: 'cancel_requested' } }); } });
  assert.equal((await running.agentExecute.waitForRun('r', 30, signal())).run.state, 'cancel_requested');
  assert.equal(calls, 1);
  const cancellation = new AbortController();
  const canceled = running.agentExecute.waitForRun('r', 3000, cancellation.signal);
  cancellation.abort(new Error('observer stopped'));
  await assert.rejects(canceled, /observer stopped/);
  const failure = createDokodClient({ fetch: async () => Response.json({ code: 'NOT_FOUND', data: null, errmsg: 'gone' }) });
  await assert.rejects(failure.agentExecute.waitForRun('r', 3000, signal()), DokodRequestError);
  await assert.rejects(running.agentExecute.waitForRun('r', 30_001, signal()), /waitMs/);
});

test('a blocked queued input ends the wait', async () => {
  const calls = [];
  const client = createDokodClient({ fetch: async (path, init) => {
    calls.push({ path, method: init.method });
    return ok({ inputId: 'p', state: 'queued', errorClass: 'FAILURE_CLASS_WORKSPACE_UNAVAILABLE' });
  }});
  assert.equal((await client.agentExecute.waitForInput('p', 2000, signal())).errorClass, 'FAILURE_CLASS_WORKSPACE_UNAVAILABLE');
  assert.deepEqual(calls, [{ path: '/v1/agent-execute/queued-inputs/p', method: 'GET' }]);
});

test('a mismatched or missing operation identity cannot masquerade as the requested result', async () => {
  for (const response of [{}, { run: { id: 'other', state: 'completed' } }]) {
    const client = createDokodClient({ fetch: async () => ok(response) });
    await assert.rejects(client.agentExecute.run('original', signal()), error => error.kind === 'INVALID_RESPONSE');
  }
});

test('quoted input keeps its target across submit, queued input and steer; context reads use the envelope', async () => {
  const calls = [];
  const target = { messageId: 'message-1', version: '18446744073709551614' };
  const client = createDokodClient({ fetch: async (path, init) => {
    calls.push({ path, method: init.method, body: init.body && JSON.parse(init.body) });
    if (path.includes('/context')) return ok({ thread: { id: 's' }, messages: [{ id: target.messageId }] });
    if (path.endsWith('/queued-inputs')) return ok({ inputId: 'p', content: [], replyTo: { target, excerpt: 'earlier' } });
    return ok({ id: 'i', content: [], replyTo: { target, excerpt: 'earlier' } });
  }});
  const content = [{ type: 'text', text: 'why?' }];
  await client.agentExecute.submit('s', 'input1', content, signal(), target);
  await client.agentExecute.acceptInput('s', 'input2', content, signal(), target);
  await client.agentExecute.steer('t', 'input3', content, signal(), target);
  assert.deepEqual(calls.slice(0,3).map(call => call.body), ['input1','input2','input3'].map(inputId => ({ inputId, content, replyTo: target })));
  const context = await client.thread.messageContext('s', target.messageId, signal());
  assert.equal(context.messages[0].id, target.messageId);
  assert.deepEqual(context.runs, []);
  assert.equal(calls[3].method, 'GET');
  await client.thread.messageContext('s', 'rep-1', signal(), { around: true, referenceKind: 'router_reply' });
  assert.equal(calls[4].method, 'GET');
  assert.match(calls[4].path, /\/v1\/threads\/s\/conversation\/messages\/rep-1\/context\?/);
  assert.equal(new URL(calls[4].path, 'https://dokod.test').searchParams.get('referenceKind'), 'router_reply');
  assert.equal(new URL(calls[4].path, 'https://dokod.test').searchParams.get('around'), 'true');
  await client.thread.messageContext('s', 'req-2', signal(), { requestCardKind: 'connector' });
  assert.equal(new URL(calls[5].path, 'https://dokod.test').searchParams.get('requestCardKind'), 'connector');
  await assert.rejects(
    client.thread.messageContext('s', 'rep-1', signal(), { referenceKind: '  ' }),
    error => error.kind === 'INVALID_INPUT',
  );
  await assert.rejects(
    client.thread.messageContext('s', 'req-2', signal(), { requestCardKind: '' }),
    error => error.kind === 'INVALID_INPUT',
  );
  await assert.rejects(
    client.thread.messageContext('s', 'x', signal(), { referenceKind: 'router_reply', requestCardKind: 'connector' }),
    error => error.kind === 'INVALID_INPUT',
  );
});

test('conversation cursors normalize omitted zero values and compare uint64 values numerically', () => {
  assert.equal(normalizeConversationCursor(undefined), '0');
  assert.equal(normalizeConversationCursor(''), '0');
  assert.equal(normalizeConversationCursor('0'), '0');
  assert.equal(normalizeConversationCursor('18446744073709551615'), '18446744073709551615');
  assert.equal(compareConversationCursors('0', '0'), 0);
  assert.equal(compareConversationCursors('2', '10'), -1);
  assert.equal(compareConversationCursors('10', '2'), 1);
  assert.equal(compareConversationCursors('18446744073709551614', '18446744073709551615'), -1);
  for (const bad of ['01', '-1', 'c1', '18446744073709551616', ' 1', null, 1]) {
    assert.throws(() => normalizeConversationCursor(bad), { kind: 'INVALID_RESPONSE' });
  }
  assert.throws(() => compareConversationCursors('', '0'));
});

test('snapshot, messageContext and subTask normalize omitted zero changeCursor to "0"', async () => {
  const client = createDokodClient({ fetch: async (url) => {
    if (url.includes('/subtasks/')) {
      return ok({ childId: 'child', parentId: 's', title: 'sub', state: 'running', conversation: { thread: { id: 'child' } } });
    }
    return ok({ thread: { id: 's' } });
  }});
  assert.equal((await client.thread.snapshot('s', undefined, signal())).changeCursor, '0');
  assert.equal((await client.thread.messageContext('s', 'm1', signal())).changeCursor, '0');
  assert.equal((await client.thread.subTask('s', 'child', signal(), { includeConversation: true })).conversation.changeCursor, '0');
});

test('conversation changes validate page cursors, multi-entity same-cursor pages, and entity-kind match', async () => {
  const change = (fields) => ({ threadId: 's', cursor: '2', ...fields });
  const calls = [];
  let response = {};
  const client = createDokodClient({ fetch: async (url) => {
    calls.push(url);
    return ok(response);
  }});
  // Multiple entities sharing the same cursor in one transaction page are all preserved.
  response = {
    afterCursor: '1',
    throughCursor: '2',
    hasMore: true,
    readOrdinal: '0',
    changes: [
      change({ kind: 'message', message: { id: 'm' } }),
      change({ kind: 'thread', thread: { id: 's' } }),
    ],
  };
  const page = await client.thread.changes('s', '1', signal(), { summarizeTools: true, maxBodyBytes: 2048, pageSize: 50 });
  assert.equal(calls[0], '/v1/threads/s/conversation/changes?afterCursor=1&pageSize=50&summarizeTools=true&maxBodyBytes=2048');
  assert.equal(page.threadId, 's');
  assert.equal(page.afterCursor, '1');
  assert.equal(page.throughCursor, '2');
  assert.equal(page.hasMore, true);
  assert.equal(page.readOrdinal, '0');
  assert.deepEqual(page.changes.map(item => [item.cursor, item.kind]), [['2', 'message'], ['2', 'thread']]);

  // Protojson omits zero cursors, empty changes, and false hasMore.
  response = {};
  const empty = await client.thread.changes('s', '', signal());
  assert.equal(calls[1], '/v1/threads/s/conversation/changes?afterCursor=0&pageSize=100');
  assert.deepEqual(empty, { threadId: 's', changes: [], afterCursor: '0', throughCursor: '0', hasMore: false });

  // A page that breaks cursor order or entity-kind identity fails the read.
  for (const badResponse of [
    { afterCursor: '5', throughCursor: '4', changes: [] },
    { afterCursor: '1', throughCursor: '2', changes: [change({ kind: 'message' })] },
    { afterCursor: '1', throughCursor: '2', changes: [change({ kind: 'message', run: { run: { id: 'r' } } })] },
    { afterCursor: '1', throughCursor: '2', changes: [change({ kind: 'run', run: { run: { id: 'r' } }, message: { id: 'm' } })] },
    { afterCursor: '1', throughCursor: '2', changes: [change({ kind: 'receipt', message: { id: 'm' } })] },
    { afterCursor: '1', throughCursor: '2', changes: [{ kind: 'message', message: { id: 'm' }, cursor: '2' }] },
    { afterCursor: '1', throughCursor: '2', changes: [change({ threadId: 'other', kind: 'message', message: { id: 'm' } })] },
    { afterCursor: '1', throughCursor: '2', changes: [change({ cursor: '0', kind: 'message', message: { id: 'm' } })] },
    { afterCursor: '1', throughCursor: '2', changes: [change({ cursor: 'c2', kind: 'message', message: { id: 'm' } })] },
    { afterCursor: '1', throughCursor: '2', changes: [change({ cursor: '3', kind: 'message', message: { id: 'm' } })] },
    { afterCursor: '0', throughCursor: '0', changes: [change({ cursor: '1', kind: 'message', message: { id: 'm' } })] },
  ]) {
    response = badResponse;
    await assert.rejects(client.thread.changes('s', '1', signal()), error => error instanceof DokodClientError && error.kind === 'INVALID_RESPONSE');
  }
});

test('an outline names the runs whose steps are left out, and runSteps reads them page by page', async () => {
  const calls = [];
  const client = createDokodClient({
    fetch: async url => {
      calls.push(String(url));
      return ok(String(url).includes('/runs/')
        ? { messages: [{ id: 'step-1' }], nextAfter: calls.length === 2 ? '7' : '0' }
        : { thread: { id: 's' }, messages: [], omittedStepRunIds: ['r/1'] });
    },
  });
  const snap = await client.thread.snapshot('s', undefined, signal(), { viewMode: 'outline', pageSize: 40 });
  assert.deepEqual(snap.omittedStepRunIds, ['r/1']);
  assert.equal(calls[0], '/v1/threads/s/conversation?pageSize=40&viewMode=outline');

  const first = await client.thread.runSteps('s', 'r/1', undefined, signal(), { summarizeTools: true, maxBodyBytes: 2048 });
  assert.equal(first.nextAfter, '7');
  assert.deepEqual(first.messages.map(message => message.id), ['step-1']);
  assert.match(calls[1], /^\/v1\/threads\/s\/conversation\/runs\/r%2F1\/steps\?/);
  const last = await client.thread.runSteps('s', 'r/1', first.nextAfter, signal());
  assert.equal(last.nextAfter, undefined);
  assert.match(calls[2], /after=7/);
});

test('agentManage.refreshAgentUsageLimits returns agent and refreshed flag and rejects missing agent', async () => {
  const responses = [
    { agent: { agentKey: 'codex', officialAccount: { state: 'signed_in' } } },
    { agent: { agentKey: 'codex', officialAccount: { state: 'signed_in' } }, refreshed: true },
    { refreshed: true },
  ];
  const client = createDokodClient({
    fetch: async () => ok(responses.shift()),
  });
  const sleeping = await client.agentManage.refreshAgentUsageLimits('computer-1', 'codex', false, signal());
  assert.equal(sleeping.refreshed, false);
  assert.equal(sleeping.agent.agentKey, 'codex');
  const live = await client.agentManage.refreshAgentUsageLimits('computer-1', 'codex', true, signal());
  assert.equal(live.refreshed, true);
  assert.equal(live.agent.agentKey, 'codex');
  await assert.rejects(
    client.agentManage.refreshAgentUsageLimits('computer-1', 'codex', false, signal()),
    error => error instanceof DokodClientError && error.kind === 'INVALID_RESPONSE' && error.uncertain === true,
  );
});
