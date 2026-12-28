# Botters

A real-time space strategy game played with an AI agent through MCP. Node.js 22+; npm; ES modules. Online accounts and matches coexist with login-free local house games.

## Layout

`server.js`, `client.js`, and `tools.js` provide the local server and MCP client/tools; `index.html` and `guide.html` are the browser UI. `sim.js` runs the simulation and `sim/` contains the Rust map generator and included WebAssembly package. `cloudflare/` and `online/` implement hosted play, identity, persistence and remote MCP. Tests live in `test/`, `e2e/`, and `integration/`; operational contracts are in `docs/`.

## Development and checks

- `npm install` installs dependencies; `npm run server` starts local development on port 8787.
- `npm test` runs Node tests; `npm run check` checks JavaScript, inline scripts and JSON; `npm run build` writes public assets.
- `npm run test:browser` covers browser paths; `npm run test:cloudflare` covers the isolated Worker runtime. Consult the README for prerequisites.

## Boundaries and conventions

Preserve the separation between human account sessions, human capabilities and explicitly approved, revocable agent grants. Do not expose credentials, account data, cookies or provider keys to clients, logs or fixtures. Keep local tests isolated from production identity and data; preview authentication has its own constraints in `docs/auth.md`. Publishing, provider configuration, live tests and deployment require the relevant explicit scope; historical release reports are evidence, not blanket authorization. The installer edits agent configuration, so inspect its effect and obtain appropriate permission before running it.

## Shared workspace rules

Read and follow the shared workspace policy for every project, including projects with real users.

@/home/hermes/repos/prompts-lib/AGENTS_WORKSPACE.md

## Shared building rules

Read the shared file below before changing this project. Its development rules apply only if the project has no real users yet; confirm that status before applying them. Existing project-specific security, data-preservation, and release requirements still apply.

@/home/hermes/repos/prompts-lib/AGENTS_BUILDING.md

Record project-specific corrections in this project's `## Lessons` section, not in the shared file.

## Lessons

- `npm test` fails with "Observed N frames/s", "Match is catching up" or timeouts: check `/proc/loadavg`. Above ~20, rerun on a `git archive origin/master` copy (node_modules symlinked, `node scripts/build-cloudflare.js`) before calling a regression. PR CI is the reference.
- Under load >25 (8 cores), `cloudflare-cadence`, `mcp-auth` reapprove and `online.spec.js` room/rematch also fail on `master`: rerun alone.
- `test/practice.test.js` fails through the tower browser on every version (empty `#hud`): run it with `TOWER_PLAYWRIGHT=0`.
- Fresh worktree: `npm run build` before `npm test`, else media tests fail.
- Merging a PR: wait for "Botters local checks" (~9 min, `gh pr checks <n> --watch`).
- `test/live-unchanged.test.js` fails after merging master: regenerate its baseline from `git archive origin/master` and compare hashes before suspecting a regression.
- Never reset D1: production keeps older record shapes; filter them at read time.
- Live match API: `/input` answers 409 during the "Starts in" countdown (by design); surrender is `POST /surrender`; inputs are `{order:{bat,x,y}}` or `{flank:<bat id>}`; 404 on `/browser-live.js` is normal. Always end a test match, or `/play` answers 409.
- Replaying an edited match: record `snap` + `step` inputs, use `sim.restore(snap.state)` + `applyInput`, never `sim.replay(seed)`. Drop later agent inputs for the counterfactual.
- Comparing starting placements: give every game its own hashed `arena.roll` (`rollOf` in `arene.mjs`). Rolls `n` and `n + 1000` give linked random streams, and a roll shared by all duels on a map shrinks the real sample to the number of maps.
- Measure agents with offline controls first (`scripts/agent-value/`), and size the sample to the model budget before starting.
- Tune house difficulty on live matches: the offline replay (`scripts/agent-value/league.mjs`) only ranks.

Deploy and live checks: `docs/agents/verifications.md`.
