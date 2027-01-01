# Contributing to Botters

Requires Node.js 22+. Run `npm install`, then `npm run server` and open http://localhost:8787.

Please follow the [code of conduct](CODE_OF_CONDUCT.md), and report vulnerabilities privately as described in the [security policy](SECURITY.md).

## Commit messages and PR titles

Use [Conventional Commits](https://www.conventionalcommits.org/): `type(scope)!: description` (scope and `!` are optional).
Types: `feat`, `fix`, `build`, `chore`, `ci`, `docs`, `style`, `refactor`, `perf`, `test`, `revert`.
Examples: `feat: add a rematch button`, `fix(online): keep the room open after a reload`.

## Checks

Every pull request checks its title, every commit message, the code and its formatting (Biome for JavaScript, CSS and HTML, Ruff for Python), the workflows (actionlint) and the tests. Everything except the title runs again on each push to `master`. A Biome warning fails the check. HTML and Markdown are not reformatted.

Format the code:

```sh
npx --yes @biomejs/biome@2.6.12 format --write .
uvx ruff@0.17.8 format .         # needs uv: https://docs.astral.sh/uv/
```

Run the same checks locally:

```sh
npx --yes @biomejs/biome@2.6.12 ci --error-on-warnings .
uvx ruff@0.17.8 check .
uvx ruff@0.17.8 format --check .
uvx --from actionlint-py==1.7.12.25 actionlint
npm run check
npm test
npm run test:browser
```

The browser tests use Brave at `/usr/bin/brave-browser`; set `BOTTERS_BROWSER` to use another Chromium.

Optional: install [lefthook](https://lefthook.dev/) and run `lefthook install` once to format and lint the staged files on commit, and run the full lint, format and workflow checks on push.

## Releases

1. Update the version in `package.json`, `package-lock.json` and `server.json`.
2. Add the new version to `CHANGELOG.md`, then move the `# Changelog` title back to the first line:

   ```sh
   echo '{"version":"<version>"}' > /tmp/version.json
   npx --yes --package conventional-changelog@8.1.3 --package conventional-changelog-conventionalcommits@10.4.3 \
     conventional-changelog -p conventionalcommits -c /tmp/version.json
   ```

3. Merge, then run `gh release create v<version> --generate-notes`.

A release does not deploy the game.
