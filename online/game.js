import { randomBytes, randomInt, createHash } from 'node:crypto';
import {
  createMatch,
  restore,
  snapshot,
  applyInput,
  step,
  view,
  rules,
  describe,
  changes,
  matchOptions,
  OPTIONS,
  HOUSE,
  HOUSE_DOCTRINE,
  TPS,
  W,
  H,
  MAX_GAMBITS,
  checkGambits,
} from '../sim.js';
import { board as fogBoard } from '../wire.js';
import { transaction } from './store.js';
import { rankPairs } from './ratings.js';

const token = () => randomBytes(24).toString('base64url');
const hash = (s) => createHash('sha256').update(s).digest('hex');
const fail = (status, message) => {
  throw Object.assign(new Error(message), { status });
};
// Control characters and direction overrides are dropped: a name or message must read as it was typed.
// Text with nothing to read (only joiners, marks or blank fillers) counts as empty.
const readable = (t) => (/[^\p{Cf}\p{Z}\p{M}\u115f\u1160\u2800\u3164\uffa0]/u.test(t) ? t : '');
const text = (s, max, fallback = '') =>
  typeof s === 'string'
    ? readable(
        s
          // biome-ignore lint/suspicious/noControlCharactersInRegex: stripping control characters from player text is the point
          .replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, '')
          .trim()
          .slice(0, max),
      ) || fallback
    : fallback;
const connected = (s, now) => !!s.agentSeen && now - s.agentSeen < 90000;
const active = (m) => !!m && !m.cancelled && !m.s.ended;
const PLANNING = [10, 20, 30],
  SESSION_TTL = 7 * 86400;
// Every started match stores a checkpoint for a day: bound how many one session can start.
const START_LIMIT = 12,
  START_WINDOW = 600000;
const DEFAULT_DOCTRINE =
  'Take free planets early, defend threatened planets, and attack weaker enemies. Never retreat from a larger battalion: flank it.';
const canonicalRules = (list) => {
  const error = checkGambits(list);
  if (error) fail(400, error);
  return list.map((r) => ({
    if: r.if,
    ...(r.p !== undefined ? { p: r.p } : {}),
    then: r.then,
    on: r.on !== false,
  }));
};
const cleanInput = (b) => {
  if (['route', 'split', 'surrender'].some((k) => b[k] !== undefined)) fail(400, 'Unknown action.');
  const keys = ['gambits', 'toggle', 'order', 'flank', 'detach', 'release'].filter(
    (k) => b[k] !== undefined,
  );
  if (keys.length !== 1) fail(400, 'Send exactly one input.');
  const k = keys[0],
    arg = b[k];
  if (k === 'gambits') return { gambits: canonicalRules(arg) };
  if (k === 'order') return { order: { bat: arg?.bat, x: arg?.x, y: arg?.y } };
  if (k === 'detach')
    return { detach: { bat: arg?.bat, ...(arg?.role !== undefined ? { role: arg.role } : {}) } };
  return { [k]: arg };
};
const parsePlay = (b) => {
  if (b.opening != null && checkGambits(b.opening)) fail(400, checkGambits(b.opening));
  return {
    ...matchOptions(b),
    vs: [...Object.keys(HOUSE), 'player'].includes(b.vs) ? b.vs : 'normal',
    planning: PLANNING.includes(b.planning) ? b.planning : 20,
    withAgent: b.withAgent !== false,
    opening: b.opening ? canonicalRules(b.opening) : null,
    anyMinutes: b.minutes === 'any',
    anyPlanets: b.planets === 'any',
  };
};
const sharedSettings = (req) => ({ ...matchOptions(req), planning: req.planning, vs: 'player' }); // human rooms and the queue are duels
const foes = (m, side) => m.players.filter((p) => p.side !== side);
const opponent = (m, side) => {
  const f = foes(m, side);
  return f.length > 1
    ? { ...f[0], name: `${f.length} house bots (${f[0].name.replace(/^house \(|\)$/g, '')})` }
    : f[0];
};
const emit = (m, p, message) => {
  p.events.push({ seq: ++p.seq, t: Math.floor(m.s.tick / TPS), text: message });
  p.events = p.events.slice(-200);
};
const feed = (m, p, who, message) => {
  p.feed.push({ t: Math.floor(m.s.tick / TPS), who, text: message });
  p.feed = p.feed.slice(-12);
};

function diffEvents(m, p) {
  const v = view(m.s, p.side),
    was = p.prev;
  p.prev = v;
  if (v.ended) return emit(m, p, `match over: you ${v.ended.result} (${v.ended.reason}).`);
  if (!was) return;
  for (const e of v.enemies)
    if (!was.enemies.some((o) => o.id === e.id))
      emit(m, p, `enemy battalion ${e.id} spotted at (${Math.round(e.x)},${Math.round(e.y)})`);
  for (const pl of v.planets)
    if (pl.owner !== was.planets[pl.id]?.owner)
      emit(m, p, `${pl.owner || 'neutral'} controls planet ${pl.id}`);
  for (const bat of was.battalions)
    if (!v.battalions.some((o) => o.id === bat.id)) emit(m, p, `battalion ${bat.id} lost`);
}

function matchFrame(m, side, now) {
  const p = m.players[side],
    foe = opponent(m, side);
  return {
    matchId: m.id,
    roomCode: m.roomCode,
    view: view(m.s, side),
    report: m.report?.[side],
    calls: p.calls,
    feed: p.feed,
    edits: p.edits,
    chat: (m.chat || []).map((c) => ({
      n: c.n,
      t: c.t,
      who: c.side === side ? 'you' : 'opponent',
      text: c.text,
    })),
    startsIn: m.waitingForAgent ? null : Math.max(0, Math.ceil((m.startsAt - now) / 1000)),
    waitingForAgent: !!m.waitingForAgent,
    me: { name: p.name, setup: p.setup, withAgent: p.withAgent, agentJoined: p.agentJoined },
    opponent: {
      name: foe.name,
      setup: foe.setup,
      human: !!foe.session,
      connected: !foe.session || now - foe.seen < 15000,
    },
    options: m.s.opts,
  };
}

export class OnlineGame {
  constructor(
    store,
    {
      now = Date.now,
      seed = () => randomInt(2 ** 31),
      origin = 'https://play.botters.havesomecode.io',
      deadline = Infinity,
      requireAccount = false,
      liveExchange = false,
      identity = null,
      startId,
      stateCache = null,
    } = {},
  ) {
    this.store = store;
    this.now = now;
    this.seed = seed;
    this.origin = origin;
    this.deadline = deadline;
    this.requireAccount = requireAccount;
    this.liveExchange = liveExchange;
    this.identity = identity?.emailVerified === true ? identity : null;
    this.startId = startId;
    this.stateCache = stateCache;
  }
  async request(method, path, q = new URLSearchParams(), body = {}) {
    if (!body || Array.isArray(body) || typeof body !== 'object') fail(400, 'Send a JSON object.');
    if (method === 'GET' && path === '/rules')
      return { online: true, map: { W, H }, maxGambits: MAX_GAMBITS, ...rules() };
    if (method === 'GET' && path === '/agent/poll' && this.requireAccount) {
      const bearer = q.get('token') || '';
      if (!/^[\w-]{32}$/.test(bearer)) fail(401, 'Invalid pairing token.');
      const key = `token:${hash(bearer)}`,
        pendingKey = `pending:${hash(bearer)}`;
      return transaction(
        this.store,
        async (tx) => {
          const grant = await tx.get(key),
            now = this.now();
          if (grant?.role === 'agent') {
            const owner = await tx.get(`session:${grant.id}`);
            if (
              !owner ||
              !owner.agentGranted ||
              owner.agentVersion !== grant.version ||
              grant.expires <= now
            )
              fail(401, 'Agent access was revoked or expired.');
            return { approved: true };
          }
          const pending = await tx.get(pendingKey);
          if (!pending || pending.expires <= now)
            fail(410, 'Pairing expired. Start a new request.');
          return { approved: false };
        },
        { deadline: this.deadline },
      );
    }
    const frameRead = method === 'GET' && path === '/state';
    return transaction(
      this.store,
      async (tx) => {
        const now = this.now();
        const loadSession = (id) =>
          tx.get(`session:${id}`, null, this.requireAccount ? 0 : SESSION_TTL);
        const ratingPrefix = this.requireAccount ? 'verified:' : '';
        const appendLog = async (m, entry) => {
          const chunk = await tx.get(`log:${m.id}:${Math.floor(m.logCount / 64)}`, []);
          chunk.push(entry);
          m.logCount++;
        };
        const attachState = (m, state, initial = false) => {
          delete m.s;
          Object.defineProperty(m, 's', { value: state, writable: true, configurable: true });
          tx.beforeCommit(async () => {
            m.stateTick = m.s.tick;
            if (
              initial ||
              (m.s.ended && !m.checkpointEnded) ||
              m.s.tick - (m.checkpointTick ?? 0) >= 100 ||
              m.catchupCheckpoint
            ) {
              await tx.set(`state:${m.id}`, snapshot(m.s));
              m.checkpointTick = m.s.tick;
              m.checkpointLog = m.logCount;
              m.checkpointEnded = !!m.s.ended;
            }
          });
          tx.afterCommit(() => {
            if (this.stateCache)
              this.stateCache.set(m.id, { tick: m.s.tick, log: m.logCount, state: m.s });
          });
        };
        const index = async () => {
          const idx = await tx.get('index', { queue: [], rooms: {} }, 0);
          idx.queue = idx.queue.filter((e) => now - e.seen < 90000);
          for (const [code, r] of Object.entries(idx.rooms))
            if (now - r.updated > 86400000) delete idx.rooms[code];
          return idx;
        };
        const updatedRatings = new Map();
        const board = async () => {
          const pairs = new Map([
            ...(await tx.get(`${ratingPrefix}leaderboard`, [], 0)),
            ...updatedRatings,
          ]);
          return rankPairs([...pairs])
            .slice(0, 10)
            .map(([, entry]) => {
              const { _owner, ...publicEntry } = entry;
              return publicEntry;
            });
        };
        const finish = async (m) => {
          if (!m.s.ended || m.report) return;

          const chunks = [];
          for (let i = 0; i < Math.ceil(m.logCount / 64); i++) {
            const chunk = await tx.get(`log:${m.id}:${i}`);
            if (!chunk) fail(503, 'Match log is unavailable. Retry shortly.');
            chunks.push(chunk);
          }
          m.report = m.players.map((p) => {
            const v = view(m.s, p.side);
            return {
              ...v.ended,
              you: v.totals.you,
              enemy: v.totals.enemy,
              planets: v.totals.planets,
            };
          });
          const rated =
            m.players.length === 2 &&
            (!this.requireAccount ||
              (m.players.every((p) => p.accountId) &&
                m.players[0].accountId !== m.players[1].accountId));
          if (rated) {
            const ratings = await Promise.all(
              m.players.map(async (p) => {
                const key = hash(
                  JSON.stringify([this.requireAccount ? p.accountId : p.name, p.setup]),
                );
                return {
                  key,
                  entry: await tx.get(
                    `${ratingPrefix}elo:${key}`,
                    { name: p.name, setup: p.setup, rating: 1000, games: 0 },
                    0,
                  ),
                };
              }),
            );
            const expected =
              1 / (1 + 10 ** ((ratings[1].entry.rating - ratings[0].entry.rating) / 400));
            const got = m.s.ended.winner === 0 ? 1 : m.s.ended.winner === null ? 0.5 : 0;
            const delta = Math.round(32 * (got - expected));
            if (ratings[0].key !== ratings[1].key)
              for (const [side, { key, entry }] of ratings.entries()) {
                const value = {
                  ...entry,
                  ...(this.requireAccount ? { _owner: hash(m.players[side].accountId) } : {}),
                  name: m.players[side].name,
                  rating: entry.rating + (side ? -delta : delta),
                  games: entry.games + 1,
                };
                await tx.set(`${ratingPrefix}elo:${key}`, value, 0);
                updatedRatings.set(key, value);
              }
          }
          for (const p of m.players)
            if (p.session) {
              const s = await loadSession(p.session);
              if (s)
                s.history = [
                  {
                    matchId: m.id,
                    ...m.report[p.side],
                    vs: opponent(m, p.side).name,
                    reason: m.s.ended.reason,
                  },
                  ...s.history,
                ].slice(0, 10);
            }
          m.finishedAt = now;
        };
        const loadMatch = async (id) => {
          if (!id) return null;
          const m = await tx.get(`match:${id}`);
          if (!m || m.cancelled) return null;
          if (m.waitingForAgent && now >= m.createdAt + 300000) {
            m.cancelled = true;
            for (const player of m.players)
              if (player.session) {
                const session = await loadSession(player.session);
                if (session?.match === m.id) {
                  session.match = null;
                  session.notice = 'Match cancelled: your agent did not join within 5 minutes.';
                }
              }
            return null;
          }
          const cached = this.stateCache?.get(id);
          let state;
          if (cached && cached.tick === m.stateTick && cached.log === m.logCount)
            state = structuredClone(cached.state);
          else {
            const checkpoint = await tx.get(`state:${id}`);
            // A finished match is kept a day; once its saved state is gone the match is over for everyone.
            if (!checkpoint) return null;
            state = restore(checkpoint);
            for (let i = m.checkpointLog || 0; i < m.logCount; i++) {
              const chunk = await tx.get(`log:${id}:${Math.floor(i / 64)}`);
              if (!chunk?.[i % 64]) return null;
              const e = chunk[i % 64];
              while (state.tick < e.tick && !state.ended) step(state);
              // An order the current rules refuse is skipped: the match goes on without it.
              applyInput(state, e.side, e.input);
            }
          }
          attachState(m, state);
          const target = m.waitingForAgent
            ? 0
            : Math.min(m.s.endTick, Math.max(0, Math.floor(((now - m.startsAt) * TPS) / 1000)));

          const batchEnd = Math.min(target, m.s.tick + 100),
            budgetEnd = Math.min(this.deadline - 500, performance.now() + 500);
          while (m.s.tick < batchEnd && !m.s.ended && performance.now() < budgetEnd) {
            step(m.s);
            if (m.s.tick % TPS === 0 || m.s.ended) for (const p of m.players) diffEvents(m, p);
          }
          if (m.s.tick < target && !m.s.ended)
            Object.defineProperty(m, 'catchupCheckpoint', { value: true });

          await finish(m);
          return m;
        };
        const start = async (entries, req, roomCode = null, waitingForAgent = false) => {
          const m = {
            id: this.startId || token(),
            s: createMatch(this.seed(), req),
            players: [],
            logCount: 0,
            roomCode,
            planning: req.planning,
            createdAt: now,
            waitingForAgent,
            startsAt: now + req.planning * 1000,
          };
          attachState(m, m.s, true);
          entries = Array.from({ length: 2 }, (_, side) => entries[side] || null);
          for (const [side, e] of entries.entries()) {
            const p = {
              side,
              session: e?.s.id || null,
              accountId: e?.s.accountId || null,
              name: e?.s.name || `house (${req.vs} · ${HOUSE_DOCTRINE[req.vs]})`,
              setup: e ? (e.req.withAgent ? e.s.setup : 'no agent') : 'fixed gambits',
              withAgent: !!e?.req.withAgent,
              agentJoined: false,
              openingBy: e?.req.opening ? 'human' : 'agent',
              events: [],
              seq: 0,
              sent: [],
              humanSent: [],
              calls: [],
              feed: [],
              prev: null,
              seen: now,
              edits: [],
            };
            m.players.push(p);
            const opening = e ? e.req.opening : HOUSE[req.vs];
            if (opening) {
              const input = { gambits: canonicalRules(opening) },
                before = structuredClone(m.s.gambits[side]);
              applyInput(m.s, side, input);
              await appendLog(m, { tick: 0, side, role: e ? 'human' : 'house', input });
              p.edits.push({
                t: 0,
                who: e ? 'you' : 'house',
                why: 'opening gambits',
                change: changes(before, m.s.gambits[side]),
              });
            }
            if (e) {
              e.s.match = m.id;
              e.s.side = side;
              e.s.queued = null;
              e.s.starts = [...(e.s.starts || []).filter((t) => now - t < START_WINDOW), now];
            }
            emit(
              m,
              p,
              `${waitingForAgent ? 'waiting for your agent' : `match starts in ${req.planning}s`}. Your home planet is at (${Math.round(m.s.planets[side].x)},${Math.round(m.s.planets[side].y)}). You start with three battalions.`,
            );
          }
          // One usage record per started match. `accounts` holds a pseudonym per account that changes every UTC day: it counts distinct players of the day and links no two days.
          if (this.requireAccount) {
            const day = new Date(now).toISOString().slice(0, 10),
              accounts = m.players.filter((p) => p.accountId);
            await tx.set(
              `usage:${m.id}`,
              {
                at: now,
                online: accounts.length > 1,
                agent: m.players.some((p) => p.withAgent),
                accounts: accounts.map((p) => hash(`${day}:${p.accountId}`)),
              },
              0,
            );
          }
          await tx.set(`match:${m.id}`, m);
          return m;
        };
        if (method === 'INTERNAL' && path === '/tick') {
          const m = await loadMatch(body.id);
          if (!m) return null;
          // Players on the match socket send no HTTP requests; their open socket is their presence.
          const live = m.players.filter((p) => body.live?.includes(p.side) && now - p.seen >= 5000);
          for (const p of live) p.seen = now;
          if (live.length) await tx.set(`match:${m.id}`, m);
          return {
            frames: m.players.map((p) => {
              const { view: ignored, ...meta } = matchFrame(m, p.side, now);
              return {
                ...meta,
                side: p.side,
                gambits: m.s.gambits[p.side],
                result: m.s.ended ? view(m.s, p.side).ended : null,
                board: fogBoard(m.s, p.side),
              };
            }),
            tick: m.s.tick,
            state: m.s,
          };
        }
        if (method === 'POST' && path === '/agent/pair' && this.requireAccount) {
          const agentToken = token(),
            id = token(),
            setup = text(body.setup, 40, 'agent');
          await tx.set(
            `pair:${id}`,
            { secretHash: hash(agentToken), setup, expires: now + 600000 },
            600,
          );
          await tx.set(`pending:${hash(agentToken)}`, { id, expires: now + 600000 }, 600);
          return { id, agentToken, approvalUrl: `${this.origin}/?pair=${id}`, expiresIn: 600 };
        }
        if (method === 'GET' && path === '/leaderboard') {
          if (this.requireAccount && !this.identity) fail(401, 'Sign in to play online.');
          return { leaderboard: await board() };
        }
        if (method === 'POST' && path === '/session') {
          if (this.requireAccount) {
            if (!this.identity) fail(401, 'Sign in and verify your email to play online.');
            const accountKey = `account:${hash(this.identity.id)}`,
              account = await tx.get(accountKey, null, 0);
            let s = account && (await tx.get(`session:${account.id}`, null, 0));
            if (!s) {
              s = {
                id: token(),
                accountId: this.identity.id,
                agentVersion: 0,
                name: text(this.identity.name, 24, 'you'),
                setup: 'no agent',
                doctrine: DEFAULT_DOCTRINE,
                agentSeen: 0,
                match: null,
                side: 0,
                queued: null,
                room: null,
                history: [],
              };
              await tx.set(`session:${s.id}`, s, 0);
              await tx.set(accountKey, { id: s.id }, 0);
            }
            const humanToken = token(),
              expires = this.liveExchange
                ? Math.min(this.identity.authExpires, now + SESSION_TTL * 1000)
                : now + SESSION_TTL * 1000;
            if (
              this.liveExchange &&
              (!this.identity.authSessionId || !Number.isFinite(expires) || expires <= now)
            )
              fail(401, 'Sign in again to connect to live play.');
            const key = `token:${hash(humanToken)}`;
            await tx.set(
              key,
              {
                id: s.id,
                role: 'human',
                accountId: s.accountId,
                expires,
                ...(this.liveExchange ? { authSessionId: this.identity.authSessionId } : {}),
              },
              Math.ceil((expires - now) / 1000),
            );
            if (!this.liveExchange) return { humanToken, sessionId: s.id };
            const liveTicket = token();
            await tx.set(`live-ticket:${hash(liveTicket)}`, { tokenKey: key }, 60);
            return { humanToken, sessionId: s.id, liveTicket };
          }
          // Isolated development fixture compatibility only; production requires accounts.
          const humanToken = token(),
            agentToken = token(),
            id = token();
          const s = {
            id,
            name: text(body.name, 24, 'you'),
            setup: text(body.setup, 40, 'no agent'),
            doctrine: DEFAULT_DOCTRINE,
            agentSeen: body.setup ? now : 0,
            match: null,
            side: 0,
            queued: null,
            room: null,
            history: [],
          };
          await tx.set(`session:${id}`, s, SESSION_TTL);
          await tx.set(`token:${hash(humanToken)}`, { id, role: 'human' }, SESSION_TTL);
          await tx.set(`token:${hash(agentToken)}`, { id, role: 'agent' }, SESSION_TTL);
          return { humanToken, agentToken, lobby: `${this.origin}/?s=${humanToken}` };
        }
        const bearer = q.get('token') || '';
        if (!/^[\w-]{32}$/.test(bearer)) fail(401, 'Unknown session. Open a new lobby.');
        const auth = await tx.get(`token:${hash(bearer)}`, null, SESSION_TTL);
        const s = auth && (await loadSession(auth.id));
        if (!s) fail(401, 'Unknown session. Open a new lobby.');
        if (this.requireAccount) {
          if (!s.accountId || auth.expires <= now || !auth.expires)
            fail(401, 'Access expired. Sign in or pair your agent again.');
          if (
            auth.role === 'human' &&
            (!this.identity || this.identity.id !== s.accountId || auth.accountId !== s.accountId)
          )
            fail(401, 'Sign in to your own account.');
          if (auth.role === 'agent' && auth.version !== s.agentVersion)
            fail(401, 'Agent access was revoked.');
          if (
            auth.role === 'agent' &&
            !(
              (method === 'GET' && ['/next', '/events', '/state'].includes(path)) ||
              (method === 'POST' && ['/input', '/call', '/play'].includes(path))
            )
          )
            fail(401, 'Agent access cannot perform human actions.');
        }
        if (!auth.touched || now - auth.touched >= 60000) auth.touched = now;
        if (!s.touched || now - s.touched >= 60000) {
          s.touched = now;
          // ponytail: one shared presence key, written once a minute per player; shard it if commit retries show up.
          const seen = await tx.get('presence', {}, 0);
          for (const [id, at] of Object.entries(seen)) if (now - at > 120000) delete seen[id];
          seen[s.id] = now;
        }
        const human = () => {
          if (auth.role !== 'human') fail(401, 'Human token required.');
        };
        const agent = () => {
          if (auth.role !== 'agent') fail(401, 'Agent token required.');
        };
        if (path.startsWith('/agent/')) {
          human();
          if (method === 'POST' && path === '/agent/revoke') {
            s.agentVersion++;
            s.agentGranted = false;
            s.agentSeen = 0;
            s.setup = 'no agent';
            return { ok: true };
          }
          const id = method === 'GET' ? q.get('id') : body.id;
          if (!/^[\w-]{32}$/.test(id || '')) fail(400, 'Invalid pairing request.');
          const pair = await tx.get(`pair:${id}`);
          if (!pair || pair.expires <= now)
            fail(410, 'Pairing expired. Ask your agent to start again.');
          if (pair.used) fail(409, 'Pairing already approved.');
          if (method === 'GET' && path === '/agent/request')
            return {
              setup: pair.setup,
              ...(pair.client && {
                client: {
                  name: text(pair.client.name, 80, 'Unnamed application'),
                  host: pair.client.host,
                },
              }),
            };
          if (method === 'POST' && path === '/agent/approve') {
            // Several agents (Claude, ChatGPT, a local client) stay connected together; Disconnect agent revokes them all.
            s.agentGranted = true;
            s.setup = pair.setup;
            s.agentSeen = now;
            pair.used = true;
            await tx.set(
              `token:${pair.secretHash}`,
              {
                id: s.id,
                role: 'agent',
                version: s.agentVersion,
                expires: now + SESSION_TTL * 1000,
              },
              SESSION_TTL,
            );
            return { ok: true };
          }
          fail(404, 'Unknown agent action.');
        }
        if (auth.role === 'agent' && (!s.agentSeen || now - s.agentSeen >= 15000))
          s.agentSeen = now;
        const m = await loadMatch(s.match),
          p = m?.players[s.side];
        if (p && now - p.seen >= 5000) p.seen = now;
        const requireMatch = () => {
          if (!m) fail(409, 'Not in a match.');
        };
        const mayStart = () => {
          if ((s.starts || []).filter((t) => now - t < START_WINDOW).length >= START_LIMIT)
            fail(429, 'Too many matches started. Retry in a few minutes.');
        };
        const roomInfo = async (idx) => {
          const room = idx.rooms[s.room];
          if (!room || !room.members.includes(s.id)) {
            s.room = null;
            return null;
          }
          const members = await Promise.all(room.members.map(loadSession));
          return {
            code: s.room,
            link: `${this.origin}/r/${s.room}`,
            host: room.host === s.id,
            settings: room.settings,
            players: members.filter(Boolean).map((o) => ({
              name: o.name,
              setup: o.setup,
              agent: connected(o, now),
              you: o.id === s.id,
            })),
            ready: room.ready.map((id) => room.members.indexOf(id)),
            live: active(m),
            matchId: room.match,
          };
        };
        if (method === 'GET' && path === '/lobby') {
          human();
          const idx = await index(),
            queued = idx.queue.find((e) => e.id === s.id);
          if (queued) queued.seen = now;
          s.queued = queued ? queued.at : null;
          return {
            online: true,
            name: s.name,
            agent: connected(s, now) ? s.setup : null,
            agentGranted: !!s.agentGranted,
            doctrine: s.doctrine,
            history: s.history.filter((h) => h.result),
            live: active(m),
            inMatch: !!m,
            notice: s.notice,
            queued: !!queued,
            queuedAt: s.queued,
            inQueue: idx.queue.length,
            playersOnline: Object.values(await tx.get('presence', {}, 0)).filter(
              (at) => now - at <= 120000,
            ).length,
            room: await roomInfo(idx),
            leaderboard: await board(),
            doctrineMax: 500,
            choices: { vs: Object.keys(HOUSE), ...OPTIONS, planning: PLANNING },
          };
        }
        if (method === 'POST' && path === '/profile') {
          human();
          if (active(m) && body.name !== undefined) fail(409, 'Change your name after the match.');
          if (body.name !== undefined) s.name = text(body.name, 24, s.name);
          if (typeof body.doctrine === 'string') {
            s.doctrine = body.doctrine.trim().slice(0, 500);
            if (active(m)) {
              emit(m, p, `HUMAN changed the doctrine: ${s.doctrine}`);
              feed(m, p, 'you', 'changed the doctrine');
            }
          }
          return { ok: true };
        }
        if (method === 'GET' && path === '/room') {
          human();
          return (await roomInfo(await index())) || fail(404, 'Room not found.');
        }
        if (method === 'POST' && path.startsWith('/rooms')) {
          human();
          const idx = await index();
          if (path === '/rooms/leave') {
            if (active(m)) fail(409, 'Finish the match before leaving the room.');
            const room = idx.rooms[s.room];
            if (room) {
              room.members = room.members.filter((id) => id !== s.id);
              room.ready = [];
              room.host = room.members[0];
              room.updated = now;
              if (!room.members.length) delete idx.rooms[s.room];
            }
            s.room = null;
            return { ok: true };
          }
          if (active(m) || s.queued) fail(409, 'Finish your match or cancel the queue first.');
          mayStart();
          if (path === '/rooms/rematch') {
            if (!m || (body.matchId !== undefined && body.matchId !== m.id))
              fail(409, 'This match is no longer available for a rematch.');
            if (!s.room) {
              const foe = opponent(m, s.side),
                other = foe.session && (await loadSession(foe.session));
              if (
                !other ||
                other.match !== m.id ||
                other.queued ||
                (other.room && other.room !== m.rematchRoomCode)
              )
                fail(409, 'Your opponent has left. Find a new opponent from the lobby.');
              const req = parsePlay(body);
              let room = idx.rooms[m.rematchRoomCode];
              if (!room) {
                let code;
                do {
                  code = Array.from(
                    { length: 6 },
                    () => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[randomInt(32)],
                  ).join('');
                } while (idx.rooms[code]);
                room = idx.rooms[code] = {
                  host: s.id,
                  members: [s.id],
                  invited: other.id,
                  settings: sharedSettings({ ...m.s.opts, planning: m.planning || 20 }),
                  ready: [s.id],
                  updated: now,
                  match: m.id,
                };
                m.rematchRoomCode = code;
                s.room = code;
                s.roomPrefs = req;
                return { ok: true, waiting: true };
              }
              if (
                room.match !== m.id ||
                room.invited !== s.id ||
                room.members.length !== 1 ||
                room.members[0] !== other.id
              )
                fail(409, 'This rematch is no longer available.');
              room.members.push(s.id);
              s.room = m.rematchRoomCode;
              s.roomPrefs = req;
            }
          }
          if (path === '/rooms' || path === '/rooms/join') {
            if (s.room && idx.rooms[s.room]) fail(409, 'Leave your current room first.');
            if (path === '/rooms') {
              const req = parsePlay(body);
              let code;
              do {
                code = Array.from(
                  { length: 6 },
                  () => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[randomInt(32)],
                ).join('');
              } while (idx.rooms[code]);
              idx.rooms[code] = {
                host: s.id,
                members: [s.id],
                settings: sharedSettings(req),
                ready: [],
                updated: now,
                match: null,
              };
              s.room = code;
              s.roomPrefs = req;
            } else {
              const code = text(body.code, 6).toUpperCase(),
                room = idx.rooms[code];
              if (!room) fail(404, 'Room not found. Check the code or ask for a new link.');
              if (room.invited && room.invited !== s.id)
                fail(403, 'This rematch is reserved for the original opponent.');
              if (room.members.length >= 2) fail(409, 'Room is full.');
              // A finished room can accept a replacement; an active match cannot.
              if (active(await loadMatch(room.match))) fail(409, 'This room is playing a match.');
              const req = parsePlay(body);
              room.members.push(s.id);
              room.ready = [];
              room.updated = now;
              s.room = code;
              s.roomPrefs = req;
            }
            return await roomInfo(idx);
          }
          const room = idx.rooms[s.room];
          if (!room || !room.members.includes(s.id)) fail(404, 'Room not found.');
          room.updated = now;
          if (path === '/rooms/player') {
            s.roomPrefs = parsePlay(body);
            return { ok: true };
          }
          if (path === '/rooms/settings') {
            if (room.host !== s.id) fail(403, 'Only the host can change room settings.');
            room.settings = sharedSettings(parsePlay(body));
            room.ready = [];
            return await roomInfo(idx);
          }
          if (!['/rooms/start', '/rooms/rematch'].includes(path)) fail(404, 'Unknown room action.');
          if (
            path === '/rooms/rematch' &&
            room.invited &&
            room.members.length === 1 &&
            room.members[0] === s.id
          )
            return { ok: true, waiting: true };
          if (room.members.length !== 2) fail(409, 'Wait for your opponent to join.');
          if (path === '/rooms/start' && room.host !== s.id)
            fail(403, 'Only the host can start the match.');
          if (active(await loadMatch(room.match))) fail(409, 'Room is already playing.');
          if (Object.keys(body).length) s.roomPrefs = parsePlay(body);
          if (path === '/rooms/rematch') {
            if (!room.match) fail(409, 'Start the first match before requesting a rematch.');
            if (!room.ready.includes(s.id)) room.ready.push(s.id);
            if (room.ready.length < room.members.length) return { ok: true, waiting: true };
          }
          const members = await Promise.all(room.members.map(loadSession));
          if (members.some((o) => !o)) fail(409, 'A player session expired. Create a new room.');
          room.match = (
            await start(
              members.map((o) => ({
                s: o,
                req: {
                  ...room.settings,
                  opening: o.roomPrefs?.opening || null,
                  withAgent: connected(o, now) && o.roomPrefs?.withAgent !== false,
                },
              })),
              room.settings,
              s.room,
            )
          ).id;
          room.ready = [];
          return { ok: true };
        }
        if (method === 'POST' && path === '/cancel') {
          human();
          const idx = await index();
          idx.queue = idx.queue.filter((e) => e.id !== s.id);
          s.queued = null;
          if (m?.waitingForAgent) {
            m.cancelled = true;
            s.match = null;
            s.notice = 'Match cancelled.';
          }
          return { ok: true };
        }
        if (method === 'POST' && path === '/start-without-agent') {
          human();
          if (!m?.waitingForAgent) fail(409, 'Match is not waiting for an agent.');
          m.waitingForAgent = false;
          m.startsAt = now + m.planning * 1000;
          p.withAgent = false;
          p.setup = 'no agent';
          return { ok: true };
        }
        if (method === 'POST' && path === '/play') {
          if (active(m)) fail(409, 'already in a match');
          if (s.room) fail(409, 'Leave your room before starting another match.');
          if (auth.role === 'agent' && !Object.keys(HOUSE).includes(body.vs))
            fail(403, 'Your agent can only start a house match.');
          mayStart();
          const req = parsePlay(auth.role === 'agent' ? { ...body, withAgent: true } : body),
            idx = await index();
          if (auth.role === 'agent' && idx.queue.some((e) => e.id === s.id))
            fail(409, 'Your human is waiting for a player.');
          idx.queue = idx.queue.filter((e) => e.id !== s.id);
          s.notice = null;
          if (req.vs !== 'player') {
            await start(
              [{ s, req }, null],
              req,
              null,
              auth.role === 'agent' || body.withAgent === true,
            );
            return { ok: true };
          }
          const entry = idx.queue.find(
            (e) =>
              (e.req.anyMinutes || req.anyMinutes || e.req.minutes === req.minutes) &&
              (e.req.anyPlanets || req.anyPlanets || e.req.planets === req.planets),
          );
          if (entry) {
            const other = await loadSession(entry.id);
            if (
              other &&
              (!this.requireAccount || (other.accountId && other.accountId !== s.accountId)) &&
              !active(await loadMatch(other.match)) &&
              !other.room
            ) {
              idx.queue = idx.queue.filter((e) => e.id !== entry.id);
              const chosen = {
                ...entry.req,
                minutes: entry.req.anyMinutes ? req.minutes : entry.req.minutes,
                planets: entry.req.anyPlanets ? req.planets : entry.req.planets,
              };
              await start(
                [
                  { s: other, req: entry.req },
                  { s, req },
                ],
                chosen,
              );
              return { ok: true };
            }
            idx.queue = idx.queue.filter((e) => e.id !== entry.id);
          }
          idx.queue.push({ id: s.id, req, at: now, seen: now });
          s.queued = now;
          return { ok: true, queued: true };
        }
        if (method === 'GET' && path === '/next') {
          agent();
          if (!active(m) || !p.withAgent) return { match: null };
          p.agentJoined = true;
          if (m.waitingForAgent) {
            m.waitingForAgent = false;
            m.startsAt = now + m.planning * 1000;
            emit(m, p, `match starts in ${m.planning}s.`);
          }
          return {
            match: {
              id: m.id,
              side: s.side,
              opponent: `${opponent(m, s.side).name} (${opponent(m, s.side).setup})`,
              options: m.s.opts,
              doctrine: s.doctrine,
              openingBy: p.openingBy,
              startsIn: Math.max(0, Math.ceil((m.startsAt - now) / 1000)),
              state: view(m.s, s.side),
            },
          };
        }
        if (frameRead) {
          requireMatch();
          if (this.requireAccount && auth.role === 'agent' && !p.withAgent)
            fail(403, 'Your human is playing this match alone.');
          const frame = matchFrame(m, s.side, now);
          if (auth.role === 'agent') delete frame.chat;
          return frame;
        }
        if (method === 'GET' && path === '/events') {
          agent();
          if (!m || !p.agentJoined)
            return { events: [], state: null, next: m && !p.withAgent ? 'solo' : 'join' };
          if (q.has('matchId') && q.get('matchId') !== m.id)
            fail(409, 'Match is no longer active.');
          const since = Number(q.get('since')) || 0;
          return {
            matchId: m.id,
            events: p.events.filter((e) => e.seq > since),
            state: view(m.s, s.side),
            startsIn: Math.max(0, Math.ceil((m.startsAt - now) / 1000)),
          };
        }
        if (method === 'POST' && path === '/surrender') {
          human();
          requireMatch();
          if (m.catchupCheckpoint) fail(503, 'Match is catching up. Retry shortly.');
          if (body.matchId !== undefined && body.matchId !== m.id)
            fail(409, 'Match is no longer active.');
          if (m.s.ended) fail(409, 'Match is over.');
          const input = { surrender: true };
          applyInput(m.s, s.side, input);
          await appendLog(m, { tick: m.s.tick, side: s.side, role: 'human', input });
          for (const player of m.players) diffEvents(m, player);
          await finish(m);
          return { ok: true };
        }
        if (method === 'POST' && path === '/input') {
          requireMatch();
          if (body.matchId !== undefined && body.matchId !== m.id)
            fail(409, 'Match is no longer active.');
          if (m.s.ended) fail(409, 'Match is over.');
          if (
            auth.role === 'agent' &&
            ['order', 'flank', 'detach', 'release'].some((k) => Object.hasOwn(body, k))
          )
            fail(403, 'Hand orders are for your human. Ask with call_human.');
          if (auth.role === 'agent' && !p.withAgent)
            fail(403, 'Your human is playing this match alone.');
          if (m.catchupCheckpoint) fail(503, 'Match is catching up. Retry shortly.');
          const sentKey = auth.role === 'agent' ? 'sent' : 'humanSent',
            limit = auth.role === 'agent' ? 5 : 15;
          p[sentKey] = p[sentKey].filter((t) => now - t < 1000);
          if (p[sentKey].length >= limit) fail(429, `max ${limit} inputs per second`);
          p[sentKey].push(now);
          const input = cleanInput(body),
            before = structuredClone(m.s.gambits[s.side]);
          if ((m.waitingForAgent || now < m.startsAt) && !('gambits' in input || 'toggle' in input))
            fail(409, 'Match not started: only gambits can change now.');
          const result = applyInput(m.s, s.side, input);
          if (!result.ok) fail(400, result.error);
          await appendLog(m, { tick: m.s.tick, side: s.side, role: auth.role, input });
          if (m.s.ended) {
            for (const player of m.players) diffEvents(m, player);
            await finish(m);
          }
          const why = text(body.why, 120),
            change = changes(before, m.s.gambits[s.side]),
            doctrine = 'gambits' in input || 'toggle' in input;
          if (doctrine)
            p.edits = [
              ...(p.edits || []),
              {
                t: Math.floor(m.s.tick / TPS),
                who: auth.role === 'agent' ? 'agent' : 'you',
                why,
                change,
              },
            ].slice(-10); // matches started before edits existed have none
          if (auth.role === 'human')
            emit(
              m,
              p,
              `HUMAN ${doctrine ? ('toggle' in input ? `switched ${change}` : `rewrote gambits: ${change}`) : JSON.stringify(input)}`,
            );
          const action = input.gambits
            ? 'gambits'
            : input.toggle !== undefined
              ? 'toggle'
              : input.order
                ? `ordered battalion ${input.order.bat}`
                : input.detach
                  ? `detached battalion ${input.detach.bat}`
                  : input.flank !== undefined
                    ? `flanked battalion ${input.flank}`
                    : input.release !== undefined
                      ? `released battalion ${input.release}`
                      : Object.keys(input)[0];
          feed(
            m,
            p,
            auth.role === 'human' ? 'you' : 'agent',
            `${auth.role === 'agent' && doctrine ? change : action}${why ? `: ${why}` : ''}`,
          );
          return result;
        }
        if (method === 'POST' && path === '/chat') {
          human();
          requireMatch();
          if (body.matchId !== undefined && body.matchId !== m.id)
            fail(409, 'Match is no longer active.');
          if (!active(m)) fail(409, 'Match is over.');
          if (!opponent(m, s.side).session) fail(409, 'Your opponent is the house.');
          const message = text(body.text, 140);
          if (!message) fail(400, 'Message is empty.');
          p.chatSent = (p.chatSent || []).filter((t) => now - t < 5000);
          if (p.chatSent.length >= 3) fail(429, 'max 3 messages per 5 seconds');
          p.chatSent.push(now);
          m.chatCount = (m.chatCount || 0) + 1;
          m.chat = [
            ...(m.chat || []),
            { n: m.chatCount, t: Math.floor(m.s.tick / TPS), side: s.side, text: message },
          ].slice(-30);
          return { ok: true };
        }
        if (method === 'POST' && ['/say', '/call', '/dismiss'].includes(path)) {
          requireMatch();
          if (body.matchId !== undefined && body.matchId !== m.id)
            fail(409, 'Match is no longer active.');
          if (!active(m)) fail(409, 'Match is over.');
          if (path === '/call') {
            agent();
            if (!p.withAgent) fail(403, 'Your human is playing alone.');
            const call = {
              bat: Number.isFinite(body.bat) ? body.bat : null,
              x: Number.isFinite(body.x) ? Math.round(body.x) : null,
              y: Number.isFinite(body.y) ? Math.round(body.y) : null,
              message: text(body.message, 140),
              t: Math.floor(m.s.tick / TPS),
            };
            p.calls = [
              ...p.calls.filter((c) => call.bat === null || call.bat !== c.bat),
              call,
            ].slice(-3);
            feed(m, p, 'agent', `asks you: ${call.message}`);
          } else {
            human();
            if (path === '/dismiss') p.calls.splice(Number(body.index), 1);
            else {
              const message = text(body.text, 140);
              feed(m, p, 'you', message);
              emit(
                m,
                p,
                `HUMAN says: ${message}${Number.isFinite(body.x) && Number.isFinite(body.y) ? ` at (${Math.round(body.x)},${Math.round(body.y)})` : ''}`,
              );
            }
          }
          return { ok: true };
        }
        fail(404, 'Not found.');
      },
      { deadline: this.deadline },
    );
  }
}
