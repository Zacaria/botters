# Botters — state (22 November 2026)

## Goal

A real-time space strategy game you play with your own AI agent: you set the doctrine, the agent writes the gambits every battalion follows, and you take over by hand when it matters. Since 21/11 every match is the particle war (one particle = one unit, planets that breed); browsers replay the match locally from the orders the server relays (DESIGN.md). Players sign in, play online 1v1 or against the house bot, and plug in ChatGPT, Claude Code, Codex or any MCP client.

## What works today

- **Lobby:** players can add an AI connector from the lobby, or switch from the online queue to a house match after 15 seconds.

- **Site and game:** https://play.botters.havesomecode.io, served by one Cloudflare Worker `botters-play`: static client, Better Auth on D1 `botters-play`, match Durable Objects over WebSocket, native email, remote MCP + OAuth at `/mcp`. Operations: `docs/cloudflare.md`.
- **Old address:** https://botters.havesomecode.io (Vercel project `botters`) redirects every path to the play origin.
- **Accounts:** email sign-up open to everyone (mail from `botters@mail.havesomecode.io`) and Google sign-in (callback `https://play.botters.havesomecode.io/api/auth/callback/google`). The database started empty on 19/11: no accounts or Elo were imported.
- **Checked at the real URL on 19/11:** two new accounts signed up by email and verified from an outside inbox, then played a full online 1v1 (match `9PBH3n3kPVHEzP76eQwZNcOBkWXj-aPn`, both drew a manual route, finished on time); Google sign-in returned to the signed-in lobby; MCP OAuth metadata answers on the new origin.
- **Agent doctrine (21/11):** agents read the battle per battalion and rewrite or toggle gambits with a reason; hand orders are human-only (an agent asks with `call_human`). The match panel lists each edit (time, author, change, reason). Checked at the real URL: Claude Code over the stdio client beat the house `blob` with 8 live edits (about $2.2 of model usage for a 3–5 minute match).
- **Usage counts:** `npm run usage` reads D1 through wrangler and prints weekly counts only. Daily visits, PLAY NOW starts, account matches and distinct players: `docs/metrics.md` (since 13/12).
- **Local:** `npx -y github:Zacaria/botters` (house game, no account) and `npx -y github:Zacaria/botters install` (stdio MCP for Claude Code, Codex, Cursor, Windsurf, Claude Desktop).

## Next player feature: play without an account (22/11)

- A signed-out visitor clicks **PLAY NOW** on the first screen and is in a real match against the house bot (Normal, 5 min, 17 planets) within a second: no account, no server, nothing stored.
- The match runs in the browser (`createPractice` in `browser-live.js`: `sim.js` steps at 20 Hz and feeds the same fog frames and meta as the online socket), so hand orders, gambit edits, the in-match guide (on by default) and surrender all work as online.
- The result screen offers **PLAY AGAIN** and **Sign in to play online**; online play, Elo and agents still need an account.

## What is left to make the product viable (in order)

1. **Reconnect the agents:** the MCP URL is unchanged (`https://play.botters.havesomecode.io/mcp`), but OAuth clients registered on the old server are gone, so ChatGPT and Claude must add the connector again.

## Old infrastructure still running

Nothing points to these any more; Zacaria decides when to stop them: the old hosted backend `fastidious-kookabura-364` and the old origins in the Google OAuth client's authorized URIs.

The test Worker `botters` (code from 09/11) is offline since 27/11: its `workers.dev` address is disabled at Zacaria's request, so https://botters.chtatar-zacaria.workers.dev answers Cloudflare error 1042. The Worker script and its D1 `botters` are kept; turning the `workers.dev` route back on restores it.
