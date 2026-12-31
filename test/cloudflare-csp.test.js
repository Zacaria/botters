import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runtime, ORIGIN } from './helpers/cloudflare.js';

test('hosted pages allow only the feedback origin in addition to existing connections', {
  timeout: 30000,
}, async (t) => {
  const { mf } = await runtime({
    assets: {
      directory: 'public',
      binding: 'ASSETS',
      routerConfig: { has_user_worker: true, invoke_user_worker_ahead_of_assets: true },
    },
  });
  t.after(() => mf.dispose());
  const response = await mf.dispatchFetch(ORIGIN + '/');
  assert.equal(response.status, 200);
  const policy = response.headers.get('content-security-policy');
  const directives = Object.fromEntries(
    policy
      .split(';')
      .map((d) => d.trim().split(/\s+/))
      .map(([key, ...values]) => [key, values]),
  );
  assert.deepEqual(directives, {
    'default-src': ["'self'"],
    'script-src': [
      "'self'",
      "'unsafe-inline'",
      "'wasm-unsafe-eval'",
      'https://havesome-feedback.havesomecode.io',
    ],
    'frame-src': ['https://havesome-feedback.havesomecode.io'],
    'style-src': ["'self'", "'unsafe-inline'"],
    'connect-src': [
      "'self'",
      'https://play.botters.havesomecode.io',
      'wss://play.botters.havesomecode.io',
      'https://havesome-feedback.havesomecode.io',
    ],
    'img-src': ["'self'", 'data:'],
    'frame-ancestors': ["'none'"],
    'base-uri': ["'none'"],
    'form-action': ["'self'"],
  });
  assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  await response.body?.cancel();
  const crossOrigin = await mf.dispatchFetch(ORIGIN + '/', {
    headers: { origin: 'https://other.invalid' },
  });
  assert.equal(crossOrigin.status, 403);
  await crossOrigin.body?.cancel();
});
