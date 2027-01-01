import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

const result = await build({
  entryPoints: [new URL('../cloudflare/match-room.js', import.meta.url).pathname],
  bundle: true,
  write: false,
  format: 'esm',
  plugins: [
    {
      name: 'fixture',
      setup(b) {
        b.onResolve(
          { filter: /^(cloudflare:workers|\.\.\/wire\.js|\.\/http\.js|\.\/authority\.js)$/ },
          (args) => ({ path: args.path, namespace: 'fixture' }),
        );
        b.onLoad({ filter: /.*/, namespace: 'fixture' }, (args) => ({
          contents: {
            'cloudflare:workers':
              'export class DurableObject { constructor(ctx, env) { this.ctx = ctx; this.env = env } }',
            '../wire.js':
              'export const createMirror=()=>({}), encodeFrame=()=>"frame", boardKey=()=>"board"',
            './http.js':
              'export const admission=(...a)=>globalThis.fixture.admission(...a), runGame=(...a)=>globalThis.fixture.runGame(...a), gameHTTP=()=>{}, failure=e=>{throw e}, json=()=>{}',
            './authority.js':
              'export const authorize=(...a)=>globalThis.fixture.authorize(...a), hash=()=>"hash"',
          }[args.path],
          loader: 'js',
        }));
      },
    },
  ],
});
const { MatchRoom } = await import(
  'data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].text).toString('base64')
);

function setup(t) {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now: 10000 });
  const old = {
    fixture: globalThis.fixture,
    WebSocketPair: globalThis.WebSocketPair,
    Response: globalThis.Response,
  };
  t.after(() => Object.assign(globalThis, old));
  const socket = {
    listeners: {},
    sent: [],
    closed: [],
    accept() {},
    addEventListener(type, fn) {
      this.listeners[type] = fn;
    },
    send(value) {
      this.sent.push(value);
    },
    close(code) {
      this.closed.push(code);
      this.listeners.close?.();
    },
  };
  // biome-ignore lint/complexity/useArrowFunction: the room calls it with `new`, which an arrow function rejects
  globalThis.WebSocketPair = function () {
    return [{}, socket];
  };
  globalThis.Response = class {
    constructor(_body, options) {
      Object.assign(this, options);
    }
  };
  const authority = {
    session: { match: 'match', side: 0 },
    token: { role: 'human', liveCookieHash: 'cookie' },
    expires: 100000,
  };
  let checks = 0;
  globalThis.fixture = {
    admission: async () => authority,
    authorize: async () => {
      checks++;
      return authority;
    },
    runGame: async () => ({ state: {}, frames: [{ board: {} }] }),
  };
  const room = new MatchRoom(
    { id: { equals: () => true }, storage: { put: async () => {}, getAlarm: async () => 1 } },
    { MATCHES: { idFromName: () => 'id' } },
  );
  return { room, socket, authority, checks: () => checks };
}
const flush = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};
async function connect(room) {
  await room.fetch(
    new Request('https://example.test/socket?token=x', { headers: { upgrade: 'websocket' } }),
  );
}

test('refresh proceeds while a serial job blocks frames', async (t) => {
  const { room, socket, checks } = setup(t);
  await connect(room);
  let release;
  const blocked = room.serial(
    () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  );
  t.mock.timers.tick(600);
  await flush();
  assert.ok(checks() > 0, 'authority must be refreshed despite the blocked queue');
  t.mock.timers.tick(450);
  await flush();
  assert.deepEqual(socket.closed, []);
  release();
  await blocked;
});

test('a 700 ms freeze of the isolate does not disconnect a player', async (t) => {
  const { room, socket } = setup(t);
  await connect(room);
  for (let i = 0; i < 4; i++) {
    t.mock.timers.tick(100);
    await flush();
  }
  t.mock.timers.setTime(Date.now() + 700);
  t.mock.timers.tick(100);
  await flush();
  assert.deepEqual(socket.closed, []);
});

test('one pending refresh cannot renew an expired lease or resurrect a socket', async (t) => {
  const { room, socket, authority } = setup(t);
  await connect(room);
  const entry = room.sockets.get(socket),
    originalUntil = entry.until;
  let resolve,
    calls = 0;
  globalThis.fixture.authorize = () => {
    calls++;
    return new Promise((r) => {
      resolve = r;
    });
  };
  t.mock.timers.tick(500);
  await flush();
  t.mock.timers.tick(400);
  await flush();
  assert.equal(calls, 1);
  t.mock.timers.tick(100);
  await flush();
  assert.deepEqual(socket.closed, [4401]);
  resolve(authority);
  await flush();
  assert.equal(entry.until, originalUntil);
  assert.equal(room.sockets.size, 0);
  assert.deepEqual(socket.closed, [4401]);
});

test('a late successful authority result is rejected even before watchdog fires', async (t) => {
  const { room, socket, authority } = setup(t);
  await connect(room);
  const entry = room.sockets.get(socket),
    originalUntil = entry.until;
  let resolve;
  globalThis.fixture.authorize = () =>
    new Promise((r) => {
      resolve = r;
    });
  t.mock.timers.tick(500);
  await flush();
  t.mock.timers.setTime(originalUntil);
  resolve(authority);
  await flush();
  assert.deepEqual(socket.closed, [4401]);
  assert.equal(entry.until, originalUntil);
  assert.equal(room.sockets.size, 0);
});

test('a refresh finishing after client close cannot renew the removed entry', async (t) => {
  const { room, socket, authority } = setup(t);
  await connect(room);
  const entry = room.sockets.get(socket),
    originalUntil = entry.until;
  let resolve;
  globalThis.fixture.authorize = () =>
    new Promise((r) => {
      resolve = r;
    });
  t.mock.timers.tick(500);
  await flush();
  socket.close(1000);
  resolve(authority);
  await flush();
  assert.equal(entry.until, originalUntil);
  assert.equal(room.sockets.size, 0);
  assert.deepEqual(socket.closed, [1000]);
});

test('authority expiry returned by refresh caps the lease', async (t) => {
  const { room, socket, authority } = setup(t);
  await connect(room);
  authority.expires = Date.now() + 700;
  t.mock.timers.tick(500);
  await flush();
  assert.equal(room.sockets.get(socket).until, authority.expires);
  t.mock.timers.tick(200);
  await flush();
  assert.deepEqual(socket.closed, [4401]);
});

test('revocation and changed match fail closed independently of the queue', async (t) => {
  for (const result of [
    () => Promise.reject(new Error('revoked')),
    () => Promise.resolve({ session: { match: 'other', side: 0 }, expires: 100000 }),
  ]) {
    await t.test('rejects invalid authority', async (t) => {
      const { room, socket } = setup(t);
      await connect(room);
      globalThis.fixture.authorize = result;
      t.mock.timers.tick(500);
      await flush();
      assert.deepEqual(socket.closed, [4401]);
      assert.equal(room.sockets.size, 0);
    });
  }
});

test('delayed initial or resync frame never sends after lease expiry', async (t) => {
  const { room, socket } = setup(t);
  await connect(room);
  const entry = room.sockets.get(socket),
    sent = socket.sent.length;
  let resolve;
  globalThis.fixture.runGame = () =>
    new Promise((r) => {
      resolve = r;
    });
  const pending = room.sendFrame(socket, entry);
  t.mock.timers.setTime(entry.until);
  resolve({ state: {}, frames: [{ board: {} }] });
  await pending;
  assert.equal(socket.sent.length, sent);
  assert.deepEqual(socket.closed, [4401]);
});
