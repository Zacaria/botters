# Deploy and live checks

## Deploy (Worker `botters-play`, D1 `botters-play`)

1. Create a short-lived (2h) Cloudflare token: Workers Scripts Write, D1 Write, Account Settings Read, zone Workers Routes Write, Zone Read.
2. Put it in a 0600 scratch env file.
3. From the merged `origin/master`: `npx wrangler d1 migrations list botters-play --remote`, then `npx wrangler deploy`.
4. Shred the file, delete the token.

## Live checks

- Use isolated headless Playwright with QA accounts. Since 22/11 sockets carry binary fog frames (`wire.js`) plus JSON `meta`: count both.
- Signed-out play: PLAY NOW → order → surrender at 1280/390.
- Remote MCP: test with one session per call, as ChatGPT does; revoke grant and agent afterwards.
- Agent on live: pair via `POST /agent/pair`, approve `#approveAgent`, revoke after (`#revokeAgent` is disabled once revoked).
- Real agent: `claude -p … --mcp-config <client.js with BOTTERS_AGENT_TOKEN> --strict-mcp-config --allowedTools mcp__botters__*`.
- MCP App (`ui://botters/match`): ext-apps `basic-host` (`vite build` with `INPUT=index.html`, then `sandbox.html`; under a `.hermes` path add `dotfiles: "allow"` to `sendFile` in `serve.ts`, else the sandbox 404s).

## Agent benchmarks

- `scripts/agent-value/`: roundrobin, control, lookahead, then `agent-bench.mjs` (`BOTTERS_SEED`, `BOTTERS_HOUSE_GAMBITS`). Gzip stream transcripts before committing.
- Per 5-min match: Sonnet ~$2.3, Haiku ~$0.5.

## CI timing failures

- Low frame rate, long gaps between frames or lockstep timeouts in CI: check where the emulator's D1 files are. The workflow sets `TMPDIR=/dev/shm` because SQLite writes on the runner disk froze workerd for up to 0.9 s.
- The cadence test names socket close codes in its failure message; 4401 means the one-second access lease expired.
