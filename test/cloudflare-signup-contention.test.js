import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runtime, client } from './helpers/cloudflare.js';

const verify = async (c, mail) => {
  const link = new URL(
    (mail.at(-1).text || JSON.stringify(mail.at(-1))).match(/http\S+verify-email[^\s"\\]+/)[0],
  );
  assert.equal((await c.call('GET', link.pathname + link.search)).status, 302);
  return (await c.call('GET', '/api/auth/get-session')).body;
};

test('only the mailbox owner ends up with a working password when two people sign up with one address', async () => {
  const { mf, mail } = await runtime();
  try {
    const first = client(mf),
      owner = client(mf),
      email = 'contested@example.invalid';
    assert.equal(
      (
        await first.call('POST', '/api/auth/sign-up/email', {
          name: 'First',
          email,
          password: 'First-password-12345',
        })
      ).status,
      200,
    );
    assert.equal(
      (
        await owner.call(
          'POST',
          '/api/auth/sign-up/email',
          { name: 'Owner', email, password: 'Owner-password-12345' },
          { 'cf-connecting-ip': '203.0.113.9' },
        )
      ).status,
      200,
    );
    assert.equal(
      (
        await owner.call(
          'POST',
          '/api/auth/send-verification-email',
          { email, callbackURL: '/' },
          { 'cf-connecting-ip': '203.0.113.9' },
        )
      ).status,
      200,
    );
    assert.equal((await verify(owner, mail)).user.emailVerified, true);
    assert.equal(
      (
        await first.call('POST', '/api/auth/sign-in/email', {
          email,
          password: 'First-password-12345',
        })
      ).status,
      401,
    );
    assert.equal((await first.call('GET', '/api/auth/get-session')).body, null);
    assert.equal(
      (
        await owner.call(
          'POST',
          '/api/auth/request-password-reset',
          { email, redirectTo: 'http://localhost:8787' },
          { 'cf-connecting-ip': '203.0.113.9' },
        )
      ).status,
      200,
    );
    const token = new URL(
      mail
        .find((m) => m.subject === 'Reset your Botters password')
        .text.match(/http:\/\/[^\s]+/)[0],
    ).pathname
      .split('/')
      .at(-1);
    assert.equal(
      (
        await owner.call('POST', '/api/auth/reset-password', {
          token,
          newPassword: 'Owner-chosen-password-1',
        })
      ).status,
      200,
    );
    assert.equal(
      (
        await client(mf).call(
          'POST',
          '/api/auth/sign-in/email',
          { email, password: 'Owner-chosen-password-1' },
          { 'cf-connecting-ip': '203.0.113.10' },
        )
      ).status,
      200,
    );
    assert.equal(
      (
        await first.call('POST', '/api/auth/sign-in/email', {
          email,
          password: 'First-password-12345',
        })
      ).status,
      401,
    );
  } finally {
    await mf.dispose();
  }
});

test('retrying sign-up with the same password keeps it', async () => {
  const { mf, mail } = await runtime();
  try {
    const c = client(mf),
      email = 'retry@example.invalid',
      password = 'Retry-password-123456';
    for (let i = 0; i < 2; i++)
      assert.equal(
        (await c.call('POST', '/api/auth/sign-up/email', { name: 'Retry', email, password }))
          .status,
        200,
      );
    assert.equal((await verify(c, mail)).user.emailVerified, true);
    assert.equal(
      (
        await client(mf).call(
          'POST',
          '/api/auth/sign-in/email',
          { email, password },
          { 'cf-connecting-ip': '203.0.113.9' },
        )
      ).status,
      200,
    );
  } finally {
    await mf.dispose();
  }
});

const linkIn = (mail, subject) => {
  const u = new URL(mail.findLast((m) => m.subject === subject).text.match(/http:\/\/[^\s]+/)[0]);
  return u.pathname + u.search;
};
const signIn = (mf, email, password, ip) =>
  client(mf).call(
    'POST',
    '/api/auth/sign-in/email',
    { email, password },
    { 'cf-connecting-ip': ip },
  );

test('a verification link opened in another browser drops the sign-up password and lets the mailbox owner choose one', async () => {
  const { mf, mail } = await runtime();
  try {
    const stranger = client(mf),
      owner = client(mf),
      email = 'victim@example.invalid',
      password = 'Stranger-password-123';
    assert.equal(
      (
        await stranger.call('POST', '/api/auth/sign-up/email', {
          name: 'Stranger',
          email,
          password,
        })
      ).status,
      200,
    );
    const link = linkIn(mail, 'Verify your Botters email'),
      opened = await owner.call('GET', link);
    assert.equal(opened.status, 302);
    const landing = new URL(opened.headers.get('location'), 'http://localhost:8787'),
      token = landing.searchParams.get('token');
    assert.equal(landing.origin + landing.pathname, 'http://localhost:8787/');
    assert.equal(landing.searchParams.get('verified'), '1');
    assert.equal((await signIn(mf, email, password, '203.0.113.20')).status, 401);
    assert.equal((await owner.call('GET', '/api/auth/get-session')).body.user.email, email);
    assert.equal(
      (
        await owner.call('POST', '/api/auth/reset-password', {
          token,
          newPassword: 'Owner-chosen-password-1',
        })
      ).status,
      200,
    );
    assert.equal(
      (
        await owner.call('POST', '/api/auth/reset-password', {
          token,
          newPassword: 'Second-use-password-1',
        })
      ).status,
      400,
    );
    // The same link opened again leaves the chosen password alone and gives no new way to change it.
    assert.equal((await client(mf).call('GET', link)).headers.get('location'), '/');
    assert.equal((await signIn(mf, email, 'Owner-chosen-password-1', '203.0.113.21')).status, 200);
    assert.equal((await signIn(mf, email, password, '203.0.113.22')).status, 401);
  } finally {
    await mf.dispose();
  }
});

test('a forged link or a cookie from another sign-up never keeps or changes a password it does not match', async () => {
  const { mf, mail } = await runtime();
  try {
    const stranger = client(mf),
      owner = client(mf),
      email = 'target@example.invalid',
      password = 'Stranger-password-123';
    await owner.signUp('Elsewhere');
    await stranger.call(
      'POST',
      '/api/auth/sign-up/email',
      { name: 'Stranger', email, password },
      { 'cf-connecting-ip': '203.0.113.30' },
    );
    const link = linkIn(mail, 'Verify your Botters email');
    assert.match(
      (await client(mf).call('GET', link.replace(/token=[^&]+/, 'token=forged'))).headers.get(
        'location',
      ),
      /error=/,
    );
    assert.equal(
      (await signIn(mf, email, password, '203.0.113.31')).status,
      403,
      'a forged link changes nothing',
    );
    assert.match((await owner.call('GET', link)).headers.get('location'), /[?&]token=/);
    assert.equal((await signIn(mf, email, password, '203.0.113.32')).status, 401);
  } finally {
    await mf.dispose();
  }
});

test('a player who proves the password by signing in keeps it when verifying from that browser', async () => {
  const { mf, mail } = await runtime();
  try {
    const desktop = client(mf),
      phone = client(mf),
      { email, password } = await desktop.signUp('TwoDevices');
    assert.equal(
      (
        await phone.call(
          'POST',
          '/api/auth/sign-in/email',
          { email, password, callbackURL: '/' },
          { 'cf-connecting-ip': '203.0.113.40' },
        )
      ).status,
      403,
    );
    assert.equal(
      (await phone.call('GET', linkIn(mail, 'Verify your Botters email'))).headers.get('location'),
      '/',
    );
    assert.equal((await signIn(mf, email, password, '203.0.113.41')).status, 200);
  } finally {
    await mf.dispose();
  }
});
