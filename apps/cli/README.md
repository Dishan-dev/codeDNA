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

## Safety

- **Your code stays on your computer.** Nothing is uploaded. The page is served on localhost only.
- **Reading never runs your code.** CodeDNA skips `.env*` files, anything in `.gitignore`, build output and symlinks.
- **Nothing runs or acts in your app until you say yes.** Only `codedna test` (or the Test buttons on the local page) runs your test script or uses your app. It shows its plan first, and anything that sends data asks before it starts.
- **`--for-real` sends test data to the app.** Use a test copy. Deleting, paying, transferring and signing out are always skipped.
- **Deployed sites can always be looked at.** Filling in their forms needs the owner's agreement: the site must publish `/.well-known/codedna.txt` containing `codedna: allow-testing`. Plain-http internet addresses are refused.
- **Test accounts** come from `CODEDNA_QA_EMAIL` / `CODEDNA_QA_PASSWORD` or the Testing page. They are kept in the git-ignored `.codedna` folder and never written to reports.
- **AI is off by default.** With `ANTHROPIC_API_KEY` set, the optional helper and `--ai` explorer show what they will send and ask first. `--ai` sends page text and control names, never your code. `CODEDNA_AI=off` turns AI off.

## Limitations

- Best with Next.js (App Router). Other React and Node apps are read on a best-effort basis, so some flows may be missed.
- Only TypeScript and JavaScript are read. Very large apps hit size and time limits, and the page says what was skipped.
- What CodeDNA finds by reading code is a place to look, not a proven bug. Logic decided while the app runs (settings, dynamic calls) and database rules are marked as unknown.
- Browser tests check what a person can see and what the network answers. They don't replace your own tests.

## Links

- Source, issues and the hosted site: https://github.com/Dishan-dev/codeDNA
