# Release checklist: v1.0.0

For whoever cuts the release. Each step says how to check it. Steps marked **owner** need the repo owner's decision or credentials. Don't publish, tag or push until every box above "Publish" is ticked.

## 1. Decisions (owner)

- [x] **Licence.** MIT, added 2026-12-07. Add a `LICENSE` file at the repo root and set `"license"` in `apps/cli/package.json`. The pack script then copies `LICENSE` into the npm package and fills in the licence field. Until then the package says nothing about who may use it, and npm shows it as unlicensed.
- [ ] **npm name and account.** `codedna` was not registered on npm on 2026-12-06 (`npm view codedna` → 404). npm can still refuse a name that is too close to an existing one, and only the first publish claims it. Choose the npm account (or organization) that will own it and turn on two-factor authentication.
- [ ] **Merge.** `chore/v1-release` is built on `fix/release-stability`, `feat/analysis-accuracy`, `feat/qa-reliability` and `feat/ux-polish`, so merging it into `main` brings all four. Review them, merge, and run the checks below on `main`.

## 2. Code checks (from a clean clone of `main`)

```sh
pnpm install --frozen-lockfile
pnpm lint && pnpm typecheck && pnpm turbo run test --force && pnpm build
pnpm --filter @codedna/web exec playwright install chromium   # first time only
CI=true pnpm --filter @codedna/web e2e
```

- [ ] All five pass.
- [ ] `git status` is clean afterwards. `next build` and the E2E run can rewrite `apps/web/next-env.d.ts` and `apps/web/tsconfig.json`; restore them.

## 3. Package

```sh
pnpm --filter codedna pack:release      # clean build, then apps/cli/.release/codedna-cli-<version>.tgz
```

- [ ] It ends with `Packed …: <size>, <n> files. Checked: …`. The script fails if the tarball holds env files, source maps, caches, tests, fixtures, source `.ts` files, a value from `apps/web/.env.local`, or a path from this machine.
- [ ] Read `apps/cli/.release/contents.txt`. Expect `dist/`, `web/.next/`, `web/public/`, `node_modules/@codedna/{shared,core,node,github}/dist/`, `README.md` (and `LICENSE`).
- [ ] The version in `apps/cli/package.json` is the one being released, and `CHANGELOG.md` has its section dated.

## 4. Clean install (outside the repo, no `node_modules` above it)

```sh
mkdir /tmp/codedna-check && cd /tmp/codedna-check && npm init -y
npm install <repo>/apps/cli/.release/codedna-cli-1.0.0.tgz
npx codedna --version                         # 1.0.0
npx codedna analyze <sample-next-app>
npx codedna <sample-next-app> --no-open --no-test --port 4795
#   open http://localhost:4795/r/local-<name>: Home, a flow, Testing, Learn all load
npx codedna test <sample-next-app> --only tests,walk,flows --url <a local app that is not your dev server>
npx codedna ci <copy-of-sample>
```

- [ ] Each step works on Windows, and on macOS or Linux.
- [ ] `npm_config_cache=<empty dir> npx --yes --package=<tgz> codedna analyze <sample>` works from an empty folder.
- [ ] `pnpm add <tgz>` then `pnpm exec codedna analyze <sample>` works.
- [ ] The local page shows no developer-mode banner.

## 5. Hosted site

- [ ] `pnpm build && pnpm --filter @codedna/web start` serves the starters, a flow, Testing and Learn with no server errors.
- [ ] With `CODEDNA_GITHUB_IMPORT=on`, importing a small public repo (e.g. a starter) works; without it, the import box says imports are off.
- [x] Developer mode is off by default (2026-12-07): the hosted site is live unless a build sets `CODEDNA_DEVELOPER_MODE=on`. Check Vercel has no `CODEDNA_DEVELOPER_MODE=on` left in its settings.
- [ ] Vercel's environment has `GITHUB_TOKEN` (for higher GitHub rate limits) and, if Connect GitHub is offered, the GitHub App variables. None of these are in the repo.

## 6. Publish (owner, only after all of the above)

```sh
cd apps/cli/.release && npm publish codedna-cli-1.0.0.tgz --access public
git tag v1.0.0 && git push origin v1.0.0
```

- [ ] Publish the exact tarball that was checked in steps 3–4. Don't run `npm publish` from `apps/cli`: that package is private and has workspace dependencies.
- [ ] Create the GitHub release from the `CHANGELOG.md` section.

## 7. After publishing

- [ ] In an empty folder on a machine that never had the tarball: `npx codedna-cli@1.0.0 --version` and `npx codedna-cli@1.0.0 analyze <sample>`. Only after this works can the docs and announcement say `npx codedna-cli` works.
- [ ] Check the npm page shows the README, licence, repository and Node requirement.
- [ ] Optionally switch the `codedna ci` workflow to install from npm instead of building from the repo.
