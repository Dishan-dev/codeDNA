import assert from 'node:assert/strict';
import { execFileSync, fork, spawn } from 'node:child_process';
import { once } from 'node:events';
import { access, cp, mkdir, mkdtemp, readdir, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { createServer as createHttpServer } from 'node:http';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { performance } from 'node:perf_hooks';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL, URL } from 'node:url';

const extension = fileURLToPath(new URL('..', import.meta.url));
const root = join(extension, '..', '..');
const archive = process.argv[2] ? resolve(process.argv[2]) : join(extension, 'dist', 'codedna.vsix');
const parent = await realpath(tmpdir());
const directory = await mkdtemp(join(parent, 'codedna-vsix-'));
const env = { ...process.env, NEXT_TELEMETRY_DISABLED: '1', FORCE_COLOR: '0' };
const children = [];
const timeout = globalThis.AbortSignal.timeout(150_000);
const launchedAt = performance.now();
let phase = 'extract the VSIX';
let appLog = '';
let log = '';
let tutorProvider;

async function get(url) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await globalThis.fetch(url, { headers: { connection: 'close' }, signal: timeout });
    } catch (error) {
      if (attempt === 3 || timeout.aborted || !['ECONNRESET', 'ECONNREFUSED'].includes(error.cause?.code)) throw error;
      await delay(250);
    }
  }
}

try {
  // Put the installed extension outside this workspace so Node cannot find its dependencies here.
  if (process.platform === 'win32') execFileSync('tar.exe', ['-xf', archive, '-C', directory]);
  else execFileSync('unzip', ['-q', archive, '-d', directory]);

  phase = 'check the installed extension and its bundled CLI';
  const installed = join(directory, 'extension');
  const manifest = JSON.parse(await readFile(join(installed, 'package.json'), 'utf8'));
  const expectedVersion = JSON.parse(await readFile(join(extension, 'package.json'), 'utf8')).version;
  assert.equal(manifest.version, expectedVersion);
  assert.equal(manifest.contributes.configuration.properties['codedna.command'].default, '');
  const primary = manifest.contributes.menus['view/title'].filter((entry) => entry.group?.startsWith('navigation'));
  assert.deepEqual(primary.map((entry) => entry.command), ['codedna.testMyApp']);
  await access(join(installed, manifest.main));
  const entry = join(installed, 'dist/cli/dist/cli.js');
  const installer = join(installed, 'dist/cli/node_modules/playwright-core/cli.js');
  await access(join(installed, 'dist/cli/node_modules/events/package.json'));
  assert.match(execFileSync(process.execPath, [installer, '--version'], { cwd: installed, env, timeout: 15_000, encoding: 'utf8' }), /Version \d+\.\d+/);
  phase = 'load the packaged test data generator';
  const inputs = pathToFileURL(join(directory, 'extension/dist/cli/dist/qa/generated-inputs.js')).href;
  const { generatedInputs } = await import(inputs);
  assert.equal((await generatedInputs(1)).email, 'qa+1@example.test');
  const app = join(directory, 'fixture-app');
  await cp(join(root, 'bench/fixtures/clean-navigation'), app, { recursive: true });
  await cp(join(root, 'bench/layout.jsx'), join(app, 'app/layout.jsx'));
  const controlPage = join(app, 'app', 'panel');
  await mkdir(controlPage);
  await writeFile(join(controlPage, 'page.jsx'), `'use client';
export default function Page() {
  return <button onFocus={() => console.log('Focused')} onClick={() => console.log('Opened')}>Open panel</button>;
}
`);
  const web = join(root, 'apps/web');
  await symlink(join(web, 'node_modules'), join(app, 'node_modules'), 'junction');
  const webPackage = JSON.parse(await readFile(join(web, 'package.json'), 'utf8'));
  const dependencies = Object.fromEntries(['next', 'react', 'react-dom'].map((name) => [name, webPackage.dependencies[name]]));
  await writeFile(join(app, 'package.json'), JSON.stringify({ name: 'fixture-app', private: true, dependencies }));

  phase = 'analyze the fixture';
  const json = execFileSync(process.execPath, [entry, 'analyze', app, '--json'], { cwd: app, env, timeout: 15_000, encoding: 'utf8' });
  const { features } = JSON.parse(json);
  const feature = features.find((item) => item.title.includes('Learn about the club'));
  assert.ok(feature, 'The packaged CLI must analyze the App Router fixture.');
  assert.equal(new Set(features.map((item) => item.id)).size, features.length, 'VS Code needs a distinct ID for every test item.');
  const button = features.find((item) => item.page === '/panel' && item.steps[0]?.title === 'You click “Open panel”');
  assert.ok(button && features.some((item) => item.page === '/panel' && item.steps[0]?.title === 'You focus “Open panel”'));

  phase = 'start the fixture';
  const appServer = fork(join(root, 'bench/server.mjs'), [], { cwd: app, env, silent: true, execArgv: [] });
  children.push(appServer);
  const appOutput = (data) => { appLog = (appLog + data.toString()).slice(-3_000); };
  appServer.stdout.on('data', appOutput);
  appServer.stderr.on('data', appOutput);
  const [appPort] = await once(appServer, 'message', { signal: timeout });
  const appUrl = 'http://127.0.0.1:' + appPort;
  const reserved = createServer();
  await new Promise((done) => reserved.listen(0, '127.0.0.1', done));
  const port = reserved.address().port;
  await new Promise((done) => reserved.close(done));

  phase = 'start the packaged CodeDNA map';
  const tutorRequests = [];
  tutorProvider = createHttpServer(async (request, response) => {
    let body = '';
    for await (const chunk of request) body += chunk;
    tutorRequests.push(body);
    response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ message: { content: JSON.stringify({ results: [{ id: 'p1', text: 'You press the button to open the panel.' }] }) } }));
  });
  await new Promise((resolve) => tutorProvider.listen(0, '127.0.0.1', resolve));
  const localEnv = { ...env, CODEDNA_AI: 'on', CODEDNA_AI_PROVIDER: 'ollama', CODEDNA_AI_LIMIT: '10', OLLAMA_HOST: `http://127.0.0.1:${tutorProvider.address().port}` };
  const local = spawn(process.execPath, [entry, app, '--port', String(port), '--no-open', '--no-test'], { cwd: app, env: localEnv, windowsHide: true });
  children.push(local);
  local.stdout.on('data', (data) => { log += data.toString(); });
  local.stderr.on('data', (data) => { log += data.toString(); });
  for (const path of ['/', '/about']) {
    const response = await get(appUrl + path);
    assert.ok(response.ok);
    await response.text();
  }

  let page;
  while (!(page = /\bOpen (http:\/\/(?:localhost|127\.0\.0\.1):\d+\/r\/[\w.-]+)/.exec(log)?.[1])) {
    if (local.exitCode !== null || timeout.aborted) throw new Error('The packaged CodeDNA server did not start.');
    await delay(150);
  }
  phase = 'load the packaged map and stylesheet';
  const home = await get(page);
  assert.equal(home.status, 200);
  const asset = /\/_next\/static\/[^"\\\s]+\.css/.exec(await home.text())?.[0];
  assert.ok(asset && (await get(new URL(asset, page))).ok);
  const base = new URL(page).origin + '/api/local';
  const id = new URL(page).pathname.split('/').at(-1);
  const bundle = await (await get(base + '/bundle/' + id)).json();
  assert.ok(bundle.learningPath?.startHere.length, 'The packaged CLI must supply the graph learning path.');
  assert.equal((await get(page + '/learn')).status, 200);
  phase = 'check the packaged tutor with a local mock provider';
  const session = await (await get(base + '/qa-session/' + id)).json();
  assert.equal(session.deep, true);
  const tutor = () => globalThis.fetch(base + '/ai/' + id, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-codedna-token': session.token, connection: 'close' },
    body: JSON.stringify({ kind: 'explain-step', featureId: button.id, stepId: button.steps[0].id }),
    signal: timeout,
  }).then((response) => response.json());
  const tutorFirst = await tutor();
  assert.equal(tutorFirst.source, 'ai', JSON.stringify(tutorFirst));
  assert.deepEqual(tutorFirst.reference, { file: button.entry.path, line: button.entry.highlightLine });
  assert.equal((await tutor()).source, 'cache');
  assert.equal(tutorRequests.length, 1);
  assert.ok(tutorRequests[0].includes('Open panel') && !tutorRequests[0].includes('console.log'));

  phase = 'start the deeper look-only browser run';
  const endpoint = base + '/qa-run/' + id;
  const started = await globalThis.fetch(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-codedna-token': session.token, connection: 'close' },
    body: JSON.stringify({ url: appUrl, mode: 'look', discoverPages: true, deep: true, featureIds: [feature.id, button.id] }),
    signal: timeout,
  });
  assert.equal(started.status, 202);
  phase = 'read the look-only browser results';
  let status;
  do {
    await delay(200);
    status = await (await get(endpoint)).json();
  } while (status.state === 'running');
  assert.equal(status.state, 'done', JSON.stringify(status));
  assert.equal(status.mode, 'look');
  assert.ok(status.checks.some((check) => check.caseKind === 'reach' && check.status === 'passed'));
  assert.ok(status.checks.some((check) => check.featureId === button.id && check.caseKind === 'reach' && check.status === 'passed'));
  assert.ok(status.checks.some((check) => check.caseKind === 'happy-path' && check.status === 'passed' && check.steps.some((step) => step.kind === 'result' && step.detail?.includes('/about'))));
  assert.ok(status.checks.some((check) => check.caseKind === 'mobile-happy-path' && check.status === 'passed'));
  assert.ok(status.checks.some((check) => check.caseKind === 'deep-link' && check.status === 'passed'));
  const report = JSON.parse(await readFile(join(app, '.codedna/qa-report.json'), 'utf8'));
  assert.equal(report.mode, 'look');
  const accessibility = report.suites.find((suite) => suite.runner === 'accessibility');
  assert.ok(accessibility?.checks.some((check) => check.page === '/about' && check.status !== 'skipped'), JSON.stringify(accessibility));
  assert.ok(accessibility?.checks.some((check) => check.id.startsWith('accessibility:/:phone:') && check.status !== 'skipped'), JSON.stringify(accessibility));

  phase = 'export the fixture’s flow as Playwright tests';
  execFileSync(process.execPath, [entry, 'export-tests', app], { cwd: app, env, timeout: 20_000 });
  const specs = join(app, 'tests', 'codedna');
  const generated = (await readdir(specs)).filter((file) => file.endsWith('.spec.ts'));
  const sources = await Promise.all(generated.map((file) => readFile(join(specs, file), 'utf8')));
  assert.ok(sources.some((source) => source.includes("from '@playwright/test'") && source.includes("getByRole('link'")));
  phase = 'export the fixture’s flow as a CodeTour';
  execFileSync(process.execPath, [entry, 'export-tours', app], { cwd: app, env, timeout: 20_000 });
  const tourDir = join(app, '.tours');
  const files = (await readdir(tourDir)).filter((file) => file.endsWith('.tour'));
  const tours = await Promise.all(files.map(async (file) => JSON.parse(await readFile(join(tourDir, file), 'utf8'))));
  assert.equal(tours.find((tour) => tour.title === feature.title)?.steps[0]?.file, feature.entry.path);
  console.log('Verified the packaged tutor, CLI, mobile navigation, accessibility, and both exports in ' + ((performance.now() - launchedAt) / 1000).toFixed(1) + ' seconds.');
} catch (error) {
  throw new Error('Could not ' + phase + '.\n' + appLog + '\n' + log.slice(-3_000), { cause: error });
} finally {
  if (tutorProvider?.listening) {
    tutorProvider.closeAllConnections();
    await new Promise((resolve) => tutorProvider.close(resolve));
  }
  for (const child of children.reverse()) {
    if (child.exitCode !== null || child.signalCode !== null) continue;
    const stopped = once(child, 'exit').catch(() => undefined);
    child.kill();
    await Promise.race([stopped, delay(2500, undefined, { ref: false })]);
  }
  const resolved = await realpath(directory);
  const within = relative(parent, resolved);
  if (within && !isAbsolute(within) && !within.startsWith('..' + sep) && /^codedna-vsix-/.test(within)) {
    await rm(resolved, { recursive: true, force: true, maxRetries: 3 });
  }
}
