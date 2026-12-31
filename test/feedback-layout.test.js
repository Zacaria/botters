import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { chromium, expect } from '@playwright/test';

// Fixture matches the deployed widget's fixed geometry (including both prompt variants),
// but makes no requests to the feedback service and does not submit feedback.
const widget = (variant) => `(() => {
  const host = document.createElement('div'); host.id = 'feedback-fixture'; document.body.append(host)
  const root = host.attachShadow({mode:'open'}); root.innerHTML = \`
    <style>
      .launcher { position:fixed; right:16px; bottom:16px; width:${variant === 'b' ? '237' : '48'}px; height:48px; z-index:2147483647; background:#ff2e88; border:0; border-radius:24px }
      .prompt-bubble { position:fixed; right:16px; bottom:76px; z-index:2147483647; width:max-content; max-width:min(260px,calc(100vw - 32px)); background:white; display:flex; font-family:system-ui,sans-serif }
      .prompt-message { border:0; background:none; text-align:left; padding:13px 0 13px 16px; font:14px/1.4 system-ui,sans-serif }
      .prompt-message b { display:block; font-size:15px } .prompt-cross { border:0; width:44px; height:44px; flex:none }
    </style><button class="launcher">Feedback</button>${variant === 'b' ? '' : '<div class="prompt-bubble"><button class="prompt-message"><b>A problem, an idea?</b>It goes straight to the team behind this site.</button><button class="prompt-cross">×</button></div>'}\`
})()`;

test('practice map and scrolled controls avoid both feedback prompt variants', {
  timeout: 90000,
}, async (t) => {
  const server = http.createServer(async (req, res) => {
    const path = new URL(req.url, 'http://localhost').pathname;
    if (path === '/live-config.json' || path === '/account') {
      res.setHeader('content-type', 'application/json');
      return res.end(
        JSON.stringify(
          path === '/account'
            ? { required: true, origin: `http://127.0.0.1:${server.address().port}`, user: null }
            : { accountRequired: true },
        ),
      );
    }
    if (path === '/practice' && req.method === 'POST') {
      res.setHeader('content-type', 'application/json');
      return res.end('{"ok":true}');
    }
    const files = {
      '/': 'index.html',
      '/sim.js': 'sim.js',
      '/wire.js': 'wire.js',
      '/browser-live.js': 'browser-live.js',
    };
    if (!files[path]) {
      res.statusCode = 404;
      return res.end();
    }
    res.setHeader('content-type', path === '/' ? 'text/html' : 'text/javascript');
    res.end(await readFile(files[path]));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => server.close(r)));
  const browser = await chromium.launch({
    executablePath: process.env.BOTTERS_BROWSER || '/usr/bin/brave-browser',
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });
  t.after(() => browser.close());
  for (const [width, height] of [
    [390, 844],
    [1280, 800],
  ])
    for (const variant of ['a', 'b', 'c'])
      await t.test(`${width}px variant ${variant}`, async () => {
        const page = await browser.newPage({
          viewport: { width, height },
          reducedMotion: 'reduce',
        });
        try {
          await page.route('https://havesome-feedback.havesomecode.io/widget.js', (route) =>
            route.fulfill({ contentType: 'text/javascript', body: widget(variant) }),
          );
          await page.goto(`http://127.0.0.1:${server.address().port}`);
          await page.waitForFunction(
            () => typeof document.querySelector('#practice').onclick === 'function',
          );
          await page.locator('#practice').click();
          await expect(page.locator('#hud')).toContainText('battalions');
          await expect(page.locator('#leave')).toBeVisible();
          await expect(page.locator('#feedback-fixture .launcher')).toBeVisible();
          if (process.env.BOTTERS_LAYOUT_CAPTURE && variant === 'a')
            await page.screenshot({
              path: `${process.env.BOTTERS_LAYOUT_CAPTURE}/feedback-${width}.png`,
            });
          const geometry = () =>
            page.evaluate(() => {
              const box = (el) => {
                const r = el.getBoundingClientRect();
                return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
              };
              const root = document.querySelector('#feedback-fixture').shadowRoot;
              return {
                canvas: box(document.querySelector('#c')),
                aside: box(document.querySelector('#game aside')),
                widgets: [...root.querySelectorAll('.launcher,.prompt-bubble')].map(box),
              };
            });
          const overlaps = (a, b) =>
            a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
          const g = await geometry();
          for (const widget of g.widgets) {
            assert.ok(!overlaps(g.canvas, widget), `canvas overlaps widget: ${JSON.stringify(g)}`);
            if (width === 390)
              assert.ok(
                g.aside.bottom <= widget.top,
                `scrolling panel overlaps widget: ${JSON.stringify(g)}`,
              );
          }
          for (const selector of [
            '#leave',
            '#guideSend',
            '#battalions button',
            '#flank',
            '#detach',
            '#runners',
            '#release',
            '#gambitsBox summary',
          ]) {
            const control = page.locator(selector).first();
            await control.evaluate((el) => el.scrollIntoView({ block: 'center' }));
            const result = await control.evaluate((el) => {
              const box = (e) => {
                const r = e.getBoundingClientRect();
                return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
              };
              const r = box(el),
                a = box(document.querySelector('#game aside')),
                root = document.querySelector('#feedback-fixture').shadowRoot;
              const hit = document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2);
              return {
                r,
                a,
                hit: hit === el || el.contains(hit),
                widgets: [...root.querySelectorAll('.launcher,.prompt-bubble')].map(box),
              };
            });
            assert.ok(
              result.r.top >= result.a.top - 1 && result.r.bottom <= result.a.bottom + 1,
              `${selector} clipped: ${JSON.stringify(result)}`,
            );
            assert.ok(
              result.r.left >= 0 && result.r.right <= width,
              `${selector} horizontally clipped`,
            );
            assert.ok(result.hit, `${selector} not hittable: ${JSON.stringify(result)}`);
            for (const w of result.widgets)
              assert.ok(
                !overlaps(result.r, w),
                `${selector} overlaps widget: ${JSON.stringify(result)}`,
              );
          }
          await page.locator('#battalions [data-bat]').first().click();
          const canvas = page.locator('#c'),
            box = await canvas.boundingBox();
          await canvas.click({ position: { x: box.width - 3, y: box.height - 3 } });
          await expect(page.locator('#toast')).toHaveText('Move ordered');
        } finally {
          await page.close();
        }
      });
});
