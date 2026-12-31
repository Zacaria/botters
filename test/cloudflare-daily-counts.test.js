import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runtime, client, ORIGIN } from './helpers/cloudflare.js';

const browser = {
  'sec-fetch-dest': 'document',
  'user-agent': 'Mozilla/5.0 (Macintosh) Chrome/131 Safari/537.36',
};
const counts = async (db) =>
  Object.fromEntries(
    (
      await db
        .prepare('SELECT name, n FROM daily_counts WHERE day=?')
        .bind(new Date().toISOString().slice(0, 10))
        .all()
    ).results.map((r) => [r.name, r.n]),
  );
const settle = () => new Promise((r) => setTimeout(r, 300));

test('workerd: daily counts take homepage visits and PLAY NOW starts, nothing else', {
  timeout: 30000,
}, async (t) => {
  const { mf, db } = await runtime({
    assets: {
      directory: 'public',
      binding: 'ASSETS',
      routerConfig: { has_user_worker: true, invoke_user_worker_ahead_of_assets: true },
    },
  });
  t.after(() => mf.dispose());
  const page = (path) => mf.dispatchFetch(ORIGIN + path, { headers: browser });
  assert.equal((await page('/')).status, 200);
  assert.equal((await page('/r/ABCDEF')).status, 200);
  // Not visits: scripts, crawlers, headless browsers, assets and other pages.
  await mf.dispatchFetch(ORIGIN + '/');
  await mf.dispatchFetch(ORIGIN + '/', { headers: { ...browser, 'user-agent': 'Googlebot/2.1' } });
  await mf.dispatchFetch(ORIGIN + '/', {
    headers: { ...browser, 'user-agent': 'HeadlessChrome/131' },
  });
  await page('/guide.html');
  await page('/sim.js');
  const c = client(mf);
  assert.equal((await c.call('POST', '/practice')).status, 200);
  assert.equal((await c.call('POST', '/practice')).status, 200);
  assert.equal((await c.call('GET', '/practice')).status, 404);
  assert.equal(
    (
      await mf.dispatchFetch(ORIGIN + '/practice', {
        method: 'POST',
        headers: { origin: 'https://elsewhere.example' },
      })
    ).status,
    403,
  );
  await settle();
  assert.deepEqual(await counts(db), { visit: 2, practice: 2 });
  // The table holds one row per day and counter, with no request detail.
  assert.deepEqual(
    (await db.prepare('PRAGMA table_info(daily_counts)').all()).results.map((r) => r.name),
    ['day', 'name', 'n'],
  );
});

test('docs/metrics.md query reads the day from D1', { timeout: 30000 }, async (t) => {
  const { mf, db } = await runtime({
    assets: {
      directory: 'public',
      binding: 'ASSETS',
      routerConfig: { has_user_worker: true, invoke_user_worker_ahead_of_assets: true },
    },
  });
  t.after(() => mf.dispose());
  await mf.dispatchFetch(ORIGIN + '/', { headers: browser });
  await client(mf).call('POST', '/practice');
  const now = Date.now(),
    day = new Date(now).toISOString().slice(0, 10);
  await db
    .prepare("INSERT INTO game_records(key,value,expires) VALUES('usage:a',?,0),('usage:b',?,0)")
    .bind(
      JSON.stringify({ at: now, online: false, agent: false, accounts: ['p1'] }),
      JSON.stringify({ at: now, online: true, agent: true, accounts: ['p1', 'p2'] }),
    )
    .run();
  await settle();
  const sql = (await readFile('docs/metrics.md', 'utf8')).match(/```sql\n([\s\S]*?)```/)[1];
  const { results } = await db.prepare(sql).all();
  assert.deepEqual(results[0], {
    day,
    visits: 1,
    guest_matches: 1,
    account_matches: 2,
    account_vs_human: 1,
    account_players: 2,
  });
});
