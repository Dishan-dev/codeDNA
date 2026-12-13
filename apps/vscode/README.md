# CodeDNA for VS Code

<img src="media/icon.png" alt="CodeDNA" width="80" height="80">

See what people can do in your Next.js app, follow each flow through the code, and see whether it works, without leaving the editor.

## What it does

- **Test my app.** Open a test copy in a trusted workspace and select **Test my app** in the CodeDNA sidebar. CodeDNA remembers your confirmation for that app in the workspace. It finds the app folder, starts the dev script if needed, and looks for controls and follows links. Results stream into Testing as the browser runs.
- **Flows sidebar.** Learn what a person can do in each part of the app. The sidebar shows test statuses after a run. **Reachable** means the browser found the control. **Passed** means the expected outcome passed.
- **Follow a flow through the code.** Click a flow to open its starting line. Expand it for plain-language steps and hover over a step to open the source locations in its tooltip.
- **Polish Flow Name with AI.** This optional right-click action sends the flow’s short control label, page and handler name to the provider you configured for CodeDNA. CodeDNA uses its own wording if the provider is unavailable or returns a name it can’t verify.
- **The full app in a tab.** “Open CodeDNA” shows the CodeDNA page for this folder (the transit maps, the stories, Testing and Learn) in a VS Code tab. “Show in CodeDNA” on a flow opens that flow’s map.
- **Flows in the Testing panel.** Every flow is a test, grouped by part of the app, with its cases under it. Press ▶ on one flow, a part, or all of them (also ▶ in the sidebar). Results come in one by one as the browser works, with a ✓ or ✕ in the editor's gutter where each flow starts.
- **Flaky checks and browser replays.** A check that fails and then passes on retry shows as **Flaky** in the Flows sidebar and as a warning in Problems. The Testing output includes the reason and evidence. Right-click a flow with a saved trace and choose **Watch replay**, or run **CodeDNA: Watch replay** from the Command Palette.
- **Live Flow Checks.** Run **CodeDNA: Run Live Flow Checks** in a trusted workspace. Choose the localhost address of the app in that workspace. The confirmation shows the running page’s title when available. CodeDNA reuses the app or starts its `dev` or `start` script and opens a visible browser. It follows in-app links to find concrete pages for routes such as `/orders/[id]`. The Testing output reports which controls it reached and how many button, form, and link checks it attempted. CodeDNA stops the app if it started it for that run.
- **Deeper flow checks.** Choose **Run Deeper Flow Checks** from the sidebar’s **⋯** menu. It tests an emulated iPhone 13 viewport, failures on traced requests, refreshing and going back, opening destinations directly, and form validation. See case results in VS Code Testing and desktop and phone accessibility findings in the CodeDNA QA report. Use a test copy of your app because the checks submit forms.
- **Failures at the line that broke.** A failed flow shows its message right in the editor and in the Problems panel, at the step where it went wrong (“Broken: “Place order” on /checkout. The server answered 500.”), with what was expected and a screenshot path.
- **Test for real.** Open the sidebar’s **⋯** menu for **Test All Flows for Real** and **Run Live Flow Checks**. CodeDNA asks once per app and address before it sends test data to your test copy. Deleting, paying, and signing out are skipped.
- **The full test in a terminal.** “Run the Full Test in a Terminal” runs `codedna test`: your own tests, then every page, flow and user journey. Results from there (and from CI) show up in the sidebar, the Testing panel and Problems too.
- **Stays up to date.** Saving a source file reads the app again.

## Colours and theme

The app, browser favicon, extension listing and editor tab share the yellow CodeDNA interchange mark. The activity bar uses its outline so it follows your editor's theme.

The Flows sidebar uses coloured station icons for app parts. Steps are blue for the screen, amber for requests and responses, violet for the server and green for data. Test results keep their status symbols and labels alongside the colours. The sidebar colours adapt to light, dark and high-contrast themes.

For the full night-transit look, open **Preferences: Color Theme** from the Command Palette and choose **CodeDNA Dark**. It brings the app's deep navy surfaces, yellow accents and colourful syntax highlighting to the editor and terminal. Installing the extension keeps your current theme until you choose this one.

## Requirements

- Node.js 20.19+, 22.13+, or 24+. CodeDNA includes its CLI and learning app in the extension.
- Google Chrome, Microsoft Edge, or Playwright Chromium. When a browser is missing, the **Install Chromium** button runs Playwright’s installer.
- Live Flow Checks need a CodeDNA CLI build that supports the visible browser option and a desktop session that can open the browser.
- An app CodeDNA can read: Next.js App Router works best.

Analysis and browser tests run on the workspace host. The optional AI wording action uses the provider configured for the local CLI.

## Settings

| Setting | What it does |
|---|---|
| `codedna.appUrl` | Pair the workspace app with an existing localhost address, such as `http://localhost:3000`. Without a paired address, **Test my app** finds the port of the dev server it starts. |
| `codedna.appFolder` | Choose an app inside the workspace, such as `apps/web`. By default CodeDNA prefers the app containing the open file, then the workspace app or a detected nested app. |
| `codedna.command` | Override the bundled CLI with another command, such as `codedna` if installed globally. |
| `codedna.refreshOnSave` | Read the app again when you save a source file (on by default). |

## Commands

- **CodeDNA: Test my app**
- **CodeDNA: Open CodeDNA**
- **CodeDNA: Open CodeDNA in the Browser**
- **CodeDNA: Test All Flows for Real**
- **CodeDNA: Run Live Flow Checks**
- **CodeDNA: Run Deeper Flow Checks**
- **CodeDNA: Watch replay**
- **CodeDNA: Change the App Address to Test**
- **CodeDNA: Run the Full Test in a Terminal**
- **CodeDNA: Read the App Again**
- **CodeDNA: Collapse all flows**
- **CodeDNA: Stop the CodeDNA Page**: stops the local page the extension started.

## Good to know

- Keep your discovered flows as Playwright regression tests with `codedna export-tests`. The export writes into the project’s `tests/codedna/` folder. [Export guide](../cli/README.md#export-playwright-tests)
- The page runs on `localhost` while VS Code is open, and stops when VS Code closes.
- CodeDNA stops the dev server it started when testing finishes. An existing paired app keeps running.
- In a remote window (SSH, containers, Codespaces) the sidebar works; the page in a tab may need “Open in the Browser” instead.
- Output → CodeDNA shows what the extension ran and why something didn't work.

MIT licence. Source: [github.com/Dishan-dev/codeDNA](https://github.com/Dishan-dev/codeDNA/tree/main/apps/vscode).
