import { test } from 'node:test';
import assert from 'node:assert/strict';
import { OnlineGame } from '../online/game.js';
import { MemoryStore } from '../online/store.js';
import { replay, snapshot } from '../sim.js';

function fixture() {
  let now = 1_800_000_000_000;
  const store = new MemoryStore(() => now);
  const game = new OnlineGame(store, { now: () => now, origin: 'https://example.test' });
  const call = (s, method, path, body = {}, role = 'human') =>
    game.request(
      method,
      path,
      new URLSearchParams({ token: s?.[`${role}Token`] || '', timeout: '0' }),
      body,
    );
  const session = (name, setup) =>
    game.request('POST', '/session', new URLSearchParams(), { name, setup });
  return {
    game,
    store,
    call,
    session,
    advance: (ms) => {
      now += ms;
    },
  };
}

test('human opponent chat is private, bounded and rate limited', async () => {
  const f = fixture(),
    a = await f.session('a', 'agent'),
    b = await f.session('b', 'agent');
  await f.call(a, 'POST', '/play', { vs: 'player' });
  await f.call(b, 'POST', '/play', { vs: 'player' });
  const id = (await f.call(a, 'GET', '/state')).matchId;
  await assert.rejects(f.call(a, 'POST', '/chat', { text: 'stale', matchId: 'old' }), {
    status: 409,
    message: 'Match is no longer active.',
  });
  await assert.rejects(f.call(a, 'POST', '/chat', { text: ' ' }), { status: 400 });
  await assert.rejects(f.call(a, 'POST', '/chat', { text: 'agent' }, 'agent'), { status: 401 });
  await f.call(a, 'POST', '/chat', { text: 'x'.repeat(141), matchId: id });
  assert.equal((await f.call(a, 'GET', '/state')).chat[0].who, 'you');
  assert.deepEqual((await f.call(b, 'GET', '/state')).chat[0], {
    n: 1,
    t: 0,
    who: 'opponent',
    text: 'x'.repeat(140),
  });
  assert.equal('chat' in (await f.call(a, 'GET', '/state', {}, 'agent')), false);
  await f.call(a, 'POST', '/chat', { text: 'two' });
  await f.call(a, 'POST', '/chat', { text: 'three' });
  await assert.rejects(f.call(a, 'POST', '/chat', { text: 'four' }), {
    status: 429,
    message: 'max 3 messages per 5 seconds',
  });
  f.advance(5000);
  await f.call(a, 'POST', '/chat', { text: 'four' });
  await f.call(a, 'POST', '/surrender');
  await assert.rejects(f.call(a, 'POST', '/chat', { text: 'ended' }), { status: 409 });
  await f.call(a, 'POST', '/play', { vs: 'easy', withAgent: false });
  await assert.rejects(f.call(a, 'POST', '/chat', { text: 'house' }), {
    status: 409,
    message: 'Your opponent is the house.',
  });
});

test('agent starts only house matches and cannot give hand orders', async () => {
  const f = fixture(),
    a = await f.session('a', 'agent');
  await assert.rejects(f.call(a, 'POST', '/play', { vs: 'player' }, 'agent'), {
    status: 403,
    message: 'Your agent can only start a house match.',
  });
  await f.call(a, 'POST', '/play', { vs: 'easy', withAgent: false, planning: 30 }, 'agent');
  const waiting = await f.call(a, 'GET', '/state');
  assert.equal(waiting.waitingForAgent, true);
  assert.equal(waiting.me.withAgent, true);
  await assert.rejects(f.call(a, 'POST', '/play', { vs: 'easy' }, 'agent'), {
    status: 409,
    message: 'already in a match',
  });
  await assert.rejects(f.call(a, 'POST', '/input', { order: { bat: 0, x: 1, y: 1 } }, 'agent'), {
    status: 403,
    message: 'Hand orders are for your human. Ask with call_human.',
  });
  assert.equal((await f.call(a, 'GET', '/next', {}, 'agent')).match.startsIn, 30);
  assert.equal((await f.call(a, 'GET', '/state')).waitingForAgent, false);
});

test('house match waits for agent, then gives the full planning window', async () => {
  const f = fixture(),
    a = await f.session('a', 'agent');
  await f.call(a, 'POST', '/play', { vs: 'normal', withAgent: true, planning: 20 });
  f.advance(120000);
  const waiting = await f.call(a, 'GET', '/state');
  assert.equal(waiting.waitingForAgent, true);
  assert.equal(waiting.startsIn, null);
  assert.equal(waiting.view.tick, 0);
  await assert.rejects(f.call(a, 'POST', '/input', { order: { bat: 1, x: 100, y: 100 } }), {
    status: 409,
  });
  const joined = await f.call(a, 'GET', '/next', {}, 'agent');
  assert.equal(joined.match.startsIn, 20);
  f.advance(5000);
  const planning = await f.call(a, 'GET', '/state');
  assert.equal(planning.waitingForAgent, false);
  assert.equal(planning.startsIn, 15);
  assert.equal(planning.view.tick, 0);
});

test('waiting house match expires or can be cancelled without results', async () => {
  for (const timeout of [true, false]) {
    const f = fixture(),
      a = await f.session('a', 'agent');
    await f.call(a, 'POST', '/play', { withAgent: true });
    const id = (await f.call(a, 'GET', '/state')).matchId;
    if (timeout) f.advance(300000);
    else await f.call(a, 'POST', '/cancel');
    const lobby = await f.call(a, 'GET', '/lobby');
    assert.equal(lobby.live, false);
    assert.equal(lobby.inMatch, false);
    assert.match(lobby.notice, /cancelled/i);
    assert.deepEqual(lobby.history, []);
    assert.deepEqual(lobby.leaderboard, []);
    const saved = JSON.parse(await f.store.get(`match:${id}`));
    assert.equal(saved.cancelled, true);
    assert.equal(saved.report, undefined);
    assert.equal(
      [...f.store.data.keys()].some((key) => key.startsWith('elo:')),
      false,
    );
  }
});

test('start without agent starts planning and rooms still start immediately', async () => {
  const f = fixture(),
    a = await f.session('a', 'agent'),
    b = await f.session('b', 'agent');
  await f.call(a, 'POST', '/play', { withAgent: true, planning: 10 });
  f.advance(30000);
  await f.call(a, 'POST', '/start-without-agent');
  const frame = await f.call(a, 'GET', '/state');
  assert.equal(frame.startsIn, 10);
  assert.equal(frame.waitingForAgent, false);
  assert.equal(frame.me.withAgent, false);
  await f.call(a, 'POST', '/surrender');
  const room = await f.call(a, 'POST', '/rooms', { withAgent: true, planning: 10 });
  await f.call(b, 'POST', '/rooms/join', { code: room.code, withAgent: true });
  await f.call(a, 'POST', '/rooms/start', { withAgent: true, planning: 10 });
  const roomFrame = await f.call(a, 'GET', '/state');
  assert.equal(roomFrame.waitingForAgent, false);
  assert.equal(roomFrame.startsIn, 10);
});

test('role-scoped capabilities, validation, fog and server authority', async () => {
  const f = fixture(),
    a = await f.session('<A>', 'codex');
  assert.notEqual(a.humanToken, a.agentToken);
  assert.ok(a.humanToken.length >= 32);
  await assert.rejects(f.call(a, 'POST', '/profile', { name: 'bad' }, 'agent'), { status: 401 });
  await assert.rejects(
    f.call(a, 'POST', '/play', { opening: [{ if: 'constructor', then: 'hold' }] }),
    { status: 400 },
  );
  await f.call(a, 'POST', '/play', { vs: 'easy', withAgent: false, planning: 10 });
  const state = await f.call(a, 'GET', '/state');
  assert.equal(state.view.enemies.length, 0);
  assert.equal(state.s, undefined);
  assert.equal(state.log, undefined);
  assert.equal(state.opponent.name, 'house (easy · cautious)');
  await assert.rejects(f.call(a, 'POST', '/input', { toggle: 0 }, 'agent'), { status: 403 });
  await assert.rejects(f.call(a, 'POST', '/input', { order: { bat: 1, x: 200, y: 200 } }), {
    status: 409,
  });
  await assert.rejects(f.call({ humanToken: 'bad' }, 'GET', '/state'), { status: 401 });
});

test('atomic compatible matchmaking, any settings, cancellation, no duplicate/self match', async () => {
  const f = fixture(),
    a = await f.session('a'),
    b = await f.session('b'),
    c = await f.session('c');
  await f.call(a, 'POST', '/play', { vs: 'player', minutes: 8, planets: 25 });
  await f.call(b, 'POST', '/play', { vs: 'player', minutes: 3, planets: 9 });
  assert.equal((await f.call(a, 'GET', '/lobby')).queued, true);
  await f.call(c, 'POST', '/play', { vs: 'player', minutes: 'any', planets: 'any' });
  const [aa, cc] = await Promise.all([f.call(a, 'GET', '/state'), f.call(c, 'GET', '/state')]);
  assert.equal(aa.matchId, cc.matchId);
  assert.deepEqual(aa.options, { minutes: 8, planets: 25 });
  assert.equal((await f.call(b, 'GET', '/lobby')).queued, true);
  await f.call(b, 'POST', '/cancel');
  assert.equal((await f.call(b, 'GET', '/lobby')).queued, false);
  await assert.rejects(f.call(a, 'POST', '/play', { vs: 'player' }), { status: 409 });
});

test('lobby shows players online in the last two minutes and the queue size', async () => {
  const f = fixture(),
    a = await f.session('a'),
    b = await f.session('b');
  await f.call(a, 'GET', '/lobby');
  await f.call(b, 'POST', '/play', { vs: 'player' });
  assert.deepEqual(
    (({ playersOnline, inQueue }) => ({ playersOnline, inQueue }))(
      await f.call(a, 'GET', '/lobby'),
    ),
    { playersOnline: 2, inQueue: 1 },
  );
  f.advance(100000);
  await f.call(a, 'GET', '/lobby'); // b stays queued but stops polling
  f.advance(30000);
  assert.deepEqual(
    (({ playersOnline, inQueue }) => ({ playersOnline, inQueue }))(
      await f.call(a, 'GET', '/lobby'),
    ),
    { playersOnline: 1, inQueue: 0 },
  );
});

test('matchmaking rematch keeps the same two players and settings, with separate human consent', async () => {
  const f = fixture(),
    a = await f.session('a', 'codex'),
    b = await f.session('b', 'claude'),
    c = await f.session('c');
  const prefs = { vs: 'player', minutes: 8, planets: 25, planning: 30, withAgent: false };
  await f.call(a, 'POST', '/play', prefs);
  await f.call(b, 'POST', '/play', prefs);
  const first = await f.call(a, 'GET', '/state');
  assert.equal(first.opponent.human, true);
  await assert.rejects(f.call(a, 'POST', '/rooms/rematch', { matchId: first.matchId }), {
    status: 409,
  });
  await f.call(a, 'POST', '/surrender');
  await assert.rejects(f.call(a, 'POST', '/rooms/rematch', { matchId: first.matchId }, 'agent'), {
    status: 401,
  });
  await assert.rejects(f.call(c, 'POST', '/rooms/rematch', { matchId: first.matchId }), {
    status: 409,
  });
  await assert.rejects(
    f.call(a, 'POST', '/rooms/rematch', {
      matchId: first.matchId,
      opening: [{ if: 'bad', then: 'hold' }],
    }),
    { status: 400 },
  );
  assert.equal((await f.call(a, 'GET', '/lobby')).room, null);
  assert.deepEqual(
    await f.call(a, 'POST', '/rooms/rematch', { ...prefs, matchId: first.matchId }),
    { ok: true, waiting: true },
  );
  const waiting = await f.call(a, 'GET', '/lobby');
  assert.equal(waiting.live, false);
  assert.equal(waiting.room.players.length, 1);
  assert.equal(
    (await f.call(b, 'GET', '/lobby')).room,
    null,
    'Do not move the opponent without their consent',
  );
  assert.equal((await f.call(b, 'GET', '/state')).matchId, first.matchId);
  assert.equal(waiting.room.ready.length, 1);
  assert.deepEqual(await f.call(a, 'POST', '/rooms/rematch', { matchId: first.matchId }), {
    ok: true,
    waiting: true,
  });
  await assert.rejects(f.call(c, 'POST', '/rooms/join', { code: waiting.room.code }), {
    status: 403,
  });
  assert.equal((await f.call(c, 'GET', '/lobby')).room, null);
  assert.equal((await f.call(a, 'GET', '/room')).players.length, 1);
  const opening = [{ if: 'always', then: 'hold' }];
  await f.call(b, 'POST', '/rooms/rematch', {
    matchId: first.matchId,
    minutes: 3,
    planets: 9,
    planning: 10,
    withAgent: false,
    opening,
  });
  const again = await f.call(a, 'GET', '/state'),
    other = await f.call(b, 'GET', '/state');
  assert.equal(again.matchId, other.matchId);
  assert.notEqual(again.matchId, first.matchId);
  assert.equal(again.opponent.name, 'b');
  assert.equal(other.opponent.name, 'a');
  assert.deepEqual(again.options, { minutes: 8, planets: 25 });
  assert.equal(again.startsIn, 30);
  assert.equal(again.roomCode, waiting.room.code);
  assert.equal(other.roomCode, again.roomCode);
  assert.equal(again.me.withAgent, false);
  assert.equal(other.me.withAgent, false);
  assert.deepEqual(other.view.gambits, [{ ...opening[0], on: true }]);
  assert.equal((await f.call(a, 'GET', '/lobby')).history.length, 1);
});

test('matchmaking rematch handles concurrent acceptance and refuses stale or departed opponents', async () => {
  for (const departure of [null, 'queue', 'house', 'room']) {
    const f = fixture(),
      a = await f.session('a'),
      b = await f.session('b');
    const prefs = { vs: 'player', minutes: 3, planets: 9, planning: 10 };
    await f.call(a, 'POST', '/play', prefs);
    await f.call(b, 'POST', '/play', prefs);
    await f.call(a, 'POST', '/surrender');
    const old = await f.call(a, 'GET', '/state'),
      body = { matchId: old.matchId, withAgent: false };
    if (!departure) {
      const replies = await Promise.all([
        f.call(a, 'POST', '/rooms/rematch', body),
        f.call(b, 'POST', '/rooms/rematch', body),
      ]);
      assert.equal(replies.filter((r) => r.waiting).length, 1);
      assert.equal(
        (await f.call(a, 'GET', '/state')).matchId,
        (await f.call(b, 'GET', '/state')).matchId,
      );
      assert.notEqual((await f.call(a, 'GET', '/state')).matchId, old.matchId);
      await f.call(a, 'POST', '/surrender');
      await assert.rejects(f.call(a, 'POST', '/rooms/rematch', body), { status: 409 });
      assert.equal((await f.call(a, 'GET', '/room')).ready.length, 0);
    } else {
      if (departure === 'room') await f.call(b, 'POST', '/rooms', prefs);
      else
        await f.call(b, 'POST', '/play', {
          ...prefs,
          vs: departure === 'house' ? 'normal' : 'player',
        });
      const before = await f.call(b, 'GET', '/lobby');
      await assert.rejects(f.call(a, 'POST', '/rooms/rematch', body), { status: 409 });
      assert.equal((await f.call(a, 'GET', '/lobby')).room, null);
      assert.deepEqual(await f.call(b, 'GET', '/lobby'), before);
    }
  }
});

test('room host authority, code/link, settings, concurrent membership, finish and rematch', async () => {
  const f = fixture(),
    a = await f.session('a', 'A'),
    b = await f.session('b', 'B'),
    c = await f.session('c');
  const room = await f.call(a, 'POST', '/rooms', { minutes: 3, planets: 9, planning: 10 });
  assert.match(room.code, /^[A-Z2-9]{6}$/);
  assert.equal(room.link, `https://example.test/r/${room.code}`);
  const joins = await Promise.allSettled([
    f.call(b, 'POST', '/rooms/join', { code: room.code.toLowerCase() }),
    f.call(c, 'POST', '/rooms/join', { code: room.code }),
  ]);
  assert.equal(joins.filter((r) => r.status === 'fulfilled').length, 1);
  const guest = joins[0].status === 'fulfilled' ? b : c;
  await assert.rejects(f.call(guest, 'POST', '/rooms/start'), { status: 403 });
  await f.call(a, 'POST', '/rooms/start');
  await f.call(a, 'POST', '/surrender');
  const end = await f.call(a, 'GET', '/state');
  assert.ok(end.view.ended);
  assert.ok(end.report);
  const old = end.matchId;
  await f.call(guest, 'POST', '/rooms/rematch');
  assert.equal((await f.call(a, 'GET', '/room')).ready.length, 1);
  await f.call(a, 'POST', '/rooms/rematch');
  const again = await f.call(a, 'GET', '/state');
  assert.notEqual(again.matchId, old);
  assert.equal(again.matchId, (await f.call(guest, 'GET', '/state')).matchId);
  assert.equal((await f.call(a, 'GET', '/lobby')).history.length, 1);
});

test('rejected room join leaves membership, readiness, timestamps and guest preferences unchanged', async () => {
  const f = fixture(),
    host = await f.session('host'),
    guest = await f.session('guest'),
    replacement = await f.session('replacement');
  const room = await f.call(host, 'POST', '/rooms', { minutes: 3, planets: 9, planning: 10 });
  // Retain saved preferences from an earlier room so a partial overwrite is observable.
  await f.call(guest, 'POST', '/rooms', {
    withAgent: false,
    opening: [{ if: 'always', then: 'hold' }],
  });
  await f.call(guest, 'POST', '/rooms/leave');
  const sessions = () =>
    [...f.store.data.entries()]
      .filter(([key]) => key.startsWith('session:'))
      .map(([, r]) => JSON.parse(r.value));
  const beforeGuest = sessions().find((s) => s.name === 'guest');
  const idx = JSON.parse(await f.store.get('index'));
  // A host may already be ready while a finished room awaits a replacement.
  idx.rooms[room.code].ready = [idx.rooms[room.code].host];
  await f.store.commit([
    { key: 'index', raw: await f.store.get('index'), value: JSON.stringify(idx), ttl: 0 },
  ]);
  const beforeRoom = structuredClone(idx.rooms[room.code]);
  f.advance(1000);
  await assert.rejects(
    f.call(guest, 'POST', '/rooms/join', {
      code: room.code,
      opening: [{ if: 'always', then: 'hold', p: 100001 }],
    }),
    { status: 400 },
  );
  const afterRoom = JSON.parse(await f.store.get('index')).rooms[room.code];
  assert.deepEqual(afterRoom, beforeRoom);
  const afterGuest = sessions().find((s) => s.id === beforeGuest.id);
  assert.equal(afterGuest.room, beforeGuest.room);
  assert.deepEqual(afterGuest.roomPrefs, beforeGuest.roomPrefs);
  assert.equal((await f.call(host, 'GET', '/room')).players.length, 1);
  assert.equal((await f.call(guest, 'GET', '/lobby')).room, null);
  const joined = await f.call(replacement, 'POST', '/rooms/join', { code: room.code });
  assert.equal(joined.players.length, 2);
  assert.deepEqual(
    joined.players.map((p) => p.name),
    ['host', 'replacement'],
  );
  assert.deepEqual(joined.ready, []);
});

test('cold instance resumes, concurrent agent rate limit is shared, replay and Elo finish exactly once', async () => {
  const f = fixture(),
    a = await f.session('a', 'codex'),
    b = await f.session('b', 'claude');
  await f.call(a, 'POST', '/play', { vs: 'player', minutes: 3, planning: 10 });
  await f.call(b, 'POST', '/play', { vs: 'player', minutes: 3, planning: 10 });
  await f.call(a, 'GET', '/next', {}, 'agent');
  const results = await Promise.allSettled(
    Array.from({ length: 8 }, () =>
      f.call(a, 'POST', '/input', { gambits: [{ if: 'always', then: 'hold' }] }, 'agent'),
    ),
  );
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 5);
  assert.equal(results.filter((r) => r.reason?.status === 429).length, 3);
  f.advance(11_000);
  const before = await f.call(a, 'GET', '/state');
  const cold = new OnlineGame(f.store, { now: f.game.now, origin: 'https://example.test' });
  const after = await cold.request('GET', '/state', new URLSearchParams({ token: a.humanToken }));
  assert.deepEqual(before, after);
  await f.call(a, 'POST', '/surrender');
  await Promise.all(Array.from({ length: 6 }, () => f.call(a, 'GET', '/state')));
  const lobby = await f.call(a, 'GET', '/lobby');
  assert.equal(lobby.history.length, 1);
  assert.equal(lobby.leaderboard.length, 2);
  assert.ok(lobby.leaderboard.every((p) => p.games === 1 && p.setup));
  const persisted = new OnlineGame(f.store, { now: f.game.now });
  assert.deepEqual(await persisted.request('GET', '/leaderboard', new URLSearchParams()), {
    leaderboard: lobby.leaderboard,
  });
  const m = JSON.parse(await f.store.get(`match:${before.matchId}`));
  const log = (
    await Promise.all(
      Array.from({ length: Math.ceil(m.logCount / 64) }, (_, i) =>
        f.store.get(`log:${m.id}:${i}`).then(JSON.parse),
      ),
    )
  ).flat();
  const saved = JSON.parse(await f.store.get(`state:${m.id}`));
  assert.deepEqual(snapshot(replay(saved.seed, log, { ...saved.opts, tick: saved.tick })), saved);
});

test('surrender finishes either room side once, notifies both agents and permits rematch or leave', async () => {
  for (const side of [0, 1]) {
    const f = fixture(),
      a = await f.session('a', 'A'),
      b = await f.session('b', 'B');
    await assert.rejects(f.call(a, 'POST', '/surrender'), { status: 409 });
    const room = await f.call(a, 'POST', '/rooms', { minutes: 3, planets: 9, planning: 10 });
    await f.call(b, 'POST', '/rooms/join', { code: room.code });
    await f.call(a, 'POST', '/rooms/start');
    for (const player of [a, b]) await f.call(player, 'GET', '/next', {}, 'agent');
    if (side) f.advance(12_000);
    const loser = [a, b][side],
      winner = [a, b][1 - side];
    const before = await f.call(loser, 'GET', '/state');
    await assert.rejects(f.call(loser, 'POST', '/surrender', {}, 'agent'), { status: 401 });
    await assert.rejects(f.call(loser, 'POST', '/input', { surrender: true }, 'agent'), {
      status: 400,
    });
    assert.deepEqual(await f.call(loser, 'POST', '/surrender'), { ok: true });
    const lost = await f.call(loser, 'GET', '/state'),
      won = await f.call(winner, 'GET', '/state');
    assert.deepEqual(lost.view.ended, { reason: 'surrender', result: 'lost' });
    assert.deepEqual(won.view.ended, { reason: 'surrender', result: 'won' });
    assert.equal(lost.view.tick, before.view.tick);
    assert.equal(lost.report.result, 'lost');
    assert.equal(won.report.result, 'won');
    for (const [player, result] of [
      [loser, 'lost'],
      [winner, 'won'],
    ]) {
      const events = await f.call(player, 'GET', '/events', {}, 'agent');
      assert.equal(
        events.events.filter((e) => e.text.includes(`match over: you ${result} (surrender)`))
          .length,
        1,
      );
    }
    const m = JSON.parse(await f.store.get(`match:${lost.matchId}`));
    const log = (
      await Promise.all(
        Array.from({ length: Math.ceil(m.logCount / 64) }, (_, i) =>
          f.store.get(`log:${m.id}:${i}`).then(JSON.parse),
        ),
      )
    ).flat();
    const saved = JSON.parse(await f.store.get(`state:${m.id}`));
    assert.deepEqual(snapshot(replay(saved.seed, log, { ...saved.opts, tick: saved.tick })), saved);
    await assert.rejects(f.call(winner, 'POST', '/surrender'), { status: 409 });
    await assert.rejects(f.call(loser, 'POST', '/input', { toggle: 0 }), { status: 409 });
    f.advance(20_000);
    assert.deepEqual((await f.call(loser, 'GET', '/state')).view, lost.view);
    for (const player of [a, b]) {
      const lobby = await f.call(player, 'GET', '/lobby');
      assert.equal(lobby.live, false);
      assert.equal(lobby.history.length, 1);
      assert.equal(lobby.history[0].reason, 'surrender');
      assert.ok(lobby.leaderboard.every((p) => p.games === 1));
    }
    await f.call(loser, 'POST', '/rooms/rematch');
    await f.call(winner, 'POST', '/rooms/rematch');
    assert.notEqual((await f.call(loser, 'GET', '/state')).matchId, lost.matchId);
    await f.call(loser, 'POST', '/surrender');
    await f.call(loser, 'POST', '/rooms/leave');
    assert.equal((await f.call(loser, 'GET', '/lobby')).room, null);
  }
});

test('abandoned queue expires, room leave removes stale membership, ended input rejected', async () => {
  const f = fixture(),
    a = await f.session('a'),
    b = await f.session('b');
  await f.call(a, 'POST', '/play', { vs: 'player' });
  f.advance(100_000);
  await f.call(b, 'POST', '/play', { vs: 'player' });
  assert.equal((await f.call(b, 'GET', '/lobby')).live, false);
  await f.call(b, 'POST', '/cancel');
  await f.call(b, 'POST', '/rooms');
  await f.call(b, 'POST', '/rooms/leave');
  assert.equal((await f.call(b, 'GET', '/lobby')).room, null);
  await f.call(b, 'POST', '/play', { vs: 'normal', minutes: 3 });
  await f.call(b, 'POST', '/surrender');
  await assert.rejects(f.call(b, 'POST', '/input', { toggle: 0 }), { status: 409 });
});

test('old match-bound mutations cannot affect the next match', async () => {
  const f = fixture(),
    a = await f.session('a', 'agent');
  await f.call(a, 'POST', '/play', { withAgent: true });
  const old = (await f.call(a, 'GET', '/state')).matchId;
  await f.call(a, 'GET', '/next', {}, 'agent');
  await f.call(a, 'POST', '/surrender', { matchId: old });
  await f.call(a, 'POST', '/play', { withAgent: true });
  await f.call(a, 'GET', '/next', {}, 'agent');
  const before = await f.call(a, 'GET', '/state');
  assert.notEqual(before.matchId, old);
  for (const [path, body, role] of [
    ['/input', { toggle: 0 }, 'human'],
    ['/surrender', {}, 'human'],
    ['/say', { text: 'stale' }, 'human'],
    ['/dismiss', { index: 0 }, 'human'],
    ['/call', { message: 'stale' }, 'agent'],
  ]) {
    await assert.rejects(
      f.call(a, 'POST', path, { ...body, matchId: old }, role),
      { status: 409 },
      path,
    );
  }
  const after = await f.call(a, 'GET', '/state');
  assert.deepEqual(after, before);
});

test('online match-bound mutations retry atomically if rematch commits first', async () => {
  for (const [path, body, role] of [
    ['/input', { toggle: 0 }, 'human'],
    ['/surrender', {}, 'human'],
    ['/say', { text: 'late' }, 'human'],
    ['/dismiss', { index: 0 }, 'human'],
    ['/call', { message: 'late' }, 'agent'],
  ]) {
    const f = fixture(),
      a = await f.session('a', 'agent');
    await f.call(a, 'POST', '/play', { withAgent: true });
    await f.call(a, 'GET', '/next', {}, 'agent');
    const old = (await f.call(a, 'GET', '/state')).matchId;
    const commit = f.store.commit.bind(f.store);
    let release,
      entered,
      once = true;
    const gate = new Promise((r) => {
        release = r;
      }),
      started = new Promise((r) => {
        entered = r;
      });
    f.store.commit = async (entries) => {
      if (once) {
        once = false;
        entered();
        await gate;
      }
      return commit(entries);
    };
    const pending = f.call(a, 'POST', path, { ...body, matchId: old }, role).then(
      () => null,
      (e) => e,
    );
    await started;
    await f.call(a, 'POST', '/surrender', { matchId: old });
    await f.call(a, 'POST', '/play', { withAgent: true });
    await f.call(a, 'GET', '/next', {}, 'agent');
    const before = await f.call(a, 'GET', '/state');
    release();
    assert.equal((await pending)?.status, 409, path);
    assert.deepEqual(await f.call(a, 'GET', '/state'), before, path);
  }
});

test('a player connected only through the match socket still shows as connected to the opponent', async () => {
  const f = fixture(),
    a = await f.session('a'),
    b = await f.session('b');
  const prefs = { vs: 'player', withAgent: false };
  await f.call(a, 'POST', '/play', prefs);
  await f.call(b, 'POST', '/play', prefs);
  const { matchId } = await f.call(a, 'GET', '/state');
  f.advance(20000);
  const frames = await f.game.request('INTERNAL', '/tick', new URLSearchParams(), {
    id: matchId,
    live: [0, 1],
  });
  assert.deepEqual(
    frames.frames.map((frame) => frame.opponent.connected),
    [true, true],
  );
  f.advance(20000);
  const idle = await f.game.request('INTERNAL', '/tick', new URLSearchParams(), { id: matchId });
  assert.deepEqual(
    idle.frames.map((frame) => frame.opponent.connected),
    [false, false],
  );
});

test('agent doctrine edits are logged, hand orders refused, human toggles notify the agent', async () => {
  const f = fixture(),
    a = await f.session('a', 'agent');
  await f.call(a, 'POST', '/play', { vs: 'easy', withAgent: true });
  assert.deepEqual((await f.call(a, 'GET', '/state')).edits, []);
  await f.call(a, 'GET', '/next', {}, 'agent');
  for (const input of [
    { order: { bat: 0, x: 1, y: 1 } },
    { flank: 0 },
    { detach: { bat: 0 } },
    { release: 0 },
  ])
    await assert.rejects(f.call(a, 'POST', '/input', input, 'agent'), {
      status: 403,
      message: 'Hand orders are for your human. Ask with call_human.',
    });
  await f.call(
    a,
    'POST',
    '/input',
    { gambits: [{ if: 'always', then: 'hold' }], why: '  hold here  ' },
    'agent',
  );
  const edit = (await f.call(a, 'GET', '/state')).edits.at(-1);
  assert.equal(edit.who, 'agent');
  assert.equal(edit.why, 'hold here');
  assert.match(edit.change, /- IF planet_attacked → go/);
  await f.call(a, 'POST', '/input', { toggle: 0, why: 'pause' });
  assert.deepEqual((await f.call(a, 'GET', '/state')).edits.at(-1), {
    t: 0,
    who: 'you',
    why: 'pause',
    change: 'rule 1 off: IF always → hold',
  });
  const events = await f.call(a, 'GET', '/events', {}, 'agent');
  assert.ok(events.events.some((e) => e.text === 'HUMAN switched rule 1 off: IF always → hold'));
});

test('names and messages keep ordinary text and drop control and direction-override characters', async () => {
  const f = fixture(),
    a = await f.session('Ad\u202Enim\u0007'),
    b = await f.session('\u0645\u0631\u062D\u0628\u0627 \u{1F469}\u200D\u{1F680}');
  await f.call(a, 'POST', '/play', { vs: 'player' });
  await f.call(b, 'POST', '/play', { vs: 'player' });
  assert.equal((await f.call(b, 'GET', '/state')).opponent.name, 'Adnim');
  assert.equal(
    (await f.call(a, 'GET', '/state')).opponent.name,
    '\u0645\u0631\u062D\u0628\u0627 \u{1F469}\u200D\u{1F680}',
  );
  await f.call(a, 'POST', '/chat', { text: 'gg\u202E\r\n\u0000 wp' });
  assert.equal((await f.call(b, 'GET', '/state')).chat[0].text, 'gg wp');
  await assert.rejects(f.call(a, 'POST', '/chat', { text: '\u202E\u2067\u0001' }), { status: 400 });
});
