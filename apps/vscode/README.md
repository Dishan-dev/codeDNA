# CodeDNA for VS Code

<img src="media/icon.png" alt="CodeDNA" width="80" height="80">

See what people can do in your Next.js app, follow each flow through the code, and see whether it works, without leaving the editor.

## What it does

- **Flows sidebar.** The CodeDNA icon in the activity bar lists the main flows in your app (“Place order”, “Apply coupon”…) by part of the app. Reachable means the browser found the control. Works means the expected outcome passed. Broken ones come first.
- **Follow a flow through the code.** Expand a flow to see its steps, from the button a person presses, through the server and the database, and back. Click a step to open its line of code.
- **The full app in a tab.** “Open CodeDNA” shows the CodeDNA page for this folder (the transit maps, the stories, Testing and Learn) in a VS Code tab. “Show in CodeDNA” on a flow opens that flow’s map.
- **Flows in the Testing panel.** Every flow is a test, grouped by part of the app, with its cases under it. Press ▶ on one flow, a part, or all of them (also ▶ in the sidebar). Results come in one by one as the browser works, with a ✓ or ✕ in the editor's gutter where each flow starts.
- **Live Flow Checks.** Run **CodeDNA: Run Live Flow Checks** in a trusted workspace. Choose the app's localhost address and confirm the run. CodeDNA reuses a running app or starts its `dev` or `start` script, opens a visible browser, and checks the flows it found, including forms, buttons, and links. Watch the results or cancel from Testing. CodeDNA stops the app if it started it for that run.
- **Failures at the line that broke.** A failed flow shows its message right in the editor and in the Problems panel, at the step where it went wrong (“Broken: “Place order” on /checkout. The server answered 500.”), with what was expected and a screenshot path.
- **Look only, or for real.** The default run only looks: it opens pages and finds buttons, sending nothing. “Test for real” fills in forms with test data and presses their buttons (it asks first; deleting, paying and signing out are always skipped). Use a test copy of your app.
- **The full test in a terminal.** “Run the Full Test in a Terminal” runs `codedna test`: your own tests, then every page, flow and user journey. Results from there (and from CI) show up in the sidebar, the Testing panel and Problems too.
- **Stays up to date.** Saving a source file reads the app again.

## Colours and theme

The app, browser favicon, extension listing and editor tab share the yellow CodeDNA interchange mark. The activity bar uses its outline so it follows your editor's theme.

The Flows sidebar uses coloured station icons for app parts. Steps are blue for the screen, amber for requests and responses, violet for the server and green for data. Test results keep their status symbols and labels alongside the colours. The sidebar colours adapt to light, dark and high-contrast themes.

For the full night-transit look, open **Preferences: Color Theme** from the Command Palette and choose **CodeDNA Dark**. It brings the app's deep navy surfaces, yellow accents and colourful syntax highlighting to the editor and terminal. Installing the extension keeps your current theme until you choose this one.

## Requirements

- Node.js 20.19+, 22.13+ or 24+. The extension runs the [`codedna-cli`](https://www.npmjs.com/package/codedna-cli) package with `npx` (downloaded the first time), so the sidebar and the page always agree with the command line.
- For “Test my app”: Google Chrome or Microsoft Edge, or Playwright's Chromium (`npx playwright install chromium`).
- Live Flow Checks need a CodeDNA CLI build that supports the visible browser option and a desktop session that can open the browser.
- An app CodeDNA can read: Next.js App Router works best.

Your code is read on this computer only; nothing is uploaded.

## Settings

| Setting | What it does |
|---|---|
| `codedna.appUrl` | The running app to test, e.g. `http://localhost:3000`. Empty: CodeDNA finds it on localhost and asks once. |
| `codedna.appFolder` | Where the app is inside the workspace folder, e.g. `apps/web` in a monorepo. |
| `codedna.command` | How to run CodeDNA. Empty means `npx --yes codedna-cli@1`; set it to `codedna` after `npm install -g codedna-cli`. |
| `codedna.refreshOnSave` | Read the app again when you save a source file (on by default). |

## Commands

- **CodeDNA: Open CodeDNA**: the app in a tab.
- **CodeDNA: Open CodeDNA in the Browser**
- **CodeDNA: Test All Flows** / **Test All Flows for Real**
- **CodeDNA: Run Live Flow Checks**
- **CodeDNA: Change the App Address to Test**
- **CodeDNA: Run the Full Test in a Terminal**
- **CodeDNA: Read the App Again**
- **CodeDNA: Stop the CodeDNA Page**: stops the local page the extension started.

## Good to know

- The page runs on `localhost` while VS Code is open, and stops when VS Code closes.
- In a remote window (SSH, containers, Codespaces) the sidebar works; the page in a tab may need “Open in the Browser” instead.
- Output → CodeDNA shows what the extension ran and why something didn't work.

MIT licence. Source: [github.com/Dishan-dev/codeDNA](https://github.com/Dishan-dev/codeDNA/tree/main/apps/vscode).
