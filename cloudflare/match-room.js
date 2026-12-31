import { DurableObject } from 'cloudflare:workers';
import { createMirror, encodeFrame, boardKey } from '../wire.js';
import { admission, gameHTTP, runGame, failure, json } from './http.js';
import { authorize, hash } from './authority.js';

const bounded = (work, ms = 750) => {
  let timer;
  return Promise.race([
    work,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('Authority unavailable')), ms);
    }),
  ]).finally(() => clearTimeout(timer));
};
export class MatchRoom extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sockets = new Map();
    this.stateCache = new Map();
    this.first = [];
    this.rest = [];
    this.waiting = new Map();
    this.timer = null;
    this.matchId = null;
  }
  // One job at a time. Frames and alarms go first, so requests never delay what both players watch.
  serial(fn, first = false) {
    return new Promise((resolve, reject) => {
      (first ? this.first : this.rest).push({ fn, resolve, reject });
      void this.drain();
    });
  }
  async drain() {
    if (this.draining) return;
    this.draining = true;
    for (
      let job = this.first.shift() || this.rest.shift();
      job;
      job = this.first.shift() || this.rest.shift()
    ) {
      try {
        job.resolve(await job.fn());
      } catch (e) {
        job.reject(e);
      }
    }
    this.draining = false;
  }
  // At most eight requests per player wait here: one player's burst never holds up the other.
  admit(side, fn) {
    const waiting = this.waiting.get(side) || 0;
    if (waiting >= 8)
      throw Object.assign(new Error('Too many requests at once. Retry shortly.'), { status: 429 });
    this.waiting.set(side, waiting + 1);
    return this.serial(fn).finally(() => this.waiting.set(side, this.waiting.get(side) - 1));
  }
  async wake(id) {
    if (!this.ctx.id.equals(this.env.MATCHES.idFromName(id))) throw new Error('Wrong match owner');
    this.matchId = id;
    await this.ctx.storage.put('matchId', id);
    if (!(await this.ctx.storage.getAlarm())) await this.ctx.storage.setAlarm(Date.now() + 1000);
  }
  async fetch(request) {
    try {
      if (request.headers.get('upgrade') !== 'websocket')
        return await this.admit(request.headers.get('x-botters-side') || '', () =>
          gameHTTP(this.env, request, this.stateCache),
        );
      const admitted = await bounded(admission(this.env, request));
      if (
        !admitted.session.match ||
        !this.ctx.id.equals(this.env.MATCHES.idFromName(admitted.session.match))
      )
        return json({ error: 'Match changed. Reconnect.' }, 409);
      await this.wake(admitted.session.match);
      if (admitted.token.role !== 'human')
        return json({ error: 'Human connection required.' }, 403);
      // Counted per side: one player's tabs never take the other player's place.
      if ([...this.sockets.values()].filter((e) => e.side === admitted.session.side).length >= 4)
        return json({ error: 'Too many connections. Close another game tab.' }, 429);
      const pair = new WebSocketPair(),
        server = pair[1];
      server.accept();
      const entry = {
        key: `token:${hash(new URL(request.url).searchParams.get('token') || '')}`,
        cookieHash: admitted.token.liveCookieHash,
        side: admitted.session.side,
        until: Math.min(Date.now() + 1000, admitted.expires),
        checked: Date.now(),
        matchId: admitted.session.match,
        mirror: createMirror(),
      };
      this.sockets.set(server, entry);
      const drop = () => {
        clearInterval(entry.watchdog);
        this.sockets.delete(server);
        if (!this.sockets.size) {
          clearTimeout(this.timer);
          this.timer = null;
        }
      };
      server.addEventListener('close', drop);
      server.addEventListener('error', drop);
      // Independent of the game queue. Rechecking well before the 1 s lease ends absorbs a slow D1 read or a stalled isolate.
      entry.watchdog = setInterval(() => {
        if (!this.sockets.has(server)) return drop();
        if (Date.now() >= entry.until) {
          server.close(4401, 'Access ended');
          return drop();
        }
        if (entry.refreshing || Date.now() - entry.checked < 200) return;
        entry.refreshing = true;
        const started = Date.now();
        void bounded(authorize(this.env, entry.key, entry.cookieHash))
          .then((a) => {
            if (!this.sockets.has(server)) return;
            if (
              Date.now() >= entry.until ||
              Date.now() >= a.expires ||
              a.session.match !== entry.matchId ||
              a.session.side !== entry.side
            )
              throw new Error('Access ended');
            entry.until = Math.min(started + 1000, a.expires);
            entry.checked = started;
          })
          .catch(() => {
            if (this.sockets.has(server)) {
              server.close(4401, 'Access ended');
              drop();
            }
          })
          .finally(() => {
            entry.refreshing = false;
          });
      }, 100);
      // One full frame at a time per connection, at most one a second: repeats while it is pending are dropped.
      server.addEventListener('message', (event) => {
        if (
          entry.resync ||
          Date.now() - (entry.resyncAt || 0) < 1000 ||
          typeof event.data !== 'string' ||
          event.data.length > 64
        )
          return;
        try {
          if (JSON.parse(event.data).t !== 'resync') return;
        } catch {
          return;
        }
        entry.resync = true;
        entry.resyncAt = Date.now();
        void this.serial(() => {
          entry.mirror.reset = true;
          return this.sendFrame(server, entry);
        })
          .catch(() => {})
          .finally(() => {
            entry.resync = false;
          });
      });
      try {
        await this.admit(String(entry.side), () => this.sendFrame(server, entry));
      } catch (e) {
        clearInterval(entry.watchdog);
        drop();
        throw e;
      }
      this.schedule();
      return new Response(null, { status: 101, webSocket: pair[0] });
    } catch (e) {
      return failure(e);
    }
  }
  async sendFrame(socket, entry) {
    const data = await runGame(
      this.env,
      'INTERNAL',
      '/tick',
      new URLSearchParams(),
      { id: entry.matchId },
      null,
      undefined,
      this.stateCache,
    );
    if (!data || !this.sockets.has(socket)) return;
    if (!this.sendAuthorized(socket, entry, encodeFrame(data.state, entry.side, entry.mirror)))
      return;
    const meta = { t: 'meta', ...data.frames[entry.side] };
    const text = JSON.stringify(meta);
    if (!this.sendAuthorized(socket, entry, text)) return;
    entry.meta = text;
    entry.metaAt = Date.now();
    entry.board = boardKey(meta.board);
  }
  sendAuthorized(socket, entry, data) {
    if (!this.sockets.has(socket)) return false;
    if (Date.now() >= entry.until) {
      socket.close(4401, 'Access ended');
      this.sockets.delete(socket);
      clearInterval(entry.watchdog);
      return false;
    }
    socket.send(data);
    return true;
  }
  schedule() {
    if (this.timer || !this.sockets.size) return;
    const delay = Math.max(0, (this.nextFrameAt || Date.now() + 100) - Date.now());
    this.timer = setTimeout(() => {
      this.timer = null;
      this.nextFrameAt = Date.now() + 100;
      void this.serial(() => this.frame(), true)
        .finally(() => this.schedule())
        .catch(() => {});
    }, delay);
  }
  async frame() {
    if (!this.sockets.size) return;
    try {
      const live = [...new Set([...this.sockets.values()].map((entry) => entry.side))];
      const data = await runGame(
        this.env,
        'INTERNAL',
        '/tick',
        new URLSearchParams(),
        { id: this.matchId, live },
        null,
        undefined,
        this.stateCache,
      );
      for (const [socket, entry] of this.sockets) {
        if (!data) continue;
        if (!this.sendAuthorized(socket, entry, encodeFrame(data.state, entry.side, entry.mirror)))
          continue;
        const meta = JSON.stringify({ t: 'meta', ...data.frames[entry.side] });
        const key = boardKey(data.frames[entry.side].board);
        if (
          key !== entry.board ||
          data.frames[entry.side].result ||
          (meta !== entry.meta && Date.now() - entry.metaAt >= 1000)
        ) {
          if (this.sendAuthorized(socket, entry, meta)) {
            entry.meta = meta;
            entry.metaAt = Date.now();
            entry.board = key;
          }
        }
      }
    } catch {
      for (const [socket, entry] of this.sockets) {
        clearInterval(entry.watchdog);
        socket.close(4503, 'Service unavailable');
      }
      this.sockets.clear();
    }
  }
  async alarm() {
    this.matchId ||= await this.ctx.storage.get('matchId');
    if (!this.matchId) return;
    try {
      const frames = await this.serial(
        () =>
          runGame(
            this.env,
            'INTERNAL',
            '/tick',
            new URLSearchParams(),
            { id: this.matchId },
            null,
            undefined,
            this.stateCache,
          ),
        true,
      );
      if (frames?.frames.some((f) => !f.result)) await this.ctx.storage.setAlarm(Date.now() + 1000);
    } catch {
      await this.ctx.storage.setAlarm(Date.now() + 1000);
    }
  }
}
