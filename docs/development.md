# Development

Current production state and next features: [STATE.md](STATE.md).

## Play on a Mac (dev checkout)

Double-click `play.command`. It starts the server and Codex, and your lobby opens in the browser. Write your doctrine, pick an opponent, press **Play**.

## Run by hand

Requires Node 22+.

```bash
npm install
npm run server          # http://localhost:8787: start screen, or play alone
```

Then plug your agent. The full guide is at `http://localhost:8787/guide`.

## Test

The deterministic JavaScript simulation runs on the server and in the browser.

```bash
npm test
npm run check
npm run build:worker
node scripts/verify-install.js # real Claude/Codex, isolated HOME, packed npx + MCP tools/list only
npm run test:browser       # local workerd/D1/DO, Brave; declared accelerated test clock
npm run test:cloudflare    # accounts, native local email, OAuth/MCP, sockets, failure, results and cadence
```

## README visuals

The README images come from a real local house match (the local server keeps everything in memory) played by a scripted demo agent named "Nova"; no account is used.

```bash
PORT=8793 npm run server &
BOTTERS_ORIGIN=http://localhost:8793 node scripts/readme/capture.js           # 2x PNGs in .tmp/readme/raw/
BOTTERS_ORIGIN=http://localhost:8793 VIDEO=1 node scripts/readme/capture.js   # recording + "mark play <s>"
node scripts/readme/compose.js                                               # docs/img/hero.png, feature-*.png
scripts/readme/gif.sh .tmp/readme/video/<recording>.webm <play mark>         # docs/img/demo.gif
```

Needs a Chromium at `/usr/bin/chromium` (or `CHROMIUM=…`) and ffmpeg.
