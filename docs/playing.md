# Playing Botters

How a match runs, the rules, and how your agent plugs in. Install: see the [README](../README.md#install) and [install.md](install.md).

## Accounts and your agent

The game's canonical address is https://play.botters.havesomecode.io. This checkout replaces the online runtime with Cloudflare Workers, D1 and Durable Objects; hosted activation is a separate reviewed release. Sign in with a verified email/password account, or Google when configured. Select **Play online** for matchmaking, or **Create room** and share its code/link. Offline house games remain login-free.

Each player keeps their own agent subscription/model keys. Botters never runs inference. The agent opens a ten-minute approval link; connect it explicitly in your signed-in browser, then start matches yourself. It receives no human/account token. Disconnect it in the lobby to revoke its seven-day grant. Signing in on another device resumes your account, room and recent history. Elo remains casual, not proof of identity. Configuration, local verification and release boundaries are in [cloudflare.md](cloudflare.md). No previous account or game database is imported.

No agent yet? `npx -y github:Zacaria/botters` opens the game locally to play alone, without an account.

## Flow

1. Your agent calls `join_match`: it opens (or links) your **lobby** and waits.
2. The lobby shows a live house-vs-house battle behind one choice (Easy / Normal / Hard / vs Human) and **PLAY**. Under **Strategy & settings** you write the **doctrine** (your strategy in your words, 500 characters) and pick the opponent (house easy / normal / hard, or another player), the length (3 / 5 / 8 min), the map (9 / 17 / 25 planets), the planning countdown, and who writes the opening gambits.
3. **Play**: your agent receives the doctrine and writes the opening gambits during the countdown.
4. In the match, the panel sits on your camp's side of the map (left for the first player, right for the second). It shows the selected battalion with its four actions as large buttons, then folded Gambits, Doctrine and Help sections, and a chat-style journal: timestamped actions, agent requests, doctrine edits (when, who, which rule, why), messages and planet captures, coloured by camp. The Gambits section shows how many battalions follow each rule. You can edit the gambits, switch rules (click, 1–0), change the doctrine, message or ping your agent, and grab battalions. Messages and map pings reach your agent as `HUMAN …` events through the online match transport. **Surrender** asks for confirmation and ends the match as a loss, even during planning; **menu** leaves the match running so you can resume it. Surrender works locally and online, including rooms; only the human can surrender (`POST /surrender` with their human token). The result, history and Elo use the normal match-end flow, then you can play again or request a room rematch.
5. End screen: see the result, then **Play again**. After online matchmaking, **Rematch** keeps the same opponent: the first player opens a room and waits; the second accepts from their result screen. Both must accept before the next PvP starts. Match length, map size and planning countdown are preserved, while each player supplies their own current opening/agent preference. It never falls back to a house opponent. You can leave the waiting room instead. The lobby lists your last 10 matches.

## Rules

- Duels only, lasting 3, 5 or 8 minutes on 9, 17 or 25 planets. Each side begins with three battalions of 400 units.
- One particle is one unit: runners are fast and fragile, grunts balanced, tanks slow and tough. An uncontested crowd takes a planet; owned, unthreatened planets breed units into a nearby battalion.
- At time, most planets wins, then most units. A side with no units or planets loses.
- Up to 10 gambits per side run every half-second: the first enabled matching condition wins. Conditions include nearby enemies, attacked planets, fighting allies, battalion size and free or enemy planets. Actions are go, flank, retreat, split and hold; see `GET /rules` for the full list.
- Order a battalion by hand, flank, detach half or a role, or release it back to its gambits. Hand orders are yours only: your agent changes the gambits (five inputs per second) and asks for a hand with `call_human`. The house uses fixed gambits.
- Agent observations and browsers both get only what their side sees: the browser receives its own units and visible enemies, never the full match (`wire.js`, DESIGN.md "Fog transport").
- No model runs in the real-time loop: a match costs only your agent's tool calls.

## Browser assistants: remote MCP

Live connector address: `https://play.botters.havesomecode.io/mcp`.

The remote gateway lives in `cloudflare/oauth.js` and `cloudflare/agent-gateway.js`. It uses authorization codes, S256 PKCE and signed-in Botters agent approval; the assistant receives agent access, never account cookies or human-control tokens. A registered connector does not start a match. Local stdio installation remains unchanged. Operator setup, private token-state storage and the consent flow are documented in [mcp-oauth.md](mcp-oauth.md).

## Manual setup fallback

If your client was not detected by `install`, register the stdio server yourself:

```bash
claude mcp add --scope user botters -e BOTTERS_SERVER=https://play.botters.havesomecode.io -- npx -y github:Zacaria/botters
codex mcp add botters --env BOTTERS_SERVER=https://play.botters.havesomecode.io -- npx -y github:Zacaria/botters
```

For Codex, add `startup_timeout_sec = 60`, `tool_timeout_sec = 60` and `default_tools_approval_mode = "approve"` under `[mcp_servers.botters]` in `~/.codex/config.toml`. Other clients: see the manual fallback at `/guide`.

## Agent settings (env, or `.env` next to `client.js`)

| Var | Default |
|---|---|
| `BOTTERS_SERVER` | unset: reuse `http://localhost:8787` if running, else host the game in-process |
| `BOTTERS_NAME` | `you` |
| `BOTTERS_SETUP` | `agent` (shown to your opponent, e.g. `codex`) |
| `BOTTERS_OPEN` | default browser; `0` never opens it, an app name picks one (macOS) |

Each player can edit their doctrine in the lobby.
