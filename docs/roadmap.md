# Roadmap

1. **Foundation:** contracts 2.0, snapshot validation and parsing, import graph, Next.js App Router routes, GitHub acquisition, analysis worker.
2. **Feature engine:** call resolution, effects, feature detection, branches, stages, unknown parts, captions; fixture app; `codedna analyze --json`.
3. **Learning engine:** concept catalog and detection, lessons, learning path, challenge generators.
4. **Learning UI:** 4a design tokens, Start, My App, Feature Story player, local progress; 4b concept cards, challenges, skill map, end-to-end tests.
5. **Local CLI:** `npx codedna` analyzes the current folder and serves the UI on localhost.
6. **Test it:** branch scenarios, coverage view, test skeletons, `npx codedna test`.
7. **Optional AI helper:** local CLI only, own key, consent dialog with the exact prompt; explain a step, explain it back, ask about a line; AI explorer for QA (`--ai`). Done.
8. **Explore library:** starters plus real open-source repos with learning paths, opened through the GitHub import. Done. Also done: code view, developer view, example data, QA coverage on the story, boundary/duplicate/signed-out cases from the code's own rules, Copy as Playwright test, bug lessons.
9. VS Code extension: flows sidebar with test health, jump to each step's code, the app in a tab, Test my app (apps/vscode, 0.1.0; not yet on the Marketplace).

## Restructure (December 2026): two questions, flow first

The product now answers "what does this app do, and is anything broken?" around the user flow.

1. **Simplify the UI:** Home (flow cards with status lights), flow trip, everything else under More. Done. Removed: requirements upload, skill map, XP and streaks, practice challenges (lessons are Watch → Understand → Recap).
2. **Data and gates:** analysis schema 2.1 (`Step.data`, `Feature.gates`, `fileRoles`; 2.0 bundles still load); parameter tracking (form fields, URL params, request bodies, server-function arguments, database columns); middleware, layout, page, role and owner gates, plus an unknown database gate; file cards; Who can do what. Done.
3. **Test in flows:** broken reports in plain words inside each flow trip and on What to fix (from Home), Copy fix prompt, Test my app (look only) and Test it for real on Home, returning stops shown as "Back in …". Done.
4. **First run:** `codedna` with no flags finds the running app and tests every flow, looking only; `codedna test` (was `qa`) and `--for-real` (was `--interact`), old names kept; short help with `codedna help --advanced` for the rest; old page addresses redirect. Done. The npm package is built and checked by `pnpm --filter codedna pack:release` (see [release-checklist.md](release-checklist.md)); still to do: publish it so `npx codedna` works, and time the success measures with first-time testers.

## AI layer and testing inputs (December 2026)

From the "AI layer and external engines" plan.

1. **Testing inputs:** request recording (field names each request carried, on the trip's arrows and in broken reports), OpenAPI/Swagger JSON for valid test values, Next.js route manifests for pages the trace missed. Done. YAML OpenAPI files need a YAML parser (not added yet).
2. **Phase 3.5, explain():** `packages/node` explain() with Anthropic or Ollama, a cache per packet, a per-project call limit and the output check; AI wording switch; file card summaries and broken-report causes. Done for the local CLI. Still to do: the hosted site's own key and limit.
3. **After launch:** flow names, gate explanations, then "Ask about this flow".
4. **Not adopted for now:** dependency-cruiser, SCIP, Opengrep/Semgrep, CodeQL; tree-sitter only if CodeDNA moves beyond JS/TS.
