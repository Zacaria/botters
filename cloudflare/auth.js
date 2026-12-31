import { createHmac } from 'node:crypto';
import { betterAuth } from 'better-auth';
import { createAuthMiddleware, isAPIError } from 'better-auth/api';
import { authOptions } from '../online/auth-options.js';
import { removeGameAccount } from './account-cleanup.js';
import { D1Store } from './d1-store.js';
import { hash, nonce } from './authority.js';
import { transaction } from '../online/store.js';

export async function deliver(env, message) {
  const from = env.AUTH_EMAIL_FROM;
  if (
    !env.EMAIL ||
    typeof env.EMAIL.send !== 'function' ||
    from !== 'botters@mail.havesomecode.io' ||
    /[\r\n]/.test(message.to + message.subject)
  )
    throw new Error('Email delivery is not configured.');
  let timer;
  try {
    const response = await Promise.race([
      env.EMAIL.send({ from, to: message.to, subject: message.subject, text: message.text }),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('Email timeout')), 8000);
      }),
    ]);
    if (!response || typeof response.messageId !== 'string' || !response.messageId.trim())
      throw new Error();
    // This proves binding acceptance only, not delivery or inbox receipt.
    return { messageId: response.messageId };
  } catch {
    throw new Error('Email delivery is unavailable.');
  } finally {
    clearTimeout(timer);
  }
}
// Anyone can ask for these emails: one address gets at most 3 of each kind per ten minutes and 6 per hour.
// Links last an hour, so a refused request means a usable link of that kind is already in the inbox.
// The counter follows the exact address: a look-alike address is another account and must not use up this one's allowance.
const mailbox = (to) => String(to).trim().toLowerCase();
export async function deliverLimited(env, message, store = new D1Store(env.DB), now = Date.now()) {
  const allowed = await transaction(store, async (tx) => {
    const r = await tx.get(
      `mail:${hash(`${env.BETTER_AUTH_SECRET}|${message.subject}|${mailbox(message.to)}`)}`,
      { sent: [] },
      3600,
    );
    r.sent = r.sent.filter((t) => now - t < 3600000);
    if (r.sent.length >= 6 || r.sent.filter((t) => now - t < 600000).length >= 3) return false;
    r.sent.push(now);
    return true;
  });
  return allowed ? deliver(env, message) : { skipped: true };
}
export function createAuth(env) {
  const options = authOptions(env, (m) => deliverLimited(env, m));
  // One instance serves one request, so these belong to that request.
  let proof,
    contested = false,
    chooser = null;
  const sign = (id, stored) =>
    `${id}.${createHmac('sha256', env.BETTER_AUTH_SECRET).update(`signup:${id}:${stored}`).digest('base64url')}`;
  const unusable = (context) => context.password.hash(nonce() + nonce());
  const auth = betterAuth({
    ...options,
    database: env.DB,
    user: { deleteUser: { enabled: true } },
    // A second sign-up for an unverified address with another password leaves no sign-up password valid:
    // whoever verifies the mailbox sets one through password reset.
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path === '/verify-email')
          proof = ctx.getCookie(ctx.context.createAuthCookie('signup').name);
        if (
          ctx.path !== '/sign-up/email' ||
          typeof ctx.body?.email !== 'string' ||
          typeof ctx.body?.password !== 'string'
        )
          return;
        const found = await ctx.context.internalAdapter.findUserByEmail(
          ctx.body.email.toLowerCase(),
          { includeAccounts: true },
        );
        const credential = found?.accounts?.find((a) => a.providerId === 'credential');
        if (!found || found.user.emailVerified || !credential?.password) return;
        if (
          !(await ctx.context.password.verify({
            hash: credential.password,
            password: ctx.body.password,
          }))
        ) {
          contested = true;
          await ctx.context.internalAdapter.updatePassword(
            found.user.id,
            await unusable(ctx.context),
          );
        }
      }),
      after: createAuthMiddleware(async (ctx) => {
        // The browser that typed the current password (sign-up, or a sign-in refused only because the email is unverified) keeps a
        // proof of it for the life of the link. Every accepted sign-up gets a fresh-looking one, so it does not reveal known addresses.
        const { returned } = ctx.context;
        if (
          (ctx.path === '/sign-up/email' && !isAPIError(returned)) ||
          (ctx.path === '/sign-in/email' &&
            isAPIError(returned) &&
            returned.body?.code === 'EMAIL_NOT_VERIFIED')
        ) {
          const found = await ctx.context.internalAdapter.findUserByEmail(
            ctx.body.email.toLowerCase(),
            { includeAccounts: true },
          );
          const stored =
            !contested && found?.accounts?.find((a) => a.providerId === 'credential')?.password;
          const cookie = ctx.context.createAuthCookie('signup', { maxAge: 3600 });
          ctx.setCookie(cookie.name, sign(nonce(), stored || nonce()), cookie.attributes);
        }
        if (chooser) {
          const token = nonce();
          await ctx.context.internalAdapter.createVerificationValue({
            value: chooser,
            identifier: `reset-password:${token}`,
            expiresAt: new Date(Date.now() + 3600000),
          });
          throw ctx.redirect(`/?token=${token}&verified=1`);
        }
      }),
    },
    // Opened without that proof, the link may confirm an account someone else created: its password stops working before
    // the address counts as verified, and whoever holds the mailbox chooses a new one.
    emailVerification: {
      ...options.emailVerification,
      beforeEmailVerification: async (user) => {
        const context = await auth.$context;
        const found = await context.internalAdapter.findUserByEmail(user.email, {
          includeAccounts: true,
        });
        const stored = found?.accounts?.find((a) => a.providerId === 'credential')?.password;
        if (stored && proof === sign(proof?.split('.')[0], stored)) return;
        await context.internalAdapter.updatePassword(user.id, await unusable(context));
        chooser = user.id;
      },
    },
    // Nothing reads a session's network address or browser details, so they are not kept.
    databaseHooks: {
      user: { delete: { after: (user) => removeGameAccount(env.DB, user.id) } },
      session: {
        create: {
          before: async (session) => ({ data: { ...session, ipAddress: '', userAgent: '' } }),
        },
      },
    },
    emailAndPassword: {
      ...options.emailAndPassword,
      onPasswordReset: async ({ user }) => {
        await env.DB.prepare(
          `UPDATE game_records SET value=json_set(value,'$.agentVersion',coalesce(json_extract(value,'$.agentVersion'),0)+1,'$.agentGranted',0) WHERE key LIKE 'session:%' AND json_extract(value,'$.accountId')=?`,
        )
          .bind(user.id)
          .run();
      },
    },
  });
  return auth;
}
export async function identity(auth, request) {
  const session = await auth.api.getSession({
    headers: request.headers,
    query: { disableCookieCache: true },
  });
  if (!session?.user.emailVerified || +new Date(session.session.expiresAt) <= Date.now())
    return null;
  return {
    id: session.user.id,
    name: session.user.name,
    emailVerified: true,
    authSessionId: session.session.id,
    authExpires: +new Date(session.session.expiresAt),
  };
}
