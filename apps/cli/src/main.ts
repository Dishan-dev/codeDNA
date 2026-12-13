import { appendFile, mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { createInterface } from 'node:readline/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { buildLearningPlan, buildRepoBundle, githubRepoId, repoKey } from '@codedna/core';
import { AnalysisWorkerError, readLocalSnapshot, runAnalysis } from '@codedna/node';
import { QA_WORKFLOW_PATH, qaTargetOf, qaTotals, qaVerdict, qaWorkflowYaml, type RepoAnalysis, type RepoBundle } from '@codedna/shared';
import { aiStatusOf, createAiHelper, createExploreDecider } from './ai.js';
import { exportPlaywrightSpecs } from './export-tests.js';
import { exportCodeTours } from './export-tours.js';
import { affectedFeatures, changedFiles } from './pr-scope.js';
import { RUNNERS, checkOwnership, formatMarkdown, formatReport, newRunId, pruneRuns, reportPath, runQa, saveReport } from './qa/index.js';
import { readAccount } from './qa/journeys-runner.js';
import { createLiveQa, createProjectStore, type LiveQa } from './qa/live.js';
import { startLocalServer, type LocalServer, type UiHandler } from './server.js';
import { formatSummary } from './summary.js';
import { CliError, loadWebUi, openBrowser } from './web-ui.js';

/** The version in this package's package.json (one level up from dist/), so --version and reports match what was installed. */
export const VERSION = (createRequire(import.meta.url)('../package.json') as { version: string }).version;
export interface Io {
  out: (text: string) => void;
  err: (text: string) => void;
  cwd: string;
  /** Overrides for tests. */
  workerUrl?: URL;
  loadUi?: () => Promise<UiHandler>;
  open?: (url: string) => void;
  onServer?: (server: LocalServer) => void;
  /** Asks a yes/no question; tests answer it. Defaults to the terminal, or “no” when there is none. */
  confirm?: (question: string) => Promise<boolean>;
  /** Environment variables (GitHub Actions' step summary and run address). Defaults to process.env. */
  env?: Record<string, string | undefined>;
  /** Checks a deployed site's ownership file and looks for a running app; tests stand in for the network. */
  fetch?: typeof fetch;
  /** The live tester behind the page's Test buttons; tests stand in for the browser. */
  liveQa?: (root: string, bundle: RepoBundle) => LiveQa;
}

/** Where apps usually run while you build them: Next.js, Vite, Astro and friends. */
export const DEV_PORTS = [3000, 3001, 3002, 5173, 4321, 8080] as const;

/** The first app answering on a usual localhost port, or undefined. Only asks for the home page. */
export async function findRunningApp(fetcher: typeof fetch = fetch, skip: readonly number[] = []): Promise<string | undefined> {
  const tries = DEV_PORTS.filter((port) => !skip.includes(port)).map(async (port) => {
    const url = `http://localhost:${port}`;
    const response = await fetcher(url, { method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(1500) });
    await response.body?.cancel().catch(() => undefined);
    return url;
  });
  // The lowest port that answers wins, so a Next.js app on 3000 comes before anything else.
  const results = await Promise.allSettled(tries);
  for (const result of results) if (result.status === 'fulfilled') return result.value;
  return undefined;
}

const HELP = `CodeDNA — see what any app does, and whether it works.

  codedna [folder]          Read the app in [folder] (default: this folder) and open it in your
                            browser. If your app is running on localhost, every flow is tested
                            straight away, looking only: pages are opened, nothing is sent.
  codedna test [folder]     Test the app: its own tests, then every page, flow and user journey.
      --url <address>       Your app, e.g. https://my-app.vercel.app (found by itself on localhost).
      --for-real            Also fill in forms with test data and press their buttons. Use a test
                            copy of your app: it asks once before sending anything.
      --deep                Add mobile, recovery, input, and accessibility checks.
  codedna export-tests     Write standalone Playwright specs into tests/codedna/.
  codedna export-tours     Write a CodeTour for each flow into .tours/.
  codedna help --advanced   Everything else: analyze, ci, --json, --plan, --header, --only, --ai…

Your code is read on this computer only and nothing is uploaded.`;

const ADVANCED_HELP = `CodeDNA — everything it can do.

Usage:
  codedna [folder] [--port <number>] [--no-open] [--no-test]
  codedna test [folder] [--url <address>] [--for-real] [--deep] [--ai] [--only tests,walk,journeys,flows,explore] [--yes]
  codedna analyze [folder] [--json | --plan] [--out <file>]
  codedna export-tests [folder] [--url <address>] [--deep]
  codedna export-tours [folder]
  codedna ci [folder] [--force]

  (no command)  Read the app in [folder] (default: this folder) and open it in your browser at
                http://localhost. If your app is running on localhost (${DEV_PORTS.join(', ')}), every
                flow is tested straight away, looking only. --no-test skips that.
  test          Test the app: run its own tests, and open each page, flow and user journey of
                your running or deployed app in a hidden browser. Looks only unless --for-real.
                Results go to .codedna/qa-report.json and show inside each flow on the page.
                (“codedna qa” still works.)
  analyze       Print a summary of the app’s features instead.
  export-tests  Write discovered flows to tests/codedna/ as standalone Playwright specs.
                Use --url for the fallback app address and --deep for additional cases.
  export-tours  Write a .tour file for each traced flow in .tours/. Keeps existing tours.
  ci            Add a GitHub Actions workflow (${QA_WORKFLOW_PATH}) that tests every flow
                of your deployed site after each deploy and every night.
  --url <a>     With test: your app, e.g. http://localhost:3000 or https://my-app.vercel.app.
                Found by itself when it runs on localhost. A deployed site is only looked at
                (pages opened, links followed, nothing sent) unless it agrees to --for-real.
  --for-real    With test: run each flow fully: fill forms with test data, press their buttons,
                then try them empty, with wrong formats, very long text, emoji and a double
                press, step by step with screenshots. This sends data to that app, so use a
                test copy. Deleting, paying and signing out are always skipped. A deployed
                site must publish /.well-known/codedna.txt containing “codedna: allow-testing”.
  --deep        With test: check an iPhone 13 viewport, direct links, and accessibility. With
                --for-real, also simulate failed requests and test interruptions and input limits.
  --ai          With test and --for-real: let AI follow ordinary user flows across pages.
                Needs ANTHROPIC_API_KEY or GEMINI_API_KEY. It receives paths, eligible control labels, and recent
                step results. Set explore.maxPages and explore.maxSteps in codedna.config.json.
  --only <r>    With test: run only some checks: “tests”, “walk” (pages), “journeys” (user
                journeys end to end), “flows” (each feature’s cases), or a list like
                journeys,flows. Journeys sign in with a test account when a page asks: set
                CODEDNA_QA_EMAIL and CODEDNA_QA_PASSWORD, or save one on the Testing page.
  --header <h>  With test: send a header to your app only, e.g. a preview's protection bypass
                ("x-vercel-protection-bypass: …"). Can be given more than once.
  --github <r>  With test: the report is for the GitHub repo owner/name, so it loads on that
                repo's page in CodeDNA (CI uses this).
  --markdown <f> With test: also save a Markdown summary (for a pull-request comment).
  --changed-from <ref> With test: check only flows affected since the Git base, for example
                origin/main. Writes Markdown to .codedna/pr-summary.md by default.
  --yes         With test: don’t ask before running.
  --timeout <s> With test: longest each check may take, in seconds (default 600).
  --force       With ci: replace the workflow if it is already there.
  --json        With analyze: print the full analysis as JSON.
  --plan        With analyze: print the learning plan (lessons and challenges) as JSON.
  --out <file>  With analyze: save the JSON to a file.
  --port <n>    Port for the local page (default 3737, or the next free one).
  --no-open     Don’t open the browser.

AI helper (optional, off by default): set ANTHROPIC_API_KEY or GEMINI_API_KEY before running
“codedna” to get friendlier explanations, feedback on your own explanations and “ask about this
line” in the page. Each request shows exactly what will be sent and asks first. A Gemini key
is used first; CODEDNA_AI_PROVIDER=gemini|anthropic|ollama picks one, CODEDNA_GEMINI_MODEL or
CODEDNA_AI_MODEL the model (Gemini: gemini-3.6-flash). CODEDNA_AI=off turns it off.

Your code is read on this computer only and nothing is uploaded. Only “codedna test” (and the Test
buttons on the local page) runs anything from your project or acts in your app.`;

interface Options {
  command: 'learn' | 'analyze' | 'qa' | 'ci' | 'export-tests' | 'export-tours';
  /** With no command: test the running app straight away (on unless --no-test). */
  test: boolean;
  url?: string;
  target?: 'local' | 'deployed';
  interact: boolean;
  deep?: boolean;
  ai: boolean;
  only?: string[];
  headers: Record<string, string>;
  github?: { owner: string; repo: string };
  markdown?: string;
  changedFrom?: string;
  force: boolean;
  yes: boolean;
  timeout: number;
  folder?: string;
  json: boolean;
  plan: boolean;
  out?: string;
  port: number;
  open: boolean;
}

/** Parse arguments; returns a message for wrong usage. */
function parse(argv: readonly string[]): Options | string {
  const args = [...argv];
  const options: Options = { command: 'learn', test: true, json: false, plan: false, port: 3737, open: true, interact: false, ai: false, yes: false, timeout: 600, headers: {}, force: false };
  // “test” is the plain name; “qa” stays as the old one.
  if (args[0] === 'test') {
    args.shift();
    options.command = 'qa';
  } else if (args[0] === 'analyze' || args[0] === 'learn' || args[0] === 'qa' || args[0] === 'ci' || args[0] === 'export-tests' || args[0] === 'export-tours') options.command = args.shift() as Options['command'];
  while (args.length) {
    const arg = args.shift()!;
    if (arg === '--json') options.json = true;
    else if (arg === '--plan') options.plan = true;
    else if (arg === '--no-open') options.open = false;
    else if (arg === '--for-real' || arg === '--interact') options.interact = true;
    else if (arg === '--deep') options.deep = true;
    else if (arg === '--no-test') options.test = false;
    else if (arg === '--ai') options.ai = true;
    else if (arg === '--yes' || arg === '-y') options.yes = true;
    else if (arg === '--force') options.force = true;
    else if (arg === '--url' || arg === '--only' || arg === '--timeout' || arg === '--header' || arg === '--github' || arg === '--markdown' || arg === '--changed-from') {
      const value = args.shift();
      const examples: Record<string, string> = {
        '--url': 'codedna test --url http://localhost:3000',
        '--only': 'codedna test --only tests',
        '--timeout': 'codedna test --timeout 300',
        '--header': 'codedna test --header "x-vercel-protection-bypass: abc123"',
        '--github': 'codedna test --github acme/shop',
        '--markdown': 'codedna test --markdown qa.md',
        '--changed-from': 'codedna test --changed-from origin/main',
      };
      if (!value || (arg === '--changed-from' && value.startsWith('-'))) return `“${arg}” needs a value, for example: ${examples[arg]}`;
      if (arg === '--url') {
        const target = qaTargetOf(value);
        if ('problem' in target) return `“--url”: ${target.problem}`;
        options.url = target.url;
        options.target = target.kind;
      } else if (arg === '--only') {
        const ids = value.split(',').map((item) => item.trim()).filter(Boolean);
        if (!ids.length || ids.some((item) => !RUNNERS.some((runner) => runner.id === item))) return `“--only” takes ${RUNNERS.map((runner) => `“${runner.id}”`).join(', ')}, or a list like walk,flows.`;
        options.only = ids;
      } else if (arg === '--header') {
        const match = /^([A-Za-z0-9-]{1,64}):\s*(.{1,500})$/.exec(value);
        if (!match || /^(?:host|cookie|content-length|connection)$/i.test(match[1]!)) return '“--header” takes one header like "x-vercel-protection-bypass: abc123".';
        options.headers[match[1]!.toLowerCase()] = match[2]!.trim();
      } else if (arg === '--github') {
        const match = /^([A-Za-z0-9-]{1,39})\/([A-Za-z0-9._-]{1,100})$/.exec(value);
        if (!match) return '“--github” takes owner/name, like acme/shop.';
        options.github = { owner: match[1]!, repo: match[2]! };
      } else if (arg === '--markdown') options.markdown = value;
      else if (arg === '--changed-from') options.changedFrom = value;
      else {
        const seconds = Number(value);
        if (!Number.isFinite(seconds) || seconds < 10 || seconds > 3600) return '“--timeout” needs a number of seconds between 10 and 3600.';
        options.timeout = seconds;
      }
    }
    else if (arg === '--out' || arg === '--port') {
      const value = args.shift();
      if (!value) return `“${arg}” needs a value, for example: ${arg === '--out' ? 'codedna analyze --out analysis.json' : 'codedna --port 4000'}`;
      if (arg === '--out') options.out = value;
      else {
        const port = Number(value);
        if (!Number.isInteger(port) || port < 1024 || port > 65535) return '“--port” needs a number between 1024 and 65535.';
        options.port = port;
      }
    } else if (arg.startsWith('-')) return `Unknown option “${arg}”. Run “codedna --help” to see what you can do.`;
    else if (options.folder) return 'Give CodeDNA one folder at a time.';
    else options.folder = arg;
  }
  if (options.command === 'learn' && (options.json || options.plan || options.out)) return '“--json”, “--plan” and “--out” go with “codedna analyze”.';
  if (options.command !== 'qa' && options.ai) return '“--ai” goes with “codedna test”. The AI helper on the page turns on by itself when ANTHROPIC_API_KEY or GEMINI_API_KEY is set.';
  if (options.command !== 'qa' && options.command !== 'export-tests' && (options.deep || options.url)) return '“--deep” and “--url” go with “codedna test” or “codedna export-tests”.';
  if (options.command !== 'qa' && (options.interact || options.only || options.yes || options.github || options.markdown || Object.keys(options.headers).length)) return '“--for-real”, “--only”, “--header”, “--github”, “--markdown” and “--yes” go with “codedna test”.';
  if (options.changedFrom && (options.command !== 'qa' || options.ai || options.only?.some((runner) => runner !== 'flows'))) return '“--changed-from” goes with “codedna test” and runs only the affected flows.';
  if (options.command !== 'learn' && !options.test) return '“--no-test” goes with plain “codedna”.';
  if (options.command !== 'ci' && options.force) return '“--force” goes with “codedna ci”.';
  if ((options.command === 'qa' || options.command === 'ci') && (options.json || options.plan)) return '“--json” and “--plan” go with “codedna analyze”.';
  if ((options.command === 'export-tests' || options.command === 'export-tours') && (options.json || options.plan || options.out)) return '“--json”, “--plan” and “--out” go with “codedna analyze”.';
  if (options.ai && !options.interact) return '“--ai” clicks and types in your app, so it needs --for-real.';
  return options;
}

/** Read and analyse a folder, with friendly progress lines. */
async function analyzeFolder(root: string, io: Io, quiet: boolean): Promise<RepoAnalysis | number> {
  const local = await readLocalSnapshot(root);
  if (!local.snapshot.files.length) {
    io.err(`CodeDNA found no TypeScript or JavaScript files in ${root}.`);
    return 1;
  }
  if (!quiet) io.out(`Reading your files… (${local.snapshot.files.length} files)`);
  if (!quiet) io.out('Finding features… Following the logic… Building lessons…');
  const analysis = await runAnalysis(local.snapshot, io.workerUrl ? { workerUrl: io.workerUrl } : {});
  if (!local.complete) {
    analysis.partial = true;
    delete analysis.unreached;
    analysis.limitations.push('This folder is bigger than CodeDNA reads at once; some files were left out.');
  }
  return analysis;
}

/** Ask on the terminal; with no terminal (a script, CI) the answer is no, so nothing runs unasked. */
async function askTerminal(question: string): Promise<boolean> {
  if (!process.stdin.isTTY) return false;
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return /^y(?:es)?$/i.test((await terminal.question(`${question} [y/N] `)).trim());
  } finally {
    terminal.close();
  }
}

async function writeQaMarkdown(root: string, options: Options, io: Io, markdown: string): Promise<void> {
  const file = options.markdown ? resolve(io.cwd, options.markdown) : options.changedFrom ? join(root, '.codedna', 'pr-summary.md') : undefined;
  if (file) {
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, markdown, 'utf8');
  }
  const summary = (io.env ?? process.env).GITHUB_STEP_SUMMARY;
  if (summary) await appendFile(summary, markdown, 'utf8').catch(() => undefined);
}

/** `codedna qa`: show the plan, ask, run the checks, save the report. Exit code 1 when a check failed. */
async function qa(root: string, bundle: RepoBundle, options: Options, io: Io, pr?: { files: number; featureIds: string[] }): Promise<number> {
  const scope = pr ? `CodeDNA matched ${pr.featureIds.length} traced ${pr.featureIds.length === 1 ? 'flow' : 'flows'} to ${pr.files} changed ${pr.files === 1 ? 'file' : 'files'}.` : '';
  if (pr) {
    io.out(scope);
    if (!pr.featureIds.length) {
      await writeQaMarkdown(root, options, io, `# CodeDNA PR checks\n\n${scope}\n\nThere were no affected flows to run.\n`);
      return 0;
    }
  }
  // An address CodeDNA found by itself was never typed by anyone: a full run there always asks.
  let found: string | undefined;
  if (!options.url) {
    found = await findRunningApp(io.fetch);
    if (found) {
      options.url = found;
      options.target = 'local';
      io.out(`Found your app at ${found}.`);
    } else if (options.interact) {
      io.err('“--for-real” needs your app running. Start it (for example “npm run dev”), or add --url with its address.');
      return 2;
    } else io.out('No app running on localhost, so only your own tests can run. Start your app (for example “npm run dev”), or add --url with its address.');
  }
  const only = pr ? ['flows'] : options.only;
  const runners = only ? RUNNERS.filter((runner) => only.includes(runner.id)) : RUNNERS;
  const account = await readAccount(root, io.env ?? process.env);
  // A deployed site is someone's real app: sending it data needs the site's own agreement.
  if (options.interact && options.url && options.target === 'deployed') {
    const owner = await checkOwnership(new URL(options.url).origin, options.headers, io.fetch);
    if (owner !== true) {
      io.err(`Nothing ran. ${owner}`);
      io.err('Without --for-real, CodeDNA can still look at every page and flow of the site without sending anything.');
      return 1;
    }
  }
  let ai: ReturnType<typeof createExploreDecider> | undefined;
  if (options.ai) {
    ai = createExploreDecider(io.env ?? process.env);
    if ('problem' in ai) {
      io.err(`Nothing ran. ${ai.problem}`);
      return 1;
    }
  }
  const outcome = await runQa({
    runners,
    version: VERSION,
    allowHooks: true,
    context: {
      root,
      bundle,
      ...(pr ? { featureIds: pr.featureIds } : {}),
      runId: newRunId(),
      ...(options.url ? { appUrl: options.url, target: options.target ?? 'local' } : {}),
      ...(Object.keys(options.headers).length ? { headers: options.headers } : {}),
      interact: options.interact,
      ...(options.deep ? { deep: true } : {}),
      ...(account ? { account } : {}),
      ...(ai && !('problem' in ai) ? { ai } : {}),
      timeoutMs: options.timeout * 1000,
      log: io.out,
    },
    ...(options.interact && options.url ? { question: `This fills in forms and presses buttons on ${options.url} with test data. Go ahead?` } : {}),
    confirm: async (question) => {
      if (options.yes && !(found && options.interact)) return true;
      const answer = await (io.confirm ?? askTerminal)(question);
      if (!answer && !io.confirm && !process.stdin.isTTY) io.err('Nothing ran: there is no terminal to ask. Add --yes to run without asking.');
      return answer;
    },
  });
  if (outcome.kind === 'nothing') {
    io.err('There is nothing CodeDNA can check here yet:');
    for (const reason of outcome.reasons) io.err(`  • ${reason}`);
    return 1;
  }
  if (outcome.kind === 'declined') {
    io.out('Nothing ran.');
    return 0;
  }
  const path = options.out ? resolve(io.cwd, options.out) : reportPath(root);
  await saveReport(outcome.report, path);
  await pruneRuns(root, 5, outcome.report);
  io.out('');
  io.out(formatReport(outcome.report, bundle));
  io.out('');
  io.out(`Saved to ${path}.`);
  const env = io.env ?? process.env;
  const runUrl = env.GITHUB_SERVER_URL && env.GITHUB_REPOSITORY && env.GITHUB_RUN_ID ? `${env.GITHUB_SERVER_URL}/${env.GITHUB_REPOSITORY}/actions/runs/${env.GITHUB_RUN_ID}` : undefined;
  const markdown = formatMarkdown(outcome.report, bundle, runUrl);
  await writeQaMarkdown(root, options, io, pr ? `# CodeDNA PR checks\n\n${scope}\n\n${markdown}` : markdown);
  io.out('Run “codedna” in this folder to see what broke inside each flow, or load the file on the Testing page.');
  // A run where every check was skipped proved nothing, so it must not pass a CI job.
  if (qaVerdict(qaTotals(outcome.report)) === 'nothing-ran') {
    io.err('Nothing was actually checked: every check was skipped (see the reasons above), so this counts as a failed run.');
    return 1;
  }
  return outcome.report.suites.some((suite) => suite.status === 'failed') ? 1 : 0;
}

/**
 * With plain `codedna`: when the app is running on localhost, test every flow straight away,
 * looking only (pages opened, links followed, nothing sent), so the page fills in green and red.
 */
async function testStraightAway(live: LiveQa, io: Io, ownPort: number): Promise<void> {
  const url = await findRunningApp(io.fetch, [ownPort]);
  if (!url) {
    io.out('Start your app (for example “npm run dev”), then press Test my app on the page.');
    return;
  }
  const problem = await live.start({ url, mode: 'look', kind: 'flows' });
  if (problem) {
    io.out(`Found your app at ${url}, but the test couldn’t start: ${problem}`);
    return;
  }
  io.out(`Found your app at ${url}. Testing every flow, looking only — the page fills in as it goes.`);
  // Say how it went once it ends; the server keeps running either way.
  const timer = setInterval(() => {
    const run = live.status();
    if (run.state === 'running') return;
    clearInterval(timer);
    const broke = run.checks.filter((check) => check.status === 'failed').length;
    const worked = run.checks.filter((check) => check.status === 'passed').length;
    io.out(run.state === 'failed' ? `The test stopped: ${run.error ?? 'something went wrong'}.` : `Test done: ${worked} worked, ${broke} broke.${broke ? ' See what to fix on the page.' : ''}`);
  }, 1000);
  timer.unref?.();
}

/** `codedna ci`: add the GitHub Actions workflow that runs QA after every deploy. */
async function ci(root: string, options: Options, io: Io): Promise<number> {
  const file = join(root, QA_WORKFLOW_PATH);
  try {
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, qaWorkflowYaml(), { encoding: 'utf8', flag: options.force ? 'w' : 'wx' });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
      io.err(`${QA_WORKFLOW_PATH} is already there. Add --force to replace it.`);
      return 1;
    }
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      io.err(`There is no folder at ${root}.`);
      return 1;
    }
    throw error;
  }
  io.out(`Added ${QA_WORKFLOW_PATH}.`);
  io.out('');
  io.out('Commit and push it. From then on GitHub tests every flow of your site:');
  io.out('  • after each successful deploy (Vercel, Netlify and others tell GitHub), with a comment on the pull request,');
  io.out('  • every night, against the address in the repository variable CODEDNA_QA_URL,');
  io.out('  • and by hand, from the Actions tab.');
  io.out('It only looks by default. To also fill in forms with test data, publish /.well-known/codedna.txt');
  io.out('containing “codedna: allow-testing” on a test copy of the site, and set CODEDNA_QA_INTERACT to true.');
  return 0;
}

/** Returns the process exit code: 0 success, 1 failure, 2 wrong usage. For `learn`, the server keeps running. */
export async function main(argv: readonly string[], io: Io): Promise<number> {
  if (argv.includes('--help') || argv.includes('-h') || argv[0] === 'help') {
    io.out(argv.includes('--advanced') ? ADVANCED_HELP : HELP);
    return 0;
  }
  if (argv.includes('--version') || argv.includes('-v')) {
    io.out(VERSION);
    return 0;
  }
  const options = parse(argv);
  if (typeof options === 'string') {
    io.err(options);
    return 2;
  }

  const root = resolve(io.cwd, options.folder ?? '.');
  if (options.command === 'ci') return await ci(root, options, io);
  try {
    const quiet = options.command !== 'learn';
    const analysis = await analyzeFolder(root, io, quiet);
    if (typeof analysis === 'number') return analysis;

    if (options.command === 'analyze') {
      const plan = buildLearningPlan(analysis);
      const text = JSON.stringify(options.plan ? plan : analysis, null, 2);
      if (options.out) {
        await writeFile(resolve(io.cwd, options.out), `${text}\n`, 'utf8');
        io.err(`Saved the ${options.plan ? 'learning plan' : 'analysis'} to ${options.out}.`);
      }
      if (options.json || options.plan) io.out(text);
      else if (!options.out) io.out(formatSummary(basename(root), analysis, plan));
      return 0;
    }

    if (options.command === 'export-tours') {
      const result = await exportCodeTours(root, analysis.features);
      if (!result.created && !result.kept) {
        io.err('CodeDNA found no flows to export as tours.');
        return 1;
      }
      io.out(`Wrote ${result.created} tours to .tours/. Kept ${result.kept} existing tours.`);
      return 0;
    }
    const name = options.github ? `${options.github.owner}/${options.github.repo}` : (analysis.name ?? basename(root));
    // With --github the report carries that repo's id, so it loads on the repo's page in CodeDNA.
    const bundle = buildRepoBundle(options.github ? githubRepoId(options.github.owner, options.github.repo) : `local-${repoKey(name)}`, analysis, 'local', name);
    if (options.command === 'qa') {
      const changed = options.changedFrom ? await changedFiles(root, options.changedFrom) : undefined;
      if (changed && analysis.partial) {
        io.err('CodeDNA could only read part of this project. It couldn’t determine which flows the changes affect.');
        return 1;
      }
      return await qa(root, bundle, options, io, changed ? { files: changed.length, featureIds: affectedFeatures(analysis, changed) } : undefined);
    }
    if (options.command === 'export-tests') {
      const result = await exportPlaywrightSpecs(root, bundle, { ...(options.url ? { appUrl: options.url } : {}), ...(options.deep ? { deep: true } : {}) });
      if (!result.created && !result.kept) {
        io.err('CodeDNA found no flows with a concrete, exportable page and a known starting control.');
        return 1;
      }
      io.out(`Wrote ${result.created} Playwright spec${result.created === 1 ? '' : 's'} to tests/codedna/.`);
      if (result.kept) io.out(`Kept ${result.kept} existing spec${result.kept === 1 ? '' : 's'}.`);
      if (result.omitted) io.out(`Omitted ${result.omitted} flow${result.omitted === 1 ? '' : 's'} without an exportable page or a known starting control.`);
      if (result.fixmes) io.out(`Marked ${result.fixmes} case${result.fixmes === 1 ? '' : 's'} for project-specific setup or assertions.`);
      return 0;
    }
    if (!analysis.supported) io.out(analysis.limitations[0] ?? 'CodeDNA can’t read this project yet.');
    const ui = await (io.loadUi ?? (() => loadWebUi()))();
    const live = io.liveQa ? io.liveQa(root, bundle) : createLiveQa({ root, bundle, version: VERSION });
    const server = await startLocalServer({ bundle, ui, port: options.port, qaReportPath: reportPath(root), qaDir: join(root, '.codedna', 'qa'), qa: live, project: createProjectStore(root, bundle), ai: createAiHelper(bundle, io.env ?? process.env, undefined, { cachePath: join(root, '.codedna', 'ai-cache.json'), reportPath: reportPath(root), root }) });
    io.onServer?.(server);
    const url = `${server.url}/r/${bundle.id}`;
    io.out('');
    io.out(`${bundle.plan.path.length} lesson${bundle.plan.path.length === 1 ? '' : 's'} ready for ${name}.`);
    io.out(`Open ${url}`);
    io.out('Your code stays on this computer. Press Ctrl+C to stop.');
    const aiNow = aiStatusOf(io.env ?? process.env);
    io.out(aiNow.enabled ? `AI helper available (${aiNow.provider}, ${aiNow.model}): the page asks before sending anything.` : 'AI helper is off (set ANTHROPIC_API_KEY or GEMINI_API_KEY to turn it on). Everything else works without it.');
    if (options.open) (io.open ?? openBrowser)(url);
    if (options.test && analysis.supported && bundle.features.length) await testStraightAway(live, io, Number(new URL(server.url).port));
    return 0;
  } catch (error) {
    if (error instanceof CliError) io.err(error.message);
    else if (error instanceof AnalysisWorkerError) io.err(error.code === 'timeout' ? 'Reading this app took too long. Try a smaller folder.' : `CodeDNA couldn’t read this app: ${error.message}`);
    else if ((error as NodeJS.ErrnoException).code === 'ENOENT')
      // A bare word that isn't a folder is most likely a mistyped command.
      io.err(/^[a-z]+$/.test(options.folder ?? '') ? `Unknown command “${options.folder}”. Run “codedna --help” to see what you can do.` : `There is no folder at ${root}.`);
    else if ((error as NodeJS.ErrnoException).code === 'EADDRINUSE') io.err('Every port CodeDNA tried is busy. Try “--port 4000”.');
    else io.err(`Something went wrong: ${(error as Error).message}`);
    return 1;
  }
}
