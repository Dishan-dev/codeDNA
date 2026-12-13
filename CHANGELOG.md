# Changelog

All notable changes to CodeDNA. Versions follow [Semantic Versioning](https://semver.org/); the npm package `codedna` and the hosted site are released together.

## Unreleased

- Add a report of pages, API routes, and server actions that have no traced caller in `codedna analyze`.
- Flag a traced page sign-in check when its control is visible in a fresh signed-out browser on localhost.
- Add `codedna test --changed-from <ref>` to test affected flows and write a CI summary.
- Write a CodeTour for each traced flow with `codedna export-tours`.
- Require repeated browser evidence to confirm a failure. Keep AI observations advisory and base optional failure wording on the recorded result.
- Scan desktop and iPhone 13 views separately for accessibility and keep simulated recovery runs from sending writes.
- Confirm a double submission when two responses from the traced endpoint report different newly created records.

- Export discovered UI flows as standalone Playwright specs with `codedna export-tests`.
- Wait for slow journey requests so a click that reached the server is recorded correctly.
- Keep the AI explorer’s browser session and recent actions across pages. Add configurable run limits and provider token counts.
- Add `codedna test --deep` for iPhone 13, request failure recovery, interrupted flows, form validation, and Axe accessibility checks.
- Retry failed browser checks in fresh sessions and show passing retries as Flaky.
- Label AI explorer findings as suspicions, with short reasons, fix hints, and expandable browser details.
- Save Playwright replays for local failures and support repeatable test data, browser dates, and local seed and reset commands.

## 1.0.0 — unreleased

The first public release: the `codedna` command on npm and the hosted site.

### Added

- **`codedna-cli` on npm.** `npx codedna-cli` (or `npm install -g codedna-cli`, which installs the `codedna` command) reads the app in the current folder and opens it at `http://localhost:3737`. Needs Node.js 20.19+, 22.13+ or 24+. Browser tests use Chrome, Edge or Playwright's Chromium.
- **VS Code extension (0.2.0, not yet on the Marketplace).** A CodeDNA sidebar lists every main flow with its health from the last test; expand one to follow its steps and click a step to open its line of code. Flows are tests in VS Code's Testing panel, run live through the local page, and a failure shows at the line where it broke, in the editor and the Problems panel. “Open CodeDNA” shows the full app in a tab. It runs the published `codedna-cli`.
- **No false failures from test material.** Sample apps under `fixtures/`, `examples/` and similar folders are no longer read as part of the app, journeys skip pages that need a value (like `/r/[repo]`) instead of failing, and wordless buttons and made-up event names count as details, not flows.
- **Flows from real code.** Each flow is traced from the button a person presses, through the server, to the database and back. It is shown as a trip through the files, with the sign-in checks found and the line behind each step. Anything CodeDNA can't follow is marked as an unknown part.
- **Flow explorer.** Each flow is a map in Screen, Server and Database lanes that you can pan, zoom, fit and walk with the keyboard. It shows the data on each arrow, gates and their exits, unknown parts, and branches you can follow. An inspector shows each step's explanation, file, line and code. A list view gives the same trip in order.
- **The app as a transit map.** Home draws every flow as a coloured line through the files it runs in, with shared files as interchanges and checks where they run. Who can do what shows how far a visitor, a signed-in user or a role gets along each line; Quality pins findings to files; Testing paints each file with the last test's result. Watch it plays the flow's map step by step.
- **Full screen maps.** Home's map and every flow map open full screen, with a sidebar to switch between flows.
- **Test run replay.** Every tested flow case can be replayed on the flow's map: the stops it reached light up in order, the fields it sent travel along the arrows, and it stops where the run broke.
- **Who can do what.** A table of flows by visitor, signed-in user and role. It warns where data changes with no check in front.
- **Lessons.** Short lessons built from the app's own flows, plus a glossary of developer words in plain English.
- **Testing.**
  - `codedna test` runs your own test script, then opens every page.
  - It runs each flow and each user journey in a real browser and shows where each one broke.
  - It only looks unless you pass `--for-real`, and it asks before sending data.
  - Deployed sites need the owner's `/.well-known/codedna.txt` before any form is filled in.
- **Automated QA.** `codedna ci` adds a GitHub Actions workflow that tests every deploy and every night. On the hosted site, the Testing page can start that workflow and load its results.
- **Copy as Playwright test** for every tested case, and a bug lesson for every bug found.
- **Hosted site.** Learn the starter apps, or import a public GitHub repo (when `CODEDNA_GITHUB_IMPORT=on`). The hosted site never runs the imported code.

### Changed since the preview

- The hosted site is live: developer mode is off unless `CODEDNA_DEVELOPER_MODE=on` is set.

- A new look: the night transit map, with a signal-yellow accent, the Overpass typeface and the sidebar drawn as a line, liquid-glass panels and a loader drawn from the logo. The separate App map page is now part of Home.

- Unexecuted checks are never counted as passing. A run that checked nothing says so.
- Unreachable apps and browser failures are explained, and Stop ends a run and its browser promptly on Windows, macOS and Linux.
- Findings from reading the code now link to the flows they affect. Unknown parts look different from errors.
- GitHub import shows clearer progress, empty states and errors.

### Known limitations

- Best with Next.js (App Router). Other React and Node apps are read on a best-effort basis.
- Single-feature runs report pages behind a sign-in instead of testing them. User journeys sign in with a test account, if one is set. Pages with `[id]` in the address are skipped.
- The workflow `codedna ci` adds builds CodeDNA from the public GitHub repo on each run. It doesn't use the npm package yet.
