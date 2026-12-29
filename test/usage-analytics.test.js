import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium, expect } from '@playwright/test'

test('usage is anonymous, bounded, and never blocks practice', { timeout: 30000 }, async t => {
  const browser = await chromium.launch({ executablePath: process.env.BOTTERS_BROWSER || '/usr/bin/brave-browser', args: ['--no-sandbox', '--disable-dev-shm-usage'] })
  t.after(() => browser.close())
  const page = await browser.newPage(), requests = [], widget = [], errors = []
  page.on('pageerror', e => errors.push(e.message))
  await page.route('https://havesome-feedback.havesomecode.io/**', async route => {
    const request = route.request()
    if (new URL(request.url()).pathname === '/v1/usage') { requests.push({ body: request.postDataJSON(), headers: request.headers() }); return route.abort() }
    widget.push(request.url()); return route.fulfill({ contentType: 'text/javascript', body: '' })
  })
  await page.route('https://play.botters.havesomecode.io/**', async route => {
    const path = new URL(route.request().url()).pathname
    if (path === '/account' || path === '/live-config.json') return route.fulfill({ json: path === '/account' ? { required: true, origin: 'https://play.botters.havesomecode.io', user: null } : { accountRequired: true } })
    if (path === '/practice') return route.fulfill({ json: { ok: true } })
    const files = { '/': 'index.html', '/r/ABC234': 'index.html', '/sim.js': 'sim.js', '/wire.js': 'wire.js', '/live-client.js': 'public/live-client.js', '/browser-live.js': 'browser-live.js' }
    if (!files[path]) return route.fulfill({ status: 404 })
    return route.fulfill({ contentType: files[path].endsWith('.html') ? 'text/html' : 'text/javascript', body: await readFile(new URL('../' + files[path], import.meta.url), 'utf8') })
  })
  const origin = 'https://play.botters.havesomecode.io'
  await page.goto(origin + '/?utm_source=linkedin&utm_campaign=private-person@example.com')
  await expect(page.locator('#accountControls')).not.toHaveAttribute('hidden')
  await page.locator('#practice').click(); await expect(page.locator('#hud')).toContainText('battalions')
  await expect.poll(() => requests.length).toBe(1)
  assert.deepEqual(requests[0].body, { project: 'botters', version: '0.1.0', os: 'web', event: 'start', subject: 'practice', features: ['src-linkedin'] })
  assert.equal(requests[0].headers.referer, undefined); assert.equal(requests[0].headers.cookie, undefined)
  assert.equal(widget.length, 0)
  await page.goto(origin + '/?token=secret')
  await expect(page.locator('#authTitle')).toHaveText('Choose a new password')
  await expect(page.locator('#authSubmit')).toHaveText('Save password')
  await expect(page).toHaveURL(origin + '/')
  assert.equal(requests.length, 1); assert.equal(widget.length, 0)
  for (const path of ['/r/ABC234', '/#secret']) {
    await page.goto(origin + path); await expect(page.locator('#accountControls')).not.toHaveAttribute('hidden')
    await page.locator('#practice').click(); await expect(page.locator('#hud')).toContainText('battalions')
  }
  assert.equal(requests.length, 1); assert.equal(widget.length, 0)
  await page.goto(origin + '/?utm_source=private-person@example.com')
  await expect(page.locator('#accountControls')).not.toHaveAttribute('hidden')
  await page.locator('#practice').click(); await expect.poll(() => requests.length).toBe(2)
  assert.deepEqual(requests[1].body.features, []); assert.deepEqual(errors, [])
})
