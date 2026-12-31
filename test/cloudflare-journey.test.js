import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMirror, decodeFrame } from '../wire.js';
import { runtime, client, ORIGIN } from './helpers/cloudflare.js';

test('workerd: pending pairing honors bounded HTTP polling without a match queue lock', {
  timeout: 10000,
}, async (t) => {
  const { mf } = await runtime();
  t.after(() => mf.dispose());
  const c = client(mf),
    pair = (await c.call('POST', '/agent/pair', {})).body;
  await c.call('GET', `/agent/poll?token=${pair.agentToken}`);
  const start = performance.now(),
    poll = await c.call('GET', `/agent/poll?token=${pair.agentToken}&timeout=1`);
  assert.equal(poll.body.approved, false);
  assert.ok(
    performance.now() - start >= 900,
    'The transport must honor timeout instead of busy-polling',
  );
});

test('workerd: verified accounts, unique live ticket, consent, two-player room and result', {
  timeout: 60000,
}, async (t) => {
  const { mf, db, mail } = await runtime({
    assets: {
      directory: 'public',
      binding: 'ASSETS',
      routerConfig: { has_user_worker: true, invoke_user_worker_ahead_of_assets: true },
    },
  });
  let ws;
  t.after(async () => {
    ws?.close();
    await mf.dispose();
  });
  const alice = client(mf),
    bob = client(mf);
  const signup = await alice.signUp('Alice');
  assert.equal(signup.status, 200, JSON.stringify(signup.body));
  assert.equal((await alice.call('POST', '/session', {})).status, 401);
  assert.equal(mail.length, 1);
  const verify = new URL(mail[0].text.match(/http:\/\/[^\s]+/)[0]);
  assert.equal((await alice.call('GET', verify.pathname + verify.search)).status, 302);
  assert.equal((await alice.call('GET', '/account')).body.user.name, 'Alice');
  assert.equal((await bob.signUp('Bob')).status, 200);
  const verifyB = new URL(mail[1].text.match(/http:\/\/[^\s]+/)[0]);
  await bob.call('GET', verifyB.pathname + verifyB.search);
  const a = (await alice.call('POST', '/session', {})).body,
    b = (await bob.call('POST', '/session', {})).body;
  assert.equal(typeof a.humanToken, 'string');
  const requests = await Promise.all([
    alice.call('POST', '/exchange', { ticket: a.liveTicket }),
    alice.call('POST', '/exchange', { ticket: a.liveTicket }),
  ]);
  assert.deepEqual(requests.map((r) => r.status).sort(), [200, 401]);
  assert.equal((await bob.call('POST', '/exchange', { ticket: b.liveTicket })).status, 200);
  assert.equal((await bob.call('GET', `/lobby?token=${a.humanToken}`)).status, 401);
  const pair = (await alice.call('POST', '/agent/pair', { setup: 'local MCP' })).body;
  assert.equal(
    (await alice.call('GET', `/agent/poll?token=${pair.agentToken}`)).body.approved,
    false,
  );
  assert.equal(
    (await alice.call('POST', `/agent/approve?token=${a.humanToken}`, { id: pair.id })).status,
    200,
  );
  assert.equal(
    (await alice.call('GET', `/agent/poll?token=${pair.agentToken}`)).body.approved,
    true,
  );
  assert.equal(
    (await alice.call('POST', `/play?token=${pair.agentToken}`, {})).status,
    403,
    'an agent starts house matches only',
  );
  const room = await alice.call('POST', `/rooms?token=${a.humanToken}`, {
    minutes: 3,
    planets: 16,
    planning: 10,
    withAgent: true,
  });
  assert.equal(room.status, 200, JSON.stringify(room.body));
  assert.equal(
    (await bob.call('POST', `/rooms/join?token=${b.humanToken}`, { code: room.body.code })).status,
    200,
  );
  assert.equal((await alice.call('POST', `/rooms/start?token=${a.humanToken}`, {})).status, 200);
  const next = await alice.call('GET', `/next?token=${pair.agentToken}`);
  assert.equal(typeof next.body.match?.id, 'string', JSON.stringify(next.body));
  for (const data of [{ text: 'Hold the center' }, { text: 'Look here', x: 123.4, y: 456.6 }]) {
    const sent = await alice.call('POST', `/say?token=${a.humanToken}`, data);
    assert.equal(sent.status, 200, JSON.stringify(sent.body));
  }
  assert.equal(
    (await bob.call('POST', `/say?token=${a.humanToken}`, { text: 'spoofed' })).status,
    401,
  );
  assert.equal(
    (await alice.call('POST', `/say?token=${pair.agentToken}`, { text: 'agent spoof' })).status,
    401,
  );
  assert.equal(
    (await client(mf).call('POST', `/say?token=${a.humanToken}`, { text: 'anonymous spoof' }))
      .status,
    401,
  );
  const events = (await alice.call('GET', `/events?token=${pair.agentToken}`)).body.events.map(
    (e) => e.text,
  );
  assert.ok(events.includes('HUMAN says: Hold the center'), JSON.stringify(events));
  assert.ok(events.includes('HUMAN says: Look here at (123,457)'), JSON.stringify(events));
  assert.ok(
    events.every((e) => !e.includes('spoof')),
    JSON.stringify(events),
  );
  assert.equal(
    (
      await alice.call('POST', `/input?token=${pair.agentToken}`, {
        gambits: [{ if: 'always', then: 'hold', on: true }],
      })
    ).status,
    200,
  );
  const state = await alice.call('GET', `/state?token=${a.humanToken}`);
  assert.equal(state.status, 200, JSON.stringify(state.body));
  const before = performance.now();
  const socketResponse = await mf.dispatchFetch(ORIGIN + `/socket?token=${a.humanToken}`, {
    headers: {
      upgrade: 'websocket',
      origin: ORIGIN,
      cookie: [...alice.cookies].map(([k, v]) => `${k}=${v}`).join('; '),
    },
  });
  assert.equal(socketResponse.status, 101);
  ws = socketResponse.webSocket;
  ws.accept();
  const frame = await new Promise((resolve, reject) => {
    ws.addEventListener('message', (e) => resolve(e.data), { once: true });
    setTimeout(() => reject(new Error('No real WebSocket frame')), 5000).unref();
  });
  const mirror = createMirror(),
    bytes = new Uint8Array(frame);
  assert.ok(bytes[0] & 1);
  decodeFrame(bytes, mirror);
  assert.equal(mirror.side, next.body.match.side);
  assert.ok(mirror.n > 0);
  assert.ok(performance.now() - before < 5000);
  ws.close();
  ws = null;
  assert.equal((await alice.call('POST', `/surrender?token=${a.humanToken}`, {})).status, 200);
  const lobby = await alice.call('GET', `/lobby?token=${a.humanToken}`);
  assert.equal(lobby.body.history.length, 1);
  assert.equal((await bob.call('GET', `/lobby?token=${b.humanToken}`)).body.history.length, 1);
  await alice.call('GET', `/state?token=${a.humanToken}`);
  await bob.call('GET', `/state?token=${b.humanToken}`);
  assert.equal((await alice.call('GET', `/lobby?token=${a.humanToken}`)).body.history.length, 1);
  const usage = await db
    .prepare("SELECT value, expires FROM game_records WHERE key LIKE 'usage:%'")
    .all();
  assert.equal(usage.results.length, 1);
  assert.equal(usage.results[0].expires, 0);
  const usageRecord = JSON.parse(usage.results[0].value);
  assert.deepEqual(Object.keys(usageRecord).sort(), ['accounts', 'agent', 'at', 'online']);
  assert.equal(usageRecord.online, true);
  // Two distinct daily pseudonyms, never the account ids themselves.
  const ids = (await db.prepare('SELECT id FROM "user"').all()).results.map((r) => r.id);
  assert.equal(new Set(usageRecord.accounts).size, 2);
  for (const id of ids) assert.ok(!usage.results[0].value.includes(id));
  assert.equal(usageRecord.agent, true);
  const ratings = await db
    .prepare("SELECT value FROM game_records WHERE key LIKE 'verified:elo:%'")
    .all();
  assert.deepEqual(
    ratings.results.map((r) => JSON.parse(r.value).games),
    [1, 1],
  );
});
