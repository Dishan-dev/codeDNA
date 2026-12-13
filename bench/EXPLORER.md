# AI explorer evaluation

## Browser compatibility

CodeDNA launches Chromium through Playwright with its default debugging pipe. Each explorer run uses the Playwright context that already owns request routing, tracing, and cleanup. Stagehand v3 documents attaching to an existing Chrome instance through a CDP WebSocket URL. Its Playwright integration then resolves pages from that CDP session. CodeDNA’s current launch does not expose that endpoint. [Stagehand browser options](https://docs.stagehand.dev/v3/references/stagehand#local-browser-options), [Playwright integration](https://docs.stagehand.dev/v3/integrations/playwright)

This phase keeps the Playwright runner. A Stagehand trial would require a change to the browser launch and verification that its actions use the same context and pass CodeDNA’s control checks. Stagehand therefore has no measured detection, false-alarm, token, or timing results for this project.

## Local browser fixtures

Each fixture ran three times against a real local Chromium browser using a scripted model. Both variants visit four pages and make seven decisions. The fixture checks that a form submission carries forward to a separate starting page in the same browser session. The planted error is a crash when the user opens the saved note’s summary.

| Fixture | AI suspicions | False alarms | Median suite time |
| --- | --- | --- | ---: |
| Clean | None in 3 runs | 0 | 4.83 s |
| Planted browser error | Matched the planted error in all 3 runs | 0 | 4.29 s |

The browser fixture made no live model requests. The adapter’s unit test covers counting input and output tokens from Anthropic’s response. The runtime records those counts when the provider supplies them.

To reproduce the browser measurement in PowerShell, run the fixture command three times from the repository root.

```powershell
$env:CODEDNA_EXPLORE_BENCH = '1'
pnpm.cmd --filter codedna exec vitest run src/qa/explore-runner.test.ts -t 'explores a multi-page'
Remove-Item Env:CODEDNA_EXPLORE_BENCH
```
