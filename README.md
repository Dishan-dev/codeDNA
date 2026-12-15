# CodeDNA

CodeDNA helps beginners and vibe coders understand real apps — including the one their AI built for them — by answering two questions about any repo in minutes: **what does this app do, and is anything broken?** Lessons are built only from real code, and anything CodeDNA can't follow is shown as an unknown part, never invented.

## Getting started

Product guides are available at **`/docs`** in the web app, covering imports, maps, lessons, testing, and troubleshooting. **`/privacy`** describes the data used by local analysis, hosted imports, and optional integrations. Before finalizing the policy for a deployment, supply the operator details and review [privacy operations](docs/privacy-operations.md).

Install Node.js 20.19+, 22.13+, or 24+ and pnpm 9.15.9 (Corepack can provision the version in `packageManager`). Then run:

```sh
pnpm install
pnpm dev
```

Open http://localhost:3000 and pick the Snackshop starter repo.

`pnpm dev` is for changing CodeDNA's own code: it compiles each page the first time you open it (a few seconds each, with Turbopack; `pnpm --filter @codedna/web dev:webpack` uses the older, slower compiler). To use the app at full speed, run the built version, the same as visitors get (pages open in about a tenth of a second):

```sh
pnpm build
pnpm --filter @codedna/web start
```

## Your own app

With Node.js 20.19+, 22.13+ or 24+, run CodeDNA in your project folder:

```sh
npx codedna-cli              # read the app and open it at http://localhost:3737
npx codedna-cli test         # your own tests, then every page, flow and user journey
npm install -g codedna-cli   # or install the `codedna` command
```

Browser tests need Google Chrome or Microsoft Edge, or Playwright's Chromium (`npx playwright install chromium`). The npm package's own guide is [apps/cli/README.md](apps/cli/README.md).

In VS Code, **Test my app** finds your Next.js app, shows its flows in the sidebar, and runs look-only checks with the bundled CLI. You can jump to each step’s code or open the full CodeDNA app in a tab. [VS Code extension guide](apps/vscode/README.md)

Use **Run Deeper Flow Checks** in the sidebar’s **⋯** menu to test mobile layouts, failure recovery, browser history, form inputs, and accessibility on a local test copy. In the CLI, add `--deep` to `codedna test` and use `--for-real` to include form submissions. [CLI guide](apps/cli/README.md#deeper-browser-checks)

Run `codedna export-tests` from your project to keep discovered flows as standalone Playwright specs in `tests/codedna/`. [Export and run the specs](apps/cli/README.md#export-playwright-tests)

Run `codedna export-tours` to walk through each flow in VS Code with CodeTour. For CI, `codedna test --changed-from origin/main` runs flows affected by your Git changes. [CLI guide](apps/cli/README.md#test-flows-affected-by-a-pull-request)

From a clone of this repo, build once, then point CodeDNA at your project folder:

```sh
pnpm build
pnpm codedna path/to/your-app             # opens it in your browser; if your app is running on
                                          # localhost, every flow is tested straight away (looking only)
pnpm codedna test path/to/your-app        # your own tests, then every page, flow and user journey
pnpm codedna test path/to/your-app --for-real   # also fill in forms and press buttons (asks first)
pnpm codedna help --advanced              # analyze, ci, --json, --plan, --header, --only, --ai…
```

`codedna` looks for your running app on ports 3000, 3001, 3002, 5173, 4321 and 8080 (`--no-test` skips the test). Looking only opens pages and follows links; it sends nothing and runs none of your code, so it doesn't ask. Anything that runs your project's test script, or sends data with `--for-real`, shows the plan and asks once first; an address CodeDNA found by itself always asks before a `--for-real` run, even with `--yes`. The old names still work: `codedna qa` is `codedna test`, and `--interact` is `--for-real`.

Your code is read on your computer only: nothing is uploaded, and nothing in your project runs and nothing acts in your app except through `codedna test` (or the Test buttons on the local Testing page), after you say yes. CodeDNA reads TypeScript/JavaScript sources, tsconfig/jsconfig, package.json and READMEs; it skips `.env*` files, anything in `.gitignore`, build output and symlinks. The local page answers only on localhost.

## What you see

- **The look** — the app is drawn as a transit map at night: every flow is a coloured line with a letter badge, every file a station, a file several flows share an interchange, checks are orange barriers where they run. Signal yellow marks actions and where you are; green and red are kept for test results. The sidebar is a line too. Panels are liquid glass over a softly lit night sky (solid with the system's "reduce transparency" setting), and pages load with the logo itself: its line draws while a train rides it.
- **Home** — the app in one sentence, a health line and one **Test my app** button, then **the app as a map**. Larger repos open with an overview of their parts; search by flow, page or file, then open one part or flow in its own readable layout. **All lines** shows the full network. Station spacing grows with shared flows, and line colours stay the same as you narrow the map. Pick a station for its file and every flow through it. Under it, **Lines**: every flow by part, broken first, with its health, unknown parts, sign-in and findings.
- **Flow explorer** — each flow as a map you can move around, in its line's colour, in three lanes (Screen, Server, Database), one stop per file or check, in the order the code runs. Arrows join only steps that follow each other in the traced code, and carry the data names the code shows travelling (`productId`, `quantity`), plus what the last test really sent. Permission checks are orange gates with their exit (`No → /login`); the database's own rules and anything decided while the app runs are dashed. Where the code can go another way, the map can follow it. Start with **Overview**, switch to **Details** for paths, checks and steps; pick a stop for its plain-language explanation, its steps, the line of code and developer details. Drag to pan, Ctrl + scroll or + / − to zoom, **Fit** for the whole flow, ← → to walk it. **List** shows the same trip in order. After a test, stops turn green or red.
- **Watch it** — the flow's map, played step by step with each step told in plain words; at each fork the code asks which way to follow.
- **Full screen** — every map (the app map on Home and each flow's map) opens full screen with **Full screen**. A sidebar lists every flow by part, broken first, so you can switch flows without scrolling: on Home picking one frames its line, on a flow it opens that flow, still full screen. Esc closes it.
- **Test run replay** — every tested case of a flow can be replayed on that flow's map (Testing → **Replay a run**, or **Replay this run on the map** on a case). **Play the run** steps through what the browser really did, in order: the stops it reached light up, the ones ahead stay faded, the fields it really sent ride along the arrows, and each step shows its request, answer and line of code. It stops where the run broke, with a link to what to fix. Steps the run didn't tie to the code (opening a page) are told but not placed on the map.
- **File card** — what a file is for, its layer, the data it receives and passes on, the flows it is in and the checks inside it.
- **Who can do what** — pick Visitor, Signed in or a role and the map shows how far each line lets them go, faded after the check that stops them. Below, one row per flow, columns Visitor / Signed in / each role the code checks for, and warnings like "⚠ Anyone can delete a product" where data changes with no check in front. Gates are read from `middleware.ts` (and its `matcher`), sign-in checks in layouts and pages, and role and owner conditions in the flow.
- **More** — Learn (short lessons: watch a flow, then the ideas behind it), Testing, Quality, Code and Developer.

## Check quality

For development, `pnpm bench` measures the QA engine against eight local Next.js fixtures. See the [QA benchmark baseline](bench/BASELINE.md) for the fixtures, scoring rules and regression check.

Failed browser checks from the fixed plan repeat once in a fresh session. A passing retry shows as **Flaky**, and explorer findings show as **AI suspicion**. Local browser failures can include a Playwright replay. See [repeatable QA runs](apps/cli/README.md#repeat-a-browser-test) for the settings and test-data hooks.

- **Quality** — findings and edge cases read from the code, plus the results of the QA agent.
- **QA agent** — `codedna test` shows its plan and asks before running anything:
  - `tests` runs the project's own `test` script and reads the pass/fail counts (Vitest, Jest, Mocha, node:test).
  - `walk` (with `--url`, your running app like `http://localhost:3000` or a deployed site like `https://my-app.vercel.app`) opens each traced page in a hidden Chrome or Edge and reports crashes, server errors and console errors. It never sends data.
  - `flows` runs every traced feature as a person would, step by step (open the page → find the button → fill the form → press → request → server answer → result), with a screenshot. Without `--for-real` it only looks: each flow is reached and links are followed, and any request that would send data is blocked. With `--for-real` it runs each case: filled in properly, empty, wrong formats, just past the limits, very long text, emoji and a double press — plus **same details again** for flows that save something and **not signed in** for flows that check sign-in. What each case should do comes from the code: the request it sends, where it redirects, and the **rules it puts on the data**, read from the zod schema it validates with (`.min()`, `.max()`, `.email()`, optional fields) and from guard `if`s like `if (password.length < 8) return`. Boundary values step just past those rules. Each flow is also labelled sign up, log in, checkout, contact, profile, search or create. This sends test data to your app — use a test copy; deleting, paying, transferring and signing out are always skipped. Pages behind a sign-in are reported, not tested, for now.
  - `journeys` runs **user journeys** end to end in one browser session: features joined in the order a person uses them (home → a link → another link → the task → its result), worked out from the links and redirects in the code. When a page sends the browser to sign in, it signs in with your **test account** (saved on the Testing page into the git-ignored `.codedna` folder, or the `CODEDNA_QA_EMAIL` / `CODEDNA_QA_PASSWORD` environment variables and CI secrets) and carries on. Every point records what happened, the HTTP request it saw (method, address, status, time) and a screenshot, and the journey stops at the first broken point. Look only follows links and signs in, but presses no other button. Journeys can be renamed, reordered, extended or hidden on the Testing page; changes go to `codedna.journeys.json` at the project root (commit it so CI uses them).
  - `explore` (optional, with `--ai --for-real` and `ANTHROPIC_API_KEY` or `GEMINI_API_KEY`) lets the AI choose one ordinary UI action at a time. It keeps recent steps and the browser session as it moves across pages. The model receives paths, eligible control labels, and recent outcomes. CodeDNA supplies the form values and reports possible problems as **AI suspicion**. [Explorer settings](apps/cli/README.md#follow-a-journey-with-ai)
  - **Deployed sites** (https) can always be looked at. `--for-real` on a deployed site needs its owner's agreement: the site publishes `/.well-known/codedna.txt` containing the line `codedna: allow-testing` (in Next.js, `public/.well-known/codedna.txt`). Pages of a deployed site are opened at a slower pace, and the app's own requests carry an `x-codedna-qa` header. `--header "name: value"` adds a header for the app only (e.g. `x-vercel-protection-bypass` for protected previews).
  - The local **Testing** page opens on **User journeys**: each journey drawn as a map, left to right (page → button → request → server answer → next page), whose points light up live as it runs — grey, blue while testing, green, red where it broke, with the HTTP status under request points. Click a point for what happened, the request and answer, the line of code and the screenshot. The **Single features** tab lists every feature by part, and for each case shows which step broke, the matching line in the code and the screenshot. Opened with `codedna`, the run happens on your computer through the local CodeDNA server and a full test asks before sending data.
  - **Deployed sites:** Open `/testing` and enter your HTTPS deployment URL. If self-service is enabled, select **Check site**, download the verification file, and publish it at `/.well-known/codedna-verify.txt` on your site. For Next.js, save it under `public/.well-known/` and deploy the site again. Select **Verify site**, then **Check site**. The same browser can run checks for 30 days while the file stays published. Playwright checks navigation, an available disclosure button and an empty form field on up to three pages. Forms stay unsubmitted. A project’s **Saved QA reports** link opens report viewing on a separate page.
  - **Automated QA:** `codedna ci` adds `.github/workflows/codedna-qa.yml`. GitHub runs Playwright after each successful deploy (with a pull-request comment and job summary), every night against the `CODEDNA_QA_URL` variable, and by hand. Manual runs use the selected mode. Deploy and scheduled runs look only unless `CODEDNA_QA_INTERACT` is `true`. The report and screenshots are kept as the `codedna-qa` artifact, and the report loads on that repo's Testing page (`--github owner/repo` gives it the repo's id).
  - For every case, **Copy as Playwright test** gives a test file that types what the run typed and asserts what the code says, ready to paste into your project. Each bug found becomes a **bug lesson** (what happened, the idea behind it, the line to look at, how such bugs are fixed, and one question); they show under the case and in **Lessons from your bugs** on the Learn page. A feature's story shows **QA coverage**: steps a passing run took are green, the step a run broke at is red, untested ones grey.
  - The report is saved to `.codedna/qa-report.json` (screenshots in `.codedna/qa/<run>/`, last 5 runs kept, git-ignored) in the project. `codedna` in the same folder shows it, or load the file on the QA flows or Quality page. Testing one flow from the page updates only that flow's results. New checks are added as runners in `apps/cli/src/qa/` that write the shared `QaReport` format.
- **Story extras** — **Example data** in the story player shows made-up values at each step (what Maya typed, what travels to the server, which way a check goes, what gets saved), with field names read from the code.
- **Code view** — every file the lessons use, with the idea on each line, the lessons that use it and the steps that point at a line. **Developer view** — every file read, diagnostics, limits and each traced feature as raw JSON, plus the whole bundle to download.
- **Explore** — starter repos, and a library of real open-source Next.js apps (easiest first, each with a suggested learning path) that open through the GitHub import.
- **Glossary** — developer words (server action, middleware, session, schema, environment variable, hydration…) are underlined where they appear in summaries, flow steps, broken reports and Who can do what; pointing at one, or tabbing to it, shows its plain meaning. Everything is listed on the Glossary page under More. The words are written by people (`packages/shared/src/glossary.ts`), never generated; everyday words like "page" and "form" are listed but not underlined.
- **Plain words without AI** — for everyone, local and hosted, at no cost: each file card has a summary put together from what the engine found ("On the server, it takes productId and quantity from the form, checks you're signed in, saves a new order…") and, when the code has one, the developer's own comment from the top of the file or above its main function. Each broken report gets a **likely cause and usual fix** from a library of common failures (Prisma foreign-key and unique errors, missing records, an unreachable database, missing environment variables, undefined values, zod format errors, non-JSON answers, hydration, CORS, timeouts, HTTP 404/405/401/403/413/429/5xx, and what each kind of test case means), also added to Copy fix prompt. When nothing fits, the report says what happened and doesn't guess.
- **AI wording (optional, off by default)** — one switch on the More page: "Send short code facts to <provider> for friendlier explanations." A file card then gets a one-sentence summary, and a broken report its likely cause (also added to Copy fix prompt, marked as a guess). The engine finds every fact; a model only rewords a small packet of them (a few hundred tokens, never whole files), and an answer naming a file, route or field the packet doesn't hold is thrown away for CodeDNA's own wording. AI text carries an **AI wording** tag that shows the facts it came from. It runs through `codedna` on your computer with your own key: `GEMINI_API_KEY` (Google Gemini, model `gemini-3.6-flash`; used first when set), `ANTHROPIC_API_KEY` (model `claude-opus-5-5` at low effort), or a local model with `CODEDNA_AI_PROVIDER=ollama` (`CODEDNA_OLLAMA_MODEL`, default `llama3.2`), so nothing leaves the computer. `CODEDNA_AI_PROVIDER` picks one when several are set, and `CODEDNA_AI_MODEL` (or `CODEDNA_GEMINI_MODEL`) changes the model. Requests are paced for free-tier keys: packets go out in batches, at most `CODEDNA_AI_RPM` requests a minute (10 for Gemini), with pauses after "too many requests"; when a limit is reached, CodeDNA quietly shows its own wording. Answers must come back in a fixed JSON shape and pass the name check, or they are not shown. They are cached in `.codedna/ai-cache.json` by commit, prompt version and facts, so each is paid for once per commit; `CODEDNA_AI_LIMIT` (default 200) caps model calls per project. `CODEDNA_AI=off` turns all AI off. The hosted site doesn't use it yet. [What is sent](apps/cli/README.md#ai-what-is-sent-and-how-to-turn-it-off)
- **What the test really sent** — during a test, each request's field names (never values) are recorded and shown on the flow trip's arrow beside what the code says is sent, and in broken reports. A full test types values from the project's OpenAPI/Swagger JSON file when it has one (`openapi.json` or `swagger.json` at the root, in `public/`, `docs/` or `api/`), and the page walk also opens pages Next.js lists in `.next/` that the trace missed (local apps only; nothing is built or run for it).
- **AI helper.** Run `codedna <path-to-your-app> --no-test` locally with Gemini, Anthropic, or Ollama and open the address printed in the terminal. In the CodeDNA source checkout, `pnpm codedna` reads the provider settings from `apps/web/.env.local`. **Ask AI to explain this flow** is on each lesson and flow detail page. **AI settings** lets you also show step explanations, feedback, and questions about code lines. The consent dialog shows the facts before you send them. If the model is unavailable or its answer fails validation, CodeDNA shows its own explanation. Set `CODEDNA_AI=off` to disable provider calls.

For hosted explanations, set `CODEDNA_HOSTED_AI=on` and add `GEMINI_API_KEY` as a server-side Production secret in Vercel, then redeploy. The hosted tutor uses `gemini-3.1-flash-lite` by default. Visitors can ask about starter projects and cached public GitHub projects after reviewing the traced facts. Requests use the deployment's Gemini project and have per-instance rate and concurrency limits. Core lessons work with the hosted tutor disabled. [Gemini project quotas](https://ai.google.dev/gemini-api/docs/rate-limits)
- **Projects** — `/projects` lists every project opened in this browser, with its lessons, risks and last QA run.

## Learn from a public GitHub repo

Paste a link like `https://github.com/owner/repo` on the start page. The server downloads the repo at its current commit (its code is only read, never run), builds lessons and opens `/r/gh-<owner>-<repo>`. Vercel imports store their lessons in the shared Runtime Cache for up to one day. Single-server installs use memory and the system temp folder. The importer reuses recent results for 10 minutes and allows 5 imports per visitor every 10 minutes and 60 per hour per instance, with at most 2 running at once.

It is on with `pnpm dev` and with the CLI. On a public deployment it is **off** until you set:

| Setting | Meaning |
| --- | --- |
| `CODEDNA_GITHUB_IMPORT=on` | Allow imports on a production server. |
| `GITHUB_TOKEN=<token>` | Optional. A read-only token raises GitHub's limit from 60 to 5,000 requests an hour. |

## Hosted site testing

Set the runner and shared storage in CodeDNA’s deployment environment once. [Playwright runner connection](https://docs.browserless.io/overview/getting-started/connect-playwright#playwright-native-protocol) · [Upstash REST credentials](https://upstash.com/docs/redis/features/restapi)

| Setting | Meaning |
| --- | --- |
| `CODEDNA_UI_BROWSER_WS` | Authenticated `wss://` endpoint of an isolated Chromium Playwright runner on Playwright 1.58.x. Block private and link-local egress from the runner. |
| `CODEDNA_UI_REDIS_URL`, `CODEDNA_UI_REDIS_TOKEN` | Set these once to enable self-service registration and shared run limits. Use the HTTPS REST URL and write token from an Upstash Redis database. Store the token as a server secret. |
| `CODEDNA_UI_TEST_ORIGINS` | Optional comma-separated HTTPS origins for sites you approve manually. Use this with the runner for a private rollout. Customers verified through Testing are authorized through Redis. |

After redeploying, `/api/testing/ui` returns `{"enabled":true,"selfService":true}` when the settings for self-service are present. The first successful check confirms that the browser and Redis connections work.

## Developer mode

The site is live: developer mode is **off** everywhere unless a build sets `CODEDNA_DEVELOPER_MODE=on` (never for `pnpm dev` or the CLI). When on, the public site shows **only the landing page**; any other page (a lesson, a repo, `/explore`) shows an animated “CodeDNA is being built” screen at the same address, and the API answers `503` with a short message. Use it to close the site for maintenance, then remove the variable and redeploy to open it again.

## Limitations

What CodeDNA can learn from:

- **Full lessons** need a Next.js app that uses the App Router, written in JavaScript or TypeScript. Other JavaScript/TypeScript projects are read, but they may give few or no lessons.
- **Only `.js`, `.jsx`, `.ts` and `.tsx` files** are read, plus `package.json`, `tsconfig`/`jsconfig` and READMEs. PHP, Python, Ruby, Go, Java and other languages are not read, and neither are `.vue`, `.svelte`, `.mjs` or `.cjs` files. A GitHub import of a repo that is mostly another language says so on its page.
- **Anything decided while the app runs** (a setting, a value from the user, a function picked at runtime) is shown as an unknown part, never guessed.
- **Repos with many separate apps** (course repos, big monorepos) can give repeated or noisy lessons.

GitHub imports:

- Public repos only, at the latest commit on the default branch. Unpushed work and other branches aren't seen.
- Folders like `node_modules`, `dist`, `build`, `vendor` and `.next` are skipped, and so are minified files, symbolic links and submodules.
- Up to 1,000 code files, 2 MB per file and 50 MB in total. The download and the analysis each stop after 60 seconds.
- 5 imports per visitor every 10 minutes, 60 per hour overall and 2 at once. The same repo imported again within 10 minutes reuses the first result.
- Without `GITHUB_TOKEN`, GitHub allows this server 60 API requests an hour. Most imports use the single archive download, which doesn't count toward that limit, but repos that are mostly images fetch files one by one.
- The rate limits are kept in the server's memory: they reset when it restarts and aren't shared between server instances. Visitors are told apart by the `x-forwarded-for` header, which a client can fake, so put a trusted proxy in front of a public deployment.

Learning your own folder (`pnpm codedna`):

- Same file types as above. `.env*` files, anything in `.gitignore`, build output and symlinks are skipped.
- It doesn't yet report other languages, so a folder of PHP just shows "no lessons yet".

See the [roadmap](docs/roadmap.md) for the planned lesson testing stage. Progress is saved in this browser. Clearing site data resets it.

## Checks

```sh
pnpm lint && pnpm typecheck && pnpm test && pnpm build
pnpm --filter @codedna/web e2e   # Playwright + axe; first run: pnpm --filter @codedna/web exec playwright install chromium
```

No environment variables are required. See [architecture](docs/architecture.md) for boundaries and [roadmap](docs/roadmap.md) for planned phases.

## Licence

[MIT](LICENSE).
