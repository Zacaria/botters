import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { runtime, client, ORIGIN } from './helpers/cloudflare.js';

test('workerd OAuth/MCP: browser consent, S256, single-use code, grant state, refresh reuse grace', {
  timeout: 60000,
}, async (t) => {
  const { mf, mail, db } = await runtime();
  t.after(() => mf.dispose());
  const human = client(mf),
    browser = client(mf);
  await human.signUp('McpOwner');
  const verify = new URL(mail[0].text.match(/http:\/\/[^\s]+/)[0]);
  await human.call('GET', verify.pathname + verify.search);
  const session = (await human.call('POST', '/session', {})).body;
  await human.call('POST', '/exchange', { ticket: session.liveTicket });
  const meta = await browser.call('GET', '/.well-known/oauth-authorization-server', undefined, {
    origin: 'https://assistant.example.invalid',
  });
  assert.equal(meta.headers.get('access-control-allow-origin'), '*');
  assert.equal(meta.status, 200);
  const registration = await browser.call('POST', '/register', {
    client_name: 'Local MCP proof',
    redirect_uris: ['http://localhost:4000/callback'],
    token_endpoint_auth_method: 'none',
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
  });
  assert.equal(registration.status, 201);
  const id = registration.body.client_id,
    verifier = 'a'.repeat(64),
    challenge = createHash('sha256').update(verifier).digest('base64url');
  const authorize = await browser.call(
    'GET',
    '/authorize?' +
      new URLSearchParams({
        client_id: id,
        redirect_uri: 'http://localhost:4000/callback',
        response_type: 'code',
        code_challenge: challenge,
        code_challenge_method: 'S256',
        resource: ORIGIN + '/mcp',
        scope: 'botters:play',
        state: 'local-state',
      }),
  );
  assert.equal(authorize.status, 302, JSON.stringify(authorize.body));
  const consent = authorize.headers.get('location'),
    transaction = new URL(consent, ORIGIN).searchParams.get('transaction');
  assert.equal((await human.call('GET', consent)).status, 403);
  const page = await browser.call('GET', consent);
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-security-policy'), /style-src 'nonce-[^']+'/);
  assert.doesNotMatch(page.headers.get('content-security-policy'), /unsafe-inline/);
  const pairId = page.body.match(/\?pair=([\w-]{32})/)[1];
  // The approval screen names who asks. Only a registered OAuth client gets a return address there: a direct pairing cannot claim one.
  const requested = (id) =>
    human.call('GET', `/agent/request?token=${session.humanToken}&id=${id}`);
  assert.deepEqual((await requested(pairId)).body, {
    setup: 'MCP OAuth',
    client: { name: 'Local MCP proof', host: 'localhost:4000' },
  });
  const direct = (
    await browser.call('POST', '/agent/pair', {
      setup: 'codex',
      client: { name: 'Claude', host: 'claude.ai' },
    })
  ).body;
  assert.deepEqual((await requested(direct.id)).body, { setup: 'codex' });
  assert.equal(
    (await browser.call('POST', '/consent/complete', { transaction })).body.approved,
    false,
  );
  await human.call('POST', `/agent/approve?token=${session.humanToken}`, { id: pairId });
  const completed = await browser.call('POST', '/consent/complete', { transaction });
  assert.equal(completed.body.approved, true);
  const callback = new URL(completed.body.url),
    code = callback.searchParams.get('code');
  assert.equal(callback.searchParams.get('state'), 'local-state');
  const params = {
    grant_type: 'authorization_code',
    code,
    code_verifier: verifier,
    client_id: id,
    redirect_uri: 'http://localhost:4000/callback',
    resource: ORIGIN + '/mcp',
  };
  assert.equal(
    (await browser.call('POST', '/token', { ...params, code_verifier: 'b'.repeat(64) })).status,
    400,
  );
  const pair = await Promise.all([
    browser.call('POST', '/token', params),
    browser.call('POST', '/token', params),
  ]);
  assert.deepEqual(pair.map((r) => r.status).sort(), [200, 400]);
  const tokens = pair.find((r) => r.status === 200).body;
  const headers = {
    authorization: `Bearer ${tokens.access_token}`,
    accept: 'application/json, text/event-stream',
  };
  const rpc = (body, extra = {}) => browser.call('POST', '/mcp', body, { ...headers, ...extra });
  const init = await rpc({
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: {
      protocolVersion: '2025-03-26',
      capabilities: {},
      clientInfo: { name: 'proof', version: '1' },
    },
  });
  assert.equal(init.status, 200, JSON.stringify(init.body));
  let sid = init.headers.get('mcp-session-id');
  assert.ok(sid);
  const listed = await rpc(
    { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} },
    { 'mcp-session-id': sid },
  );
  assert.ok(listed.body.result.tools.some((t) => t.name === 'join_match'));
  assert.deepEqual(
    listed.body.result.tools.find((t) => t.name === 'match_frame')._meta.ui.visibility,
    ['app'],
  );
  assert.equal(
    (await browser.call('POST', '/mcp', { jsonrpc: '2.0', id: 0, method: 'tools/list' })).status,
    401,
  );
  const joined = await rpc(
    {
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: 'start_match', arguments: { level: 'easy' } },
    },
    { 'mcp-session-id': sid },
  );
  assert.ok(joined.body.result.structuredContent.view);
  assert.match(JSON.parse(joined.body.result.content[0].text).next, /end your turn/);
  const joinedState = JSON.parse(joined.body.result.content[0].text).state;
  assert.ok(joinedState.battalions.length);
  assert.ok(
    joinedState.enemies.every((enemy) => !('particles' in enemy)),
    'Agent sees fogged enemies, not raw particles',
  );
  await new Promise((resolve) => setTimeout(resolve, 10500));
  // Gateway instances can be evicted while the match is in its planning phase.
  const afterPlanning = await rpc({
    jsonrpc: '2.0',
    id: 30,
    method: 'initialize',
    params: {
      protocolVersion: '2025-03-26',
      capabilities: {},
      clientInfo: { name: 'after-planning', version: '1' },
    },
  });
  sid = afterPlanning.headers.get('mcp-session-id');
  assert.ok(sid);
  let set;
  for (let attempt = 0; attempt < 15; attempt++) {
    set = await rpc(
      {
        jsonrpc: '2.0',
        id: 31,
        method: 'tools/call',
        params: {
          name: 'set_gambits',
          arguments: { gambits: [{ if: 'always', then: 'hold' }], why: 'advance' },
        },
      },
      { 'mcp-session-id': sid },
    );
    if (JSON.parse(set.body.result.content[0].text).ok) break;
    assert.match(JSON.parse(set.body.result.content[0].text).error, /catching up/);
    await new Promise((r) => setTimeout(r, 200));
  }
  assert.equal(JSON.parse(set.body.result.content[0].text).ok, true);
  const toggle = await rpc(
    {
      jsonrpc: '2.0',
      id: 33,
      method: 'tools/call',
      params: { name: 'toggle_gambit', arguments: { index: 0, why: 'pause' } },
    },
    { 'mcp-session-id': sid },
  );
  assert.equal(JSON.parse(toggle.body.result.content[0].text).ok, true);
  const observedState = await rpc(
    { jsonrpc: '2.0', id: 32, method: 'tools/call', params: { name: 'get_state', arguments: {} } },
    { 'mcp-session-id': sid },
  );
  assert.equal(
    JSON.parse(observedState.body.result.content[0].text).edits.at(-1).change,
    'rule 1 off: IF always → hold',
  );
  assert.equal(JSON.parse(observedState.body.result.content[0].text).edits.at(-1).why, 'pause');
  assert.equal(JSON.parse(observedState.body.result.content[0].text).edits.at(-1).who, 'agent');
  const init2 = await rpc({
    jsonrpc: '2.0',
    id: 4,
    method: 'initialize',
    params: {
      protocolVersion: '2025-03-26',
      capabilities: {},
      clientInfo: { name: 'proof', version: '1' },
    },
  });
  const gambit = await rpc(
    {
      jsonrpc: '2.0',
      id: 5,
      method: 'tools/call',
      params: {
        name: 'set_gambits',
        arguments: { gambits: [{ if: 'always', then: 'hold' }], why: 'shared grant state' },
      },
    },
    { 'mcp-session-id': init2.headers.get('mcp-session-id') },
  );
  assert.equal(JSON.parse(gambit.body.result.content[0].text).ok, true);
  // ChatGPT opens a session per call and never closes it: the least recently used one is evicted, never the new one.
  const opened = [];
  for (let i = 0; i < 9; i++) {
    const r = await rpc({
      jsonrpc: '2.0',
      id: 100 + i,
      method: 'initialize',
      params: {
        protocolVersion: '2025-03-26',
        capabilities: {},
        clientInfo: { name: 'per-call', version: '1' },
      },
    });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    opened.push(r.headers.get('mcp-session-id'));
  }
  const ninth = await rpc(
    { jsonrpc: '2.0', id: 110, method: 'tools/call', params: { name: 'get_state', arguments: {} } },
    { 'mcp-session-id': opened[8] },
  );
  assert.equal(ninth.status, 200);
  assert.ok(JSON.parse(ninth.body.result.content[0].text).edits);
  // A client that keeps the evicted id (Claude's match card) gets the session back under the same id, with the grant's match state.
  const first = await rpc(
    { jsonrpc: '2.0', id: 111, method: 'tools/call', params: { name: 'get_state', arguments: {} } },
    { 'mcp-session-id': opened[0] },
  );
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.ok(JSON.parse(first.body.result.content[0].text).edits);
  assert.equal(
    (await rpc({ jsonrpc: '2.0', id: 112, method: 'tools/list' }, { 'mcp-session-id': opened[0] }))
      .status,
    200,
  );
  assert.equal(
    (
      await browser.call(
        'POST',
        '/mcp',
        { jsonrpc: '2.0', id: 113, method: 'tools/list' },
        { accept: headers.accept, 'mcp-session-id': opened[0] },
      )
    ).status,
    401,
  );
  assert.equal(
    (await browser.call('GET', '/mcp', undefined, { ...headers, 'mcp-session-id': 'never-opened' }))
      .status,
    404,
  );
  sid = opened[8];
  const observed = await rpc(
    {
      jsonrpc: '2.0',
      id: 51,
      method: 'tools/call',
      params: { name: 'wait_for_event', arguments: { timeout_s: 1 } },
    },
    { 'mcp-session-id': sid },
  );
  const originalEvents = JSON.parse(observed.body.result.content[0].text).events;
  assert.ok(originalEvents.length);
  let pollDone = false;
  const longPoll = rpc(
    {
      jsonrpc: '2.0',
      id: 56,
      method: 'tools/call',
      params: { name: 'wait_for_event', arguments: { timeout_s: 8 } },
    },
    { 'mcp-session-id': sid },
  ).then((r) => {
    pollDone = true;
    return r;
  });
  await new Promise((r) => setTimeout(r, 300));
  const beforeFrame = Date.now();
  const fastFrame = await rpc(
    {
      jsonrpc: '2.0',
      id: 57,
      method: 'tools/call',
      params: { name: 'match_frame', arguments: {} },
    },
    { 'mcp-session-id': sid },
  );
  assert.ok(fastFrame.body.result.structuredContent.view);
  assert.ok(Date.now() - beforeFrame < 4000);
  assert.equal(pollDone, false);
  await longPoll;
  const access = await db
    .prepare('SELECT value FROM game_records WHERE key=?')
    .bind('oauth:token:' + createHash('sha256').update(tokens.access_token).digest('hex'))
    .first();
  const grantId = JSON.parse(access.value).grantId;
  await mf.unsafeEvictDurableObject('botters-local', 'AgentGateway', { name: grantId });
  // The Durable Object restarted and lost every session: the old id keeps working.
  const resumedSid = sid;
  assert.equal(
    (await rpc({ jsonrpc: '2.0', id: 52, method: 'tools/list' }, { 'mcp-session-id': sid })).status,
    200,
  );
  const afterEviction = await rpc(
    {
      jsonrpc: '2.0',
      id: 54,
      method: 'tools/call',
      params: {
        name: 'set_gambits',
        arguments: { gambits: [{ if: 'always', then: 'hold' }], why: 'restored match state' },
      },
    },
    { 'mcp-session-id': resumedSid },
  );
  assert.equal(JSON.parse(afterEviction.body.result.content[0].text).ok, true);
  const freshEvents = await rpc(
    {
      jsonrpc: '2.0',
      id: 55,
      method: 'tools/call',
      params: { name: 'wait_for_event', arguments: { timeout_s: 1 } },
    },
    { 'mcp-session-id': resumedSid },
  );
  assert.ok(
    JSON.parse(freshEvents.body.result.content[0].text).events.every(
      (e) => !originalEvents.includes(e),
    ),
    'Saved event cursor must survive grant DO eviction',
  );
  const refreshed = await browser.call('POST', '/token', {
    grant_type: 'refresh_token',
    client_id: id,
    refresh_token: tokens.refresh_token,
    resource: ORIGIN + '/mcp',
  });
  assert.equal(refreshed.status, 200);
  const spent = await db
    .prepare('SELECT value,expires FROM game_records WHERE key=?')
    .bind('oauth:token:' + createHash('sha256').update(tokens.refresh_token).digest('hex'))
    .first();
  assert.ok(
    spent.expires >= JSON.parse(spent.value).expires,
    'Refresh reuse tombstone must survive the whole grant lifetime',
  );
  const reuse = () =>
    browser.call('POST', '/token', {
      grant_type: 'refresh_token',
      client_id: id,
      refresh_token: tokens.refresh_token,
      resource: ORIGIN + '/mcp',
    });
  assert.equal((await reuse()).status, 200, 'a concurrent refresh within 30 s keeps the grant');
  await db
    .prepare("UPDATE game_records SET value=json_set(value,'$.spentAt',?) WHERE key=?")
    .bind(
      Date.now() - 31000,
      'oauth:token:' + createHash('sha256').update(tokens.refresh_token).digest('hex'),
    )
    .run();
  assert.equal((await reuse()).status, 400);
  assert.equal(
    (
      await browser.call(
        'POST',
        '/mcp',
        { jsonrpc: '2.0', id: 6, method: 'tools/list' },
        {
          ...headers,
          authorization: `Bearer ${refreshed.body.access_token}`,
          'mcp-session-id': sid,
        },
      )
    ).status,
    401,
  );
});
