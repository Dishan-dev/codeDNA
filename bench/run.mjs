import { execFile, fork } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, readdir, symlink, writeFile } from 'node:fs/promises';
import { once } from 'node:events';
import { join } from 'node:path';
import { parseArgs, promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { exercised, featureRefs, observations, regressions, score } from './score.mjs';

const runProcess = promisify(execFile);
const bench = fileURLToPath(new URL('.', import.meta.url));
const cli = join(bench, '../apps/cli/dist/cli.js');
const web = join(bench, '../apps/web');
const readJson = async (file) => JSON.parse(await readFile(file, 'utf8'));
const env = { ...process.env, NEXT_TELEMETRY_DISABLED: '1', NO_COLOR: '1', FORCE_COLOR: '0' };
for (const key of ['GITHUB_STEP_SUMMARY', 'CODEDNA_QA_EMAIL', 'CODEDNA_QA_PASSWORD']) delete env[key];

async function codedna(args, root, canFindBugs = false) {
  try {
    return (await runProcess(process.execPath, [cli, ...args], { cwd: root, env, timeout: 150_000, maxBuffer: 8 * 1024 * 1024, windowsHide: true })).stdout;
  } catch (error) {
    if (canFindBugs && error.code === 1) return error.stdout;
    throw new Error(`codedna ${args[0]} could not finish.\n${error.stderr || error.message}`);
  }
}

async function prepareFixture(source, root, name, dependencies) {
  await cp(source, root, { recursive: true });
  await cp(join(bench, 'layout.jsx'), join(root, 'app/layout.jsx'));
  await symlink(join(web, 'node_modules'), join(root, 'node_modules'), 'junction');
  await writeFile(join(root, 'package.json'), JSON.stringify({ name, private: true, dependencies }));
}

async function warmRoutes(root, url) {
  const app = join(root, 'app');
  const files = await readdir(app, { recursive: true, withFileTypes: true });
  for (const file of files) {
    const route = /^(page|route)\.jsx?$/.exec(file.name)?.[1];
    if (!file.isFile() || !route) continue;
    const path = file.parentPath.slice(app.length).replaceAll('\\', '/') || '/';
    const response = await fetch(`${url}${path}`, { signal: AbortSignal.timeout(60_000), redirect: 'manual' });
    await response.text();
    if (response.status >= 500 || (route === 'page' && response.status === 404)) throw new Error(`The fixture route ${path} returned ${response.status} while starting.`);
  }
}

async function inFixture(root, run) {
  const child = fork(join(bench, 'server.mjs'), [], { cwd: root, env, silent: true, execArgv: [] });
  const output = [];
  child.stdout.on('data', (chunk) => output.push(chunk.toString()));
  child.stderr.on('data', (chunk) => output.push(chunk.toString()));
  const exited = once(child, 'exit');
  try {
    const port = await Promise.race([
      once(child, 'message', { signal: AbortSignal.timeout(60_000) }).then(([value]) => value),
      exited.then(([code]) => { throw new Error(`Next.js exited with code ${code}.`); }),
    ]);
    if (!Number.isInteger(port) || port < 1) throw new Error('Next.js did not provide a port.');
    const url = `http://127.0.0.1:${port}`;
    await warmRoutes(root, url);
    return await run(url);
  } catch (error) {
    throw new Error(`${error.message}\n${output.join('').slice(-4000)}`);
  } finally {
    if (child.connected) child.disconnect();
    if (child.exitCode === null && child.signalCode === null) {
      const kill = setTimeout(() => child.kill('SIGKILL'), 3000);
      await exited.finally(() => clearTimeout(kill));
    }
    await writeFile(join(root, 'server.log'), output.join(''));
  }
}

async function measure(root, name, manifest, repeat) {
  const features = featureRefs(JSON.parse(await codedna(['analyze', root, '--json'], root)));
  return inFixture(root, async (url) => {
    const result = {};
    for (const mode of ['look', 'full']) {
      const trials = [];
      const durationsMs = [];
      for (let trial = 1; trial <= repeat; trial++) {
        const out = join(root, `${mode}-${trial}.json`);
        const args = ['test', root, '--url', url, '--only', 'walk,journeys,flows', '--timeout', '90', '--yes', '--out', out];
        const start = performance.now();
        const log = await codedna(mode === 'full' ? [...args, '--for-real'] : args, root, true);
        durationsMs.push(Math.round(performance.now() - start));
        await writeFile(join(root, `${mode}-${trial}.log`), log);
        const report = await readJson(out).catch(() => { throw new Error(`CodeDNA produced no QA report.\n${log}`); });
        if (report.mode !== mode || report.appUrl !== url || !Array.isArray(report.suites)) throw new Error('The QA report does not match the run.');
        const broken = report.suites.flatMap((suite) => suite.checks).find((check) => /:(?:error|reach-app)$/.test(check.id) || /ran out of time/i.test(check.detail ?? ''));
        if (broken) throw new Error(`${broken.title}. ${broken.detail}`);
        const trialChecks = observations(report, features);
        if (![...trialChecks.values()].some((check) => check.status !== 'skipped') || !exercised(manifest.exercise, mode, trialChecks)) {
          throw new Error(`${mode} run ${trial} did not exercise the fixture.`);
        }
        trials.push(trialChecks);
      }
      const measured = { ...score(manifest.expected, trials), durationsMs };
      result[`${name}/${mode}`] = measured;
      const { confirmed, missed, falseAlarms, otherFailures, flaky, warnings } = measured;
      console.log(`${name} ${mode.padEnd(4)}  ${confirmed.length} found, ${missed.length} missed, ${falseAlarms.length} false alarms, ${otherFailures.length} other failures, ${flaky.length} flaky, ${warnings.length} warnings (${(durationsMs.reduce((sum, ms) => sum + ms, 0) / 1000).toFixed(1)} s)`);
    }
    return result;
  });
}

const { values } = parseArgs({ options: { runs: { type: 'string', default: '3' }, check: { type: 'boolean' } } });
const repeat = Number(values.runs);
if (!Number.isInteger(repeat) || repeat < 1) throw new Error('--runs needs a positive whole number.');
const baseline = values.check ? await readJson(join(bench, 'baseline.json')) : undefined;
if (baseline && baseline.runs !== repeat) throw new Error(`Use --runs ${baseline.runs} to compare against the baseline.`);

const work = join(bench, '.runs');
await mkdir(work, { recursive: true });
const runDir = await mkdtemp(join(work, 'run-'));
console.log(`Benchmark reports will be saved in ${runDir}`);
const webPackage = await readJson(join(web, 'package.json'));
const dependencies = Object.fromEntries(['next', 'react', 'react-dom'].map((name) => [name, webPackage.dependencies[name]]));
const fixturePath = join(bench, 'fixtures');
const fixtures = (await readdir(fixturePath, { withFileTypes: true })).filter((file) => file.isDirectory()).map((file) => file.name).sort();
const results = {};
const started = performance.now();
for (const name of fixtures) {
  const source = join(fixturePath, name);
  const manifest = await readJson(join(source, 'bench.json'));
  const root = join(runDir, name);
  await prepareFixture(source, root, name, dependencies);
  try {
    Object.assign(results, await measure(root, name, manifest, repeat));
  } catch (error) {
    throw new Error(`${name} could not be measured. ${error.message}`);
  }
}

const totalMs = Math.round(performance.now() - started);
for (const mode of ['look', 'full']) {
  const rows = Object.entries(results).filter(([name]) => name.endsWith(`/${mode}`)).map(([, row]) => row);
  const counts = ['confirmed', 'missed', 'falseAlarms', 'flaky', 'warnings'].map((key) => rows.reduce((sum, row) => sum + row[key].length, 0));
  console.log(`${mode} total  ${counts[0]} true positives, ${counts[1]} missed bugs, ${counts[2]} false alarms, ${counts[3]} flaky, ${counts[4]} warnings`);
}
console.log(`Total benchmark time ${(totalMs / 1000).toFixed(1)} s`);
await writeFile(join(runDir, 'summary.json'), `${JSON.stringify({ runs: repeat, totalMs, results }, null, 2)}\n`);
if (baseline) {
  const problems = regressions(baseline.results, results);
  if (problems.length) {
    console.error(`Benchmark regressed\n${problems.map((problem) => `- ${problem}`).join('\n')}`);
    process.exitCode = 1;
  }
}
