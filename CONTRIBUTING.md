# Contributing to Botters

Requires Node.js 22+. Run `npm install`, then `npm run server` and open http://localhost:8787.

## Commit messages and PR titles

Use [Conventional Commits](https://www.conventionalcommits.org/): `type(scope)!: description` (scope and `!` are optional).
Types: `feat`, `fix`, `build`, `chore`, `ci`, `docs`, `style`, `refactor`, `perf`, `test`, `revert`.
Examples: `feat: add a rematch button`, `fix(online): keep the room open after a reload`.

## Checks

Every pull request checks its title, every commit message, the code (Biome for JavaScript, CSS and HTML, Ruff for Python) and the tests. Run the same checks locally:

```sh
npx --yes @biomejs/biome@2.6.12 lint .
uvx ruff@0.17.8 check .          # needs uv: https://docs.astral.sh/uv/
npm run check
npm test
npm run test:browser
```

The browser tests use Brave at `/usr/bin/brave-browser`; set `BOTTERS_BROWSER` to use another Chromium.

Optional: install [lefthook](https://lefthook.dev/) and run `lefthook install` once to lint on commit and push.
