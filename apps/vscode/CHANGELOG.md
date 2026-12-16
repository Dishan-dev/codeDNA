# Changelog

## 0.6.3

- Read the app before starting a flow run from the Command Palette. Show which controls could be tested and why a run could not start.

## 0.6.2

- Ground tutor answers in traced facts, link feedback to source locations, and reuse verified answers across visits.
- Use recorded browser steps and HTTP results for clearer explanations of confirmed QA failures.

## 0.6.1

- Keep flows runnable when a control has multiple event handlers, such as focus and click.

## 0.6.0

- Compare failed cases with a fresh run. Show **Flaky** when the retry passes and ask for review when the two attempts disagree.
- Open saved local replays in the bundled Playwright viewer. Use only recorded test facts for optional AI failure wording.
- Compare page sign-in checks with what a fresh local browser can see. Flag a mismatch for review.
- Include separate desktop and iPhone 13 accessibility scans in deeper QA reports.
- Bundle the CLI with CodeTour export and Git-scoped PR checks.

## 0.5.0

- Bundle the CLI that exports discovered flows as standalone Playwright specs.
- Keep browser state and recent actions across pages in the optional CLI AI explorer.

## 0.4.0

- Add **Run Deeper Flow Checks** for mobile flows, offline and server-error handling, interrupted forms, and accessibility.
- Add **Test my app** to detect and start a local Next.js app, show its flow map, and stream look-only results.
- Show verb-first flow names and plain-language steps, with test statuses after the first run.
- Bundle the CLI with the extension and add actions for common startup and browser errors.

- Show Flaky checks and AI suspicions as warnings, with short failure reasons and fix hints.
- Open a saved Playwright trace with **Watch replay**.

## 0.3.0

- Added Live Flow Checks. CodeDNA can start a local app, open a visible browser, check forms, buttons, and links, and show results in VS Code Testing.
- Added a Reachable status for controls found during look-only checks.
- Unified the app, favicon and extension icons around the yellow CodeDNA interchange mark.
- Added coloured app-part, step and test-status icons, with light and high-contrast variants.
- Bundled the optional CodeDNA Dark theme: navy surfaces, yellow accents and colourful syntax highlighting.

## 0.2.0

- Flows in VS Code's Testing panel: run one flow, a part or all, and watch results come in live.
- Failures show at the line where the flow broke, in the editor and in the Problems panel.
- “Test for real” fills in forms (asks first); the default run only looks.
- Results from a terminal run or CI show in the Testing and Problems panels too.
- The app address to test is found on localhost and asked once (or set `codedna.appUrl`).

## 0.1.0

- Flows sidebar: every main flow by part of the app, with its health from the last test.
- Expand a flow to follow its steps; click one to open its line of code.
- Open CodeDNA in a tab, or a flow's map with “Show in CodeDNA”.
- Test My App runs `codedna test` in a terminal; the sidebar updates when it finishes.
- Reads the app again on save.
