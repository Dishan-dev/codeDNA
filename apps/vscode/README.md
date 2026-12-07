# CodeDNA for VS Code

See what people can do in your Next.js app, follow each flow through the code, and see whether it works, without leaving the editor.

## What it does

- **Flows sidebar.** The CodeDNA icon in the activity bar lists every main flow in your app (“Place order”, “Apply coupon”…) by part of the app, with its health from the last test: Works, Broken, To look at, or Not tested. Broken ones come first.
- **Follow a flow through the code.** Expand a flow to see its steps, from the button a person presses, through the server and the database, and back. Click a step to open its line of code.
- **The full app in a tab.** “Open CodeDNA” shows the CodeDNA page for this folder (the transit maps, the stories, Testing and Learn) in a VS Code tab. “Show in CodeDNA” on a flow opens that flow’s map.
- **Test my app.** Runs `codedna test` in a terminal: your own tests, then every page, flow and user journey in a real browser. The sidebar picks up the results when the run finishes.
- **Stays up to date.** Saving a source file reads the app again.

## Requirements

- Node.js 20.19+, 22.13+ or 24+. The extension runs the [`codedna-cli`](https://www.npmjs.com/package/codedna-cli) package with `npx` (downloaded the first time), so the sidebar and the page always agree with the command line.
- For “Test my app”: Google Chrome or Microsoft Edge, or Playwright's Chromium (`npx playwright install chromium`).
- An app CodeDNA can read: Next.js App Router works best.

Your code is read on this computer only; nothing is uploaded.

## Settings

| Setting | What it does |
|---|---|
| `codedna.appFolder` | Where the app is inside the workspace folder, e.g. `apps/web` in a monorepo. |
| `codedna.command` | How to run CodeDNA. Empty means `npx --yes codedna-cli@1`; set it to `codedna` after `npm install -g codedna-cli`. |
| `codedna.refreshOnSave` | Read the app again when you save a source file (on by default). |

## Commands

- **CodeDNA: Open CodeDNA**: the app in a tab.
- **CodeDNA: Open CodeDNA in the Browser**
- **CodeDNA: Test My App**
- **CodeDNA: Read the App Again**
- **CodeDNA: Stop the CodeDNA Page**: stops the local page the extension started.

## Good to know

- The page runs on `localhost` while VS Code is open, and stops when VS Code closes.
- In a remote window (SSH, containers, Codespaces) the sidebar works; the page in a tab may need “Open in the Browser” instead.
- Output → CodeDNA shows what the extension ran and why something didn't work.

MIT licence. Source: [github.com/Dishan-dev/codeDNA](https://github.com/Dishan-dev/codeDNA/tree/main/apps/vscode).
