# CodeDNA QA benchmark

Run `pnpm bench` after installing the workspace dependencies. CodeDNA needs Chrome, Edge, or Playwright Chromium. To install the browser used in CI, run `node apps/cli/node_modules/playwright-core/cli.js install chromium`.

The benchmark runs both look-only and `--for-real` checks three times per app. It saves QA reports with `codedna test --out`. The `--json` flag belongs to `codedna analyze`. Each fixture is copied into `bench/.runs/`, given the shared layout and the workspace’s installed Next.js and React versions, and served on its own loopback port. Reports, screenshots, and logs stay in that run’s folder.

## Fixtures

| App | Expected finding |
| --- | --- |
| `empty-field` | Saving an empty note causes HTTP 500. |
| `invalid-email` | Signup accepts an invalid email address. |
| `signed-out-page` | A visitor can open the fictional members-only dashboard. |
| `button-crash` | Clicking **Show summary** throws in the browser. |
| `double-submit` | Pressing **Add entry** twice creates two records. |
| `clean-form` | A note submits once and missing input is refused. |
| `clean-button` | Clicking **Show summary** reveals the summary. |
| `clean-navigation` | The club link opens the About page. |

## Phase 0 results

Measured on Windows with Node.js 24.23.0 and Next.js 15.5.28. The 48 QA runs and fixture setup took **734.4 seconds** in total. Part of this run overlapped with workspace verification, so use the durations as a reference for this workstation.

| Mode | True positives | Missed bugs | False alarms | Flaky results | Warnings | QA command time |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Look only | 0 | 5 | 0 | 0 | 0 | 238.6 s |
| For real | 3 | 2 | 0 | 0 | 2 | 422.4 s |

Full mode confirmed the empty-field HTTP 500, invalid email signup, and browser crash in every repeat. It warned that **Add entry** sent two requests. The members-only page opened and its link passed, so the benchmark counted both bugs as missed. The empty-field fixture also warned about a second request to its stateless notes endpoint.

Each clean app exercised its specified control in all six runs. A cold smoke run reported that the clean form sent no request while Next.js was compiling its API route on the first submission. The recorded baseline uses warmed routes.

## Scoring

- A true positive is a fixed check that reports `failed` for the fixture’s exact page, traced flow, and case in every repeat. An expected finding without a consistent failure counts as missed. Warnings are reported separately.
- A false alarm is a unique failed check on a clean app. Additional failures on bug fixtures are available for review because another suite may report the same planted bug.
- A flaky result changes status, appears or disappears between repeats, or carries the `flaky` status. Each case counts once per fixture and mode.
- The benchmark checks that every clean app exercises its specified case. Startup and runner errors fail the benchmark. It warms pages and API routes with GET requests before timing the QA command. Per-run durations include browser startup. Total duration also includes fixture setup and compilation.

Look-only scores include all five expected bugs. Look-only checks can open pages and follow links, so cases that depend on pressing a button or submitting a form will ordinarily be missed in this mode.

Run `pnpm bench --check` to compare each fixture and mode with the recorded results in `baseline.json`. The CI job checks for lost detections and increases in misses, false alarms, and flaky results. Compare durations on the same machine when checking for performance regressions.
