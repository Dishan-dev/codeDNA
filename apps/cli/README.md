# codedna

See what your app does, and whether it works, from its real code.

CodeDNA reads a TypeScript/JavaScript app (Next.js App Router works best), traces every flow from the button a person presses, through the server, to the database and back, and opens it in your browser as a trip through the files, with the sign-in checks it found and the line of code behind each step. `codedna test` then checks those flows in a real browser.

## Requirements

- Node.js 20.19+, 22.13+ or 24+.
- For `codedna test` and the Test buttons: Google Chrome or Microsoft Edge, or Playwright's Chromium (`npx playwright install chromium`).
- macOS, Linux or Windows.

## Install

```sh
npx codedna-cli        # run without installing, in your project folder
npm install -g codedna-cli # or install the command
```

## Use

```sh
codedna [folder]                 # read the app and open it at http://localhost:3737
codedna test [folder]            # your own tests, then every page, flow and user journey
codedna test --url https://my-app.example --for-real   # also fill in forms (asks first)
codedna analyze [folder] --json  # the analysis as JSON
codedna ci                       # add a GitHub Actions workflow that tests every deploy
codedna help --advanced          # every option
```

If your app is running on localhost (ports 3000, 3001, 3002, 5173, 4321 or 8080), `codedna` tests every flow straight away, **looking only**: pages are opened and links followed, and nothing is sent. Results are saved to `.codedna/qa-report.json` in your project (git-ignored) and show inside each flow on the page.

## Export Playwright tests

Export your app’s discovered flows as standalone `.spec.ts` files. The export reads your source and writes tests without starting the app or running the browser.

```sh
codedna export-tests . --url http://localhost:3000
```

Use `--deep` to include mobile, recovery, and extra input cases. CodeDNA also includes those cases when the latest matching QA report used `--deep`. A passed reachability check in that report can supply a concrete path for a parameterized page. Form tests generate sample values when Playwright runs them, and cases that need an account or an app-specific assertion are marked `fixme`. Rerunning the export keeps existing specs, including your edits.

Install `@playwright/test` and its Chromium browser in your project if needed. Start a test copy of your app, then run the generated suite from the project folder. The form tests can send data to that app.

```sh
npm install --save-dev @playwright/test
npx playwright install chromium
npx playwright test --config tests/codedna
```

Playwright’s `baseURL` setting takes precedence when running the specs with your own configuration. Otherwise the tests use the address supplied on export, the latest matching local QA report’s address, or `http://localhost:3000`.

## Export CodeTours

Run `codedna export-tours` to write one `.tour` file per traced flow in `.tours/`. Open the project with the VS Code CodeTour extension to follow the plain-language steps at their source lines. Rerunning the export keeps existing files and your edits.

## Test flows affected by a pull request

Check out the PR and fetch the base branch with its history. Start a test copy of the app, then run the following command from the app folder.

```sh
codedna test --changed-from origin/main --url http://localhost:3000 --yes
```

CodeDNA compares the checkout with the Git merge base, follows imports from changed files to their callers, and checks the affected flows. Shared configuration changes can affect every flow. The Markdown summary goes to `.codedna/pr-summary.md` and the GitHub Actions job summary when available. Use `--markdown <file>` to choose another output path. The default run only looks. Use `--for-real` for full checks on a test copy.

`codedna analyze` also lists pages, API routes, and server actions that have no incoming link or call in traced flows. Treat them as review candidates. External callers and paths built at runtime can still reach them. During local browser QA, if a traced page sign-in check exists and the expected control is visible in a signed-out visit, CodeDNA flags the mismatch for review.

## Deeper browser checks

```sh
codedna test --url http://localhost:3000 --only walk,flows --deep
codedna test --url http://localhost:3000 --only walk,flows --deep --for-real
```

`--deep` checks whether controls can be reached in an emulated iPhone 13 viewport, opens known destinations in a fresh browser session, and reports serious and critical Axe findings for desktop and phone views under **Accessibility**. `--for-real` also tries normal submissions on the phone, simulates server errors, timeouts and offline connections for traced requests, tests refresh and Back around form submissions, and exercises whitespace and numeric boundaries. Use a local test copy for the second command because its full flow checks can send test data.

## Follow a journey with AI

With `ANTHROPIC_API_KEY` or `GEMINI_API_KEY` set, run this against your local test copy.

```sh
codedna test --url http://localhost:3000 --only explore --for-real --ai
```

The explorer reuses one browser session and carries recent step results between pages. It sends the app’s paths, eligible control labels, and recent outcomes to your AI provider (Gemini or Anthropic). CodeDNA generates the form values locally. The report shows possible problems as **AI suspicion**, along with the number of decisions and any token counts returned by the provider.

Each run defaults to 10 distinct page paths and 24 decisions in total. You can raise or lower either limit in `codedna.config.json`.

```json
{
  "explore": { "maxPages": 15, "maxSteps": 40 }
}
```

`maxPages` accepts 1–30 and `maxSteps` accepts 1–100. Both limits apply to the whole explorer run.

## Repeat a browser test

Failed fixed browser checks are retried once in a fresh session. A matching failure confirms the result. A passing retry shows as **Flaky**, and a different failure or an interrupted retry is flagged for review. AI explorer findings show as **AI suspicion**. Each failed step has a short reason and a fix hint, with the original error available in Details.

The QA report records a run seed and a fixed browser date. Put these values in `codedna.config.json` in the app folder to replay the same generated values and date. Each case uses the same values whether you run it alone or with the rest of the suite. When a configured reset runs before retrying, CodeDNA repeats the first attempt’s input values.

```json
{
  "runSeed": 42,
  "clock": "2030-01-15T10:00:00Z",
  "reset": "npm run qa:reset",
  "seed": "npm run qa:seed"
}
```

All fields are optional. In a local terminal run with `--for-real`, CodeDNA lists the configured shell commands in its plan before asking to proceed. It runs reset and then seed before the suite, before each interactive flow, and before a retry that sends data. The commands receive `CODEDNA_QA_RUN_SEED` and `CODEDNA_QA_CLOCK`. Define the commands for your test copy. Look-only checks still block writes and leave these hooks inactive.

For local browser failures, CodeDNA saves the first failing attempt as a `.zip` trace next to the screenshots in `.codedna/qa/`. Choose **CodeDNA: Watch replay** in VS Code, or download the browser trace from the local report and open it with `npx playwright show-trace path/to/archive.zip`. For journeys that use a test account, the recording ends before sign-in. Custom request headers and deployed targets leave recording off. The generated CI workflow uploads reports and screenshots.

## Safety

- **Your code stays on your computer.** Nothing is uploaded. The page is served on localhost only.
- **Reading never runs your code.** CodeDNA skips `.env*` files, anything in `.gitignore`, build output and symlinks.
- **Nothing runs or acts in your app until you say yes.** Only `codedna test` (or the Test buttons on the local page) runs your test script or uses your app. It shows its plan first, and anything that sends data asks before it starts.
- **`--for-real` sends test data to the app.** Use a test copy. Deleting, paying, transferring and signing out are always skipped.
- **Deployed sites can always be looked at.** Filling in their forms needs the owner's agreement: the site must publish `/.well-known/codedna.txt` containing `codedna: allow-testing`. Plain-http internet addresses are refused.
- **Test accounts** come from `CODEDNA_QA_EMAIL` / `CODEDNA_QA_PASSWORD` or the Testing page. They are kept in the git-ignored `.codedna` folder and never written to reports.
- **AI is off by default.** With `GEMINI_API_KEY` or `ANTHROPIC_API_KEY` set, the optional helper and `--ai` explorer show what they will send and ask first. `--ai` sends page text and control names, never your code. `CODEDNA_AI=off` turns AI off. See [AI: what is sent](#ai-what-is-sent-and-how-to-turn-it-off).

## AI: what is sent and how to turn it off

Everything in CodeDNA works without AI. AI only rewords what the engine already found, and only when you give `codedna` a key on your own computer. Keys are read from the environment only. They are never saved, logged or sent anywhere except to the provider.

**Which provider**

| Set this | Provider | Model (change it with) |
| --- | --- | --- |
| `GEMINI_API_KEY` (or `GOOGLE_API_KEY`) | Google Gemini, used first when set | `gemini-3.6-flash` (`CODEDNA_GEMINI_MODEL`) |
| `ANTHROPIC_API_KEY` | Anthropic | `claude-opus-5-5` (`CODEDNA_AI_MODEL`) |
| `CODEDNA_AI_PROVIDER=ollama` | A model on this computer; nothing leaves it | `llama3.2` (`CODEDNA_OLLAMA_MODEL`) |

`CODEDNA_AI_PROVIDER=gemini|anthropic|ollama` picks one when more than one is set.

**What is sent**

- **AI wording** sends short facts the engine traced, such as file paths, step names, and field names. For a confirmed QA failure, it can reword the recorded step and HTTP result. The QA packet leaves out source excerpts, raw errors, URLs with query values, and submitted values. CodeDNA keeps the original test verdict.
- **AI helper** sends the traced facts and any learner message shown in the consent dialog. The provider gets file names, line numbers, and what CodeDNA traced there. The helper checks references in the answer, reuses accepted answers, and shows the traced explanation if the provider is unavailable or the check fails.
- **`--ai` explorer**: page paths, control labels and recent step results. Never your code.

**Free-tier keys**: requests are batched and kept under `CODEDNA_AI_RPM` a minute (10 for Gemini, 50 for Anthropic). After a "too many requests" answer CodeDNA waits and tries again a few times, then shows its own wording for a minute. `CODEDNA_AI_BATCH` (default 8) sets how many packets go in one request, and `CODEDNA_AI_TIMEOUT_MS` how long one may take. Google may use what is sent with a free-tier Gemini key to improve its products (see the [Gemini API terms](https://ai.google.dev/gemini-api/terms)).

**Cache**: answers are kept in `.codedna/ai-cache.json` in your project (git-ignored), by commit, prompt version and facts, so the same question is never paid for twice on one commit. `CODEDNA_AI_LIMIT` (default 200) caps model calls per project. Delete the file to start over.

**Turning it off**: set `CODEDNA_AI=off`, remove the key, or switch off AI wording and the AI helper on the More page.

## Limitations

- Best with Next.js (App Router). Other React and Node apps are read on a best-effort basis, so some flows may be missed.
- Only TypeScript and JavaScript are read. Very large apps hit size and time limits, and the page says what was skipped.
- What CodeDNA finds by reading code is a place to look, not a proven bug. Logic decided while the app runs (settings, dynamic calls) and database rules are marked as unknown.
- Browser tests check what a person can see and what the network answers. They don't replace your own tests.

## Links

- Source, issues and the hosted site: https://github.com/Dishan-dev/codeDNA
