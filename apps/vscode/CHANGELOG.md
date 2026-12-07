# Changelog

## Unreleased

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
