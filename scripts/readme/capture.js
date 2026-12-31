// README captures: a local house match (in-memory server, nothing stored) with a scripted demo agent.
// The agent makes the same HTTP calls as the MCP client (tools.js); the player is the fictional "Nova".
// Usage: npm run server (or PORT=… node server.js), then
//   node scripts/readme/capture.js            -> 2x PNGs in .tmp/readme/raw/
//   VIDEO=1 node scripts/readme/capture.js    -> 1600x900 recording in .tmp/readme/video/
// Needs @playwright/test and a Chromium (CHROMIUM, default /usr/bin/chromium).
import { chromium } from '@playwright/test';
import { mkdir } from 'node:fs/promises';

const O = process.env.BOTTERS_ORIGIN || 'http://localhost:8787';
const VIDEO = !!process.env.VIDEO;
const DIR = '.tmp/readme/' + (VIDEO ? 'video/' : 'raw/');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const api = async (method, path, body) =>
  (
    await fetch(O + path, {
      method,
      headers: { 'content-type': 'application/json' },
      body: body && JSON.stringify(body),
    })
  ).json();
const G = (cond, then, p) => ({ if: cond, then, ...(p !== undefined ? { p } : {}) });

const doctrine =
  'Grab the free planets on our half fast. Never fight a bigger battalion head-on: flank it. Keep one reserve near home.';
const script = [
  {
    at: 3,
    input: {
      gambits: [
        G('planet_attacked', 'go', 350),
        G('bigger_enemy_near', 'flank', 1.3),
        G('weaker_enemy_near', 'go', 0.8),
        G('small', 'go', 120),
        G('free_planet', 'go', 2000),
        G('always', 'hold'),
      ],
      why: 'Expand first, flank anything bigger, regroup small battalions.',
    },
  },
  {
    at: 21,
    input: {
      gambits: [
        G('planet_attacked', 'go', 350),
        G('bigger_enemy_near', 'flank', 1.3),
        G('weaker_enemy_near', 'go', 0.8),
        G('ally_fighting', 'flank', 450),
        G('free_planet', 'go', 2000),
        G('enemy_planet', 'go', 2000),
        G('always', 'hold'),
      ],
      why: 'Blue is fighting in the centre: send neighbours round its side.',
    },
  },
  {
    at: 25,
    call: { bat: 1, message: 'Take battalion 2 to the free planet below: blue is heading for it.' },
  },
];

// Demo agent: waits for the match, then plays its script against the match clock.
const session = await api('POST', '/session', { name: 'Nova', setup: 'claude-code' });
await api('POST', `/profile?token=${session.humanToken}`, { doctrine });
let stop = false;
const agent = (async () => {
  while (!stop) {
    const r = await api('GET', `/next?token=${session.agentToken}&timeout=20`);
    if (!r.match) continue;
    const t0 = Date.now();
    for (const step of script) {
      await sleep(Math.max(0, step.at * 1000 - (Date.now() - t0)));
      if (stop) return;
      await api('POST', `${step.call ? '/call' : '/input'}?token=${session.agentToken}`, {
        ...(step.call || step.input),
        matchId: r.match.id,
      });
    }
    return;
  }
})();

await mkdir(DIR, { recursive: true });
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM || '/usr/bin/chromium',
  args: ['--no-sandbox'],
});
const ctx = await browser.newContext({
  viewport: { width: 1600, height: VIDEO ? 900 : 1100 },
  deviceScaleFactor: VIDEO ? 1 : 2,
  ...(VIDEO ? { recordVideo: { dir: DIR, size: { width: 1600, height: 900 } } } : {}),
});
await ctx.route(/havesome-feedback|claude\.ai|chatgpt\.com/, (r) => r.abort()); // no widget, no assistant tab
const p = await ctx.newPage();
ctx.on('page', (pg) => {
  if (pg !== p) pg.close().catch(() => {});
});
const t00 = Date.now();
const shot = async (name) => {
  if (VIDEO) return console.log('mark', name, ((Date.now() - t00) / 1000).toFixed(2));
  await p.screenshot({ path: DIR + name + '.png' });
  console.log('shot', name);
};
const panelScroll = (to) =>
  p.evaluate((to) => {
    const sc = [...document.querySelectorAll('*')].find(
      (e) =>
        e.scrollHeight > e.clientHeight + 20 &&
        getComputedStyle(e).overflowY !== 'visible' &&
        e.contains(document.querySelector('#gambitsSummary')),
    );
    if (sc) sc.scrollTop = to === 'end' ? sc.scrollHeight : to;
  }, to);
const toPx = async (x, y) => {
  const r = await p.locator('#c').boundingBox();
  return { x: r.x + (x * r.width) / 1200, y: r.y + (y * r.height) / 700 };
};

await p.goto(session.lobby);
await sleep(2000);
await p.click('summary:has-text("Strategy & settings")');
await sleep(300);
await p.click('button:has-text("3 min")');
await p.click('button:has-text("10 s")');
await sleep(800);
if (VIDEO) {
  await p.click('summary:has-text("Strategy & settings")');
  await sleep(2500);
} else {
  await shot('lobby');
  await p.setViewportSize({ width: 1600, height: 900 });
}
await p.evaluate(() => scrollTo(0, 0));
await sleep(300);
await shot('play');
await p.click('button[data-assistant="Claude"]');
const t0 = Date.now(),
  at = (s) => sleep(Math.max(0, s * 1000 - (Date.now() - t0)));
await at(13);
await p.click('#gambitsSummary');
await at(24);
await shot('opening');
if (!VIDEO) {
  // journal on the agent's mid-match edit and its reason
  await p.evaluate(() =>
    [...document.querySelectorAll('#journal > *')]
      .reverse()
      .find((e) => /round its side/.test(e.textContent))
      ?.scrollIntoView({ block: 'start' }),
  );
  await sleep(500);
  await shot('agent');
  await panelScroll(0);
  await sleep(300);
}
await at(31);
const { view } = await api('GET', `/state?token=${session.humanToken}`);
const bat =
  view.battalions.find((b) => b.id === 1 && !b.fighting) ||
  view.battalions.filter((b) => !b.fighting).sort((u, w) => w.n - u.n)[0];
const planet = view.planets
  .filter((q) => q.owner !== 'you')
  .sort((u, w) => Math.hypot(u.x - bat.x, u.y - bat.y) - Math.hypot(w.x - bat.x, w.y - bat.y))[0];
let c = await toPx(bat.x, bat.y);
await p.mouse.move(c.x, c.y, { steps: 8 });
await p.mouse.click(c.x, c.y);
await sleep(1200);
await shot('hand-select');
c = await toPx(planet.x, planet.y);
await p.mouse.move(c.x, c.y, { steps: 12 });
await p.mouse.click(c.x, c.y);
await sleep(2000);
await shot('hand-order');
await at(42);
await shot('battle');
if (!VIDEO) {
  await p.click('#editG');
  await sleep(1000);
  await shot('editor');
  await p.click('#cancelG');
  await at(200);
  await sleep(3000);
  await shot('result');
} else await sleep(1500);
stop = true;
await ctx.close();
await browser.close();
await agent.catch(() => {});
process.exit(0);
