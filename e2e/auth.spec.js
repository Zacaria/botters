import { test, expect, verifyEmail, enterAccount } from './fixtures.js';

test('browser signup, native local email verification, sign-in and sign-out', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/');
  await expect(page.locator('#authTitle')).toHaveText('Sign in to play online');
  await page.locator('#emailLogin').click();
  await page.locator('#signupMode').click();
  await page.locator('#signupName').fill('Browser signup');
  await page.locator('#authEmail').fill('player999@example.invalid');
  await page.locator('#authPassword').fill('Browser-local-proof-password-1234');
  await page.locator('#authSubmit').click();
  await expect(page.locator('#authMessage')).toContainText(
    'Check your inbox at player999@example.invalid',
  );
  await expect(page.locator('#authTitle')).toHaveText('Sign in to play online');
  await expect(page.locator('#authEmail')).toHaveValue('player999@example.invalid');
  await expect(page.locator('#authPassword')).toHaveAttribute('placeholder', '');
  await verifyEmail(page, 'player999@example.invalid');
  await expect(page.locator('#accountName')).toHaveText('Browser signup');
  await expect(page.locator('#play')).toBeVisible();
  await page.locator('#signout').click();
  await expect(page.locator('#authTitle')).toHaveText('Sign in to play online');
  expect(errors).toEqual([]);
});

test('verifying from another device asks for a password, then signs in with it', async ({
  page,
  browser,
  baseURL,
}) => {
  const email = 'twodevices@example.invalid',
    other = await browser.newContext({ baseURL }),
    phone = await other.newPage();
  try {
    expect(
      (
        await page.request.post(baseURL + '/api/auth/sign-up/email', {
          headers: { origin: baseURL },
          data: {
            email,
            password: 'Desktop-sign-up-password-1',
            name: 'Two devices',
            callbackURL: '/',
          },
        })
      ).status(),
    ).toBe(200);
    await phone.setViewportSize({ width: 390, height: 844 });
    await phone.goto('/');
    await verifyEmail(phone, email);
    await expect(phone.locator('#authTitle')).toHaveText('Choose a new password');
    await expect(phone.locator('#authMessage')).toHaveText(
      'Email verified. Choose the password for this account.',
    );
    expect(new URL(phone.url()).search).toBe('');
    if (process.env.BOTTERS_SECURITY_EVIDENCE)
      await phone.screenshot({
        path: process.env.BOTTERS_SECURITY_EVIDENCE + '/choose-password-390.png',
      });
    await phone.locator('#authPassword').fill('Phone-chosen-password-1');
    await phone.locator('#authSubmit').click();
    await expect(phone.locator('#authMessage')).toContainText('Password saved');
    await phone.locator('#authEmail').fill(email);
    await phone.locator('#authPassword').fill('Phone-chosen-password-1');
    await phone.locator('#authSubmit').click();
    await expect(phone.locator('#accountName')).toHaveText('Two devices');
  } finally {
    await other.close();
  }
});

test('the approval screen says who asks and where access goes', async ({
  page,
  request,
  baseURL,
}) => {
  await enterAccount(page, 'Careful player');
  const redirect_uri = 'https://agent.example.invalid/callback',
    name = '<b>ChatGPT</b>';
  const client = await request
    .post('/register', {
      data: {
        client_name: name,
        redirect_uris: [redirect_uri],
        token_endpoint_auth_method: 'none',
      },
    })
    .then((r) => r.json());
  const consent = await request
    .get(
      '/authorize?' +
        new URLSearchParams({
          client_id: client.client_id,
          redirect_uri,
          response_type: 'code',
          code_challenge: 'a'.repeat(43),
          code_challenge_method: 'S256',
          resource: baseURL + '/mcp',
          scope: 'botters:play',
        }),
    )
    .then((r) => r.text());
  await page.goto('/?pair=' + consent.match(/\?pair=([\w-]{32})/)[1]);
  await expect(page.locator('#pairReturn')).toHaveText('Access goes to: agent.example.invalid');
  await expect(page.locator('#pairDescription')).toHaveText(
    `Name it gives (not verified): ${name}`,
  );
  await expect(page.locator('#pairWarning')).toContainText(
    'Did someone send you this link? Decline.',
  );
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(page.locator('#approveAgent')).toBeInViewport();
    if (process.env.BOTTERS_SECURITY_EVIDENCE)
      await page.screenshot({
        path: `${process.env.BOTTERS_SECURITY_EVIDENCE}/connect-agent-${width}.png`,
      });
  }
  await page.locator('#declineAgent').click();
  const local = await request
    .post('/agent/pair', { data: { setup: 'codex' } })
    .then((r) => r.json());
  await page.goto(local.approvalUrl);
  await expect(page.locator('#pairReturn')).toHaveText(
    'Access goes to: the program that made this link',
  );
  await expect(page.locator('#pairDescription')).toHaveText('Name it gives (not verified): codex');
  await page.locator('#approveAgent').click();
  await expect(page.locator('#pairMessage')).toContainText('Agent connected.');
});
