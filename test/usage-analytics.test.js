import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium, expect } from '@playwright/test';

test('usage is anonymous, bounded, and never blocks practice', { timeout: 30000 }, async (t) => {
  const browser = await chromium.launch({
    executablePath: process.env.BOTTERS_BROWSER || '/usr/bin/brave-browser',
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });
  t.after(() => browser.close());
  const page = await browser.newPage(),
    requests = [],
    widget = [],
    errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('https://havesome-feedback.havesomecode.io/**', async (route) => {
    const request = route.request();
    if (new URL(request.url()).pathname === '/v1/usage') {
      requests.push({ body: request.postDataJSON(), headers: request.headers() });
      return route.abort();
    }
    widget.push(request.url());
    return route.fulfill({ contentType: 'text/javascript', body: '' });
  });
  await page.route('https://play.botters.havesomecode.io/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/account' || path === '/live-config.json')
      return route.fulfill({
        json:
          path === '/account'
            ? { required: true, origin: 'https://play.botters.havesomecode.io', user: null }
            : { accountRequired: true },
      });
    if (path === '/practice') return route.fulfill({ json: { ok: true } });
    const files = {
      '/': 'index.html',
      '/r/ABC234': 'index.html',
      '/sim.js': 'sim.js',
      '/wire.js': 'wire.js',
      '/live-client.js': 'public/live-client.js',
      '/browser-live.js': 'browser-live.js',
    };
    if (!files[path]) return route.fulfill({ status: 404 });
    return route.fulfill({
      contentType: files[path].endsWith('.html') ? 'text/html' : 'text/javascript',
      body: await readFile(new URL('../' + files[path], import.meta.url), 'utf8'),
    });
  });
  const origin = 'https://play.botters.havesomecode.io';
  const play = async () => {
    await expect(page.locator('#accountControls')).not.toHaveAttribute('hidden');
    await page.locator('#practice').click();
    await expect(page.locator('#hud')).toContainText('battalions');
  };
  const sent = async (n) => {
    await expect.poll(() => requests.length).toBe(n);
    return requests.slice(-2).map((r) => [r.body.event, r.body.subject, r.body.features]);
  };

  await page.goto(origin + '/?utm_source=linkedin&utm_campaign=private-person@example.com');
  await play();
  assert.deepEqual(await sent(2), [
    ['visit', undefined, ['src-linkedin']],
    ['start', 'practice', ['src-linkedin']],
  ]);
  assert.deepEqual(requests[1].body, {
    project: 'botters',
    version: '0.1.0',
    os: 'web',
    event: 'start',
    subject: 'practice',
    features: ['src-linkedin'],
  });
  assert.equal(requests[1].headers.referer, undefined);
  assert.equal(requests[1].headers.cookie, undefined);
  assert.equal(widget.length, 1, 'campaign visitors keep the feedback button');

  await page.goto(origin + '/?utm_source=reddit&utm_campaign=launch');
  await sent(3);
  await page.goto(origin + '/');
  await play(); // signing in returns here, without the query
  assert.deepEqual(await sent(5), [
    ['visit', undefined, ['src-reddit', 'cmp-launch']],
    ['start', 'practice', ['src-reddit', 'cmp-launch']],
  ]);
  await page.reload();
  await expect(page.locator('#accountControls')).not.toHaveAttribute('hidden');
  await sent(5);

  const loaded = widget.length;
  await page.goto(origin + '/?token=secret');
  await expect(page.locator('#authTitle')).toHaveText('Choose a new password');
  await expect(page.locator('#authSubmit')).toHaveText('Save password');
  await expect(page).toHaveURL(origin + '/');
  for (const path of ['/r/ABC234', '/r/ABC234?utm_source=x', '/#secret']) {
    await page.goto(origin + path);
    await play();
  }
  await sent(5);
  assert.equal(widget.length, loaded, 'private addresses never reach the widget');

  await page.goto(origin + '/?utm_source=private-person@example.com');
  await play();
  assert.deepEqual(await sent(7), [
    ['visit', undefined, []],
    ['start', 'practice', []],
  ]);
  assert.deepEqual(errors, []);
});
