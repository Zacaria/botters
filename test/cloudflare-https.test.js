import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runtime, client } from './helpers/cloudflare.js';

test('the public site sends plain HTTP to HTTPS and keeps browsers there', async () => {
  const site = 'botters.example.invalid',
    { mf } = await runtime({ bindings: { SITE_URL: `https://${site}` } });
  try {
    const call = (url, method = 'GET', headers = {}) =>
      mf.dispatchFetch(url, {
        method,
        headers,
        redirect: 'manual',
        ...(method === 'POST'
          ? { body: '{"email":"a@example.invalid","password":"Plain-text-password-1"}' }
          : {}),
      });
    for (const [path, method] of [
      ['/', 'GET'],
      ['/account?x=1&y=2', 'GET'],
      ['/api/auth/sign-in/email', 'POST'],
      ['/mcp', 'POST'],
      ['/token', 'OPTIONS'],
      ['//elsewhere.invalid/', 'GET'],
    ]) {
      const r = await call(`http://${site}${path}`, method, { 'content-type': 'application/json' });
      await r.text();
      assert.equal(r.status, 308, path);
      assert.equal(r.headers.get('location'), `https://${site}${path}`);
    }
    for (const [path, method, status] of [
      ['/account', 'GET', 200],
      ['/nowhere', 'GET', 404],
      ['/api/auth/get-session', 'GET', 200],
      ['/mcp', 'POST', 401],
      ['/.well-known/oauth-authorization-server', 'GET', 200],
      ['/token', 'OPTIONS', 204],
      ['/authorize', 'GET', 400],
    ]) {
      const r = await call(`https://${site}${path}`, method, {
        'content-type': 'application/json',
      });
      await r.text();
      assert.equal(r.status, status, path);
      assert.equal(r.headers.get('strict-transport-security'), 'max-age=31536000', path);
    }
  } finally {
    await mf.dispose();
  }
});

test('a local HTTP site is neither redirected nor pinned to HTTPS', async () => {
  const { mf } = await runtime();
  try {
    const r = await client(mf).call('GET', '/account');
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('strict-transport-security'), null);
  } finally {
    await mf.dispose();
  }
});
