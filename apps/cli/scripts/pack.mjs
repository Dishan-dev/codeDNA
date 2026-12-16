#!/usr/bin/env node
/**
 * Builds the publishable `codedna` npm package from the workspace, then packs it.
 *
 * The workspace's apps/cli stays private (it depends on workspace:* packages). This script makes
 * a separate, self-contained package in apps/cli/.release/package:
 *
 *   package.json          public manifest: pinned third-party dependencies only
 *   dist/                 the compiled CLI (.js only)
 *   web/                  the built learning app (Next.js production build, no cache)
 *   node_modules/@codedna/{core,github,node,shared}
 *                         the engine packages, shipped inside the tarball (bundleDependencies),
 *                         so nothing but `codedna` itself is published
 *
 * Then it packs that folder with `pnpm pack` into apps/cli/.release/ and checks the tarball for
 * things that must never ship (env files, source maps, caches, this machine's paths, tokens).
 *
 * Usage: node apps/cli/scripts/pack.mjs [--skip-build] [--for-vscode]
 */
import { execFileSync, execSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';
import { fileURLToPath, pathToFileURL, URL } from 'node:url';

const cliDir = fileURLToPath(new URL('..', import.meta.url));
const root = join(cliDir, '..', '..');
const webDir = join(root, 'apps', 'web');
const releaseDir = join(cliDir, '.release');
const vscode = process.argv.includes('--for-vscode');
const stage = vscode ? join(root, 'apps', 'vscode', 'dist', 'cli') : join(releaseDir, 'package');
const webBuild = join(webDir, vscode ? '.next-vscode' : '.next');
const ENGINE = ['shared', 'core', 'node', 'github'];
const skipBuild = process.argv.includes('--skip-build');
const isWindows = process.platform === 'win32';

const log = (text) => process.stdout.write(`${text}\n`);
const fail = (text) => {
  process.stderr.write(`pack: ${text}\n`);
  process.exit(1);
};
// Windows starts pnpm through its .cmd shim, which needs a shell: pass one quoted command line there.
const quote = (arg) => (/^[\w./:=@-]+$/.test(arg) ? arg : `"${arg.replaceAll('"', '\\"')}"`);
const run = (command, args, options = {}) =>
  isWindows ? execSync([command, ...args].map(quote).join(' '), { stdio: 'inherit', ...options }) : execFileSync(command, args, { stdio: 'inherit', ...options });
const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));
function clean(path) {
  if (!existsSync(path)) return;
  const target = relative(realpathSync(root), realpathSync(path));
  if (!target || target === '..' || target.startsWith(`..${sep}`) || isAbsolute(target)) fail('A build folder points outside the workspace.');
  rmSync(path, { recursive: true, force: true });
}

// 1. Clean builds: stale files in dist/ or an old web build must never ship.
if (!skipBuild) {
  // Extension packaging uses its own Next.js build and can share the compiled development CLI.
  if (!vscode) {
    for (const name of ENGINE) clean(join(root, 'packages', name, 'dist'));
    clean(join(cliDir, 'dist'));
  }
  clean(webBuild);
  log('Building the CLI and the engine packages…');
  run('pnpm', ['turbo', 'run', 'build', '--force', '--filter=codedna...', '--filter=@codedna/github', '--filter=@codedna/learn-ui'], { cwd: root });
  log('Building the learning app (production, developer mode off)…');
  // Not through turbo: its cache doesn't know about CODEDNA_DEVELOPER_MODE.
  const env = { ...process.env, CODEDNA_DEVELOPER_MODE: 'off', CODEDNA_HOSTED_TESTING_DEVELOPMENT: 'off', NODE_ENV: 'production' };
  if (vscode) env.CODEDNA_DIST_DIR = '.next-vscode';
  else delete env.CODEDNA_DIST_DIR;
  delete env.VERCEL;
  const nextEnv = join(webDir, 'next-env.d.ts');
  const original = existsSync(nextEnv) ? readFileSync(nextEnv, 'utf8') : undefined;
  try {
    run('pnpm', ['run', 'build'], { cwd: webDir, env });
  } finally {
    // Next writes a reference to the build's route types. Preserve the workspace's normal reference.
    if (original && existsSync(nextEnv)) {
      const expected = original.replace(/<reference path="\.\/[\w.-]+\/types\/routes\.d\.ts"/, `<reference path="./${relative(webDir, webBuild)}/types/routes.d.ts"`);
      const actual = readFileSync(nextEnv, 'utf8');
      if (actual !== original && actual.replaceAll('\r\n', '\n') === expected.replaceAll('\r\n', '\n')) writeFileSync(nextEnv, original);
    }
  }
}
if (!existsSync(join(webBuild, 'BUILD_ID'))) fail(`${relative(root, webBuild)} is missing. Run without --skip-build.`);
for (const name of ENGINE) if (!existsSync(join(root, 'packages', name, 'dist', 'index.js'))) fail(`packages/${name}/dist is missing: run without --skip-build.`);

// 2. The manifest: every third-party package the CLI, the engine and the web server load at runtime.
const cli = readJson(join(cliDir, 'package.json'));
const web = readJson(join(webDir, 'package.json'));
const dependencies = {};
const add = (deps = {}, from) => {
  for (const [name, version] of Object.entries(deps)) {
    if (name.startsWith('@codedna/')) continue;
    if (version.startsWith('workspace:')) fail(`${from} depends on ${name}@${version}`);
    if (dependencies[name] && dependencies[name] !== version) fail(`${name} is ${dependencies[name]} in one package and ${version} in ${from}: pin one version.`);
    dependencies[name] = version;
  }
};
add(cli.dependencies, 'apps/cli');
for (const name of ENGINE) add(readJson(join(root, 'packages', name, 'package.json')).dependencies, `packages/${name}`);
// The web server needs only Next.js and React at runtime; everything else is compiled into .next.
for (const name of ['next', 'react', 'react-dom']) add({ [name]: web.dependencies[name] }, 'apps/web');
const bundled = ENGINE.map((name) => `@codedna/${name}`);
const manifest = {
  // npm refuses “codedna” as too close to “code-dna”; the command it installs is still `codedna`.
  name: 'codedna-cli',
  version: cli.version,
  description: cli.description,
  keywords: ['nextjs', 'react', 'learning', 'code-analysis', 'qa', 'playwright', 'cli'],
  homepage: 'https://github.com/Dishan-dev/codeDNA#readme',
  bugs: { url: 'https://github.com/Dishan-dev/codeDNA/issues' },
  repository: { type: 'git', url: 'git+https://github.com/Dishan-dev/codeDNA.git', directory: 'apps/cli' },
  ...(cli.license ? { license: cli.license } : {}),
  type: 'module',
  bin: { codedna: './dist/cli.js' },
  engines: readJson(join(root, 'package.json')).engines,
  files: ['dist', 'web', 'README.md', ...(existsSync(join(root, 'LICENSE')) ? ['LICENSE'] : [])],
  // Listed in dependencies too, as npm requires; the copies inside the tarball are used.
  dependencies: { ...Object.fromEntries(bundled.map((name) => [name, cli.version])), ...Object.fromEntries(Object.entries(dependencies).sort()) },
  bundleDependencies: bundled,
};

// 3. Stage the package.
clean(stage);
mkdirSync(stage, { recursive: true });
const onlyJs = (source) => statSync(source).isDirectory() || (source.endsWith('.js') && !source.endsWith('.test.js'));
cpSync(join(cliDir, 'dist'), join(stage, 'dist'), { recursive: true, filter: onlyJs });
for (const name of ENGINE) {
  const from = join(root, 'packages', name);
  const to = join(stage, 'node_modules', '@codedna', name);
  const source = readJson(join(from, 'package.json'));
  cpSync(join(from, 'dist'), join(to, 'dist'), { recursive: true, filter: onlyJs });
  const exports = JSON.parse(JSON.stringify(source.exports).replace(/"types":"[^"]*",?/g, ''));
  writeFileSync(join(to, 'package.json'), `${JSON.stringify({ name: source.name, version: cli.version, private: true, type: source.type, exports }, null, 2)}\n`);
}
// The web app: its production build without the build cache, traces or type stubs.
const SKIP_NEXT = new Set(['cache', 'trace', 'types', 'diagnostics']);
cpSync(webBuild, join(stage, 'web', '.next'), {
  recursive: true,
  filter: (source) => {
    const rel = relative(webBuild, source);
    if (!rel) return true;
    const first = rel.split(sep)[0];
    return !SKIP_NEXT.has(first) && !source.endsWith('.nft.json') && !source.endsWith('.map');
  },
});
// Next reads required-server-files.json at runtime; it records where the app was built. Those
// paths only matter while building, so they ship as "." instead of this machine's folders.
const serverFiles = join(stage, 'web', '.next', 'required-server-files.json');
const required = readJson(serverFiles);
required.appDir = '.';
if (required.config) required.config.distDir = '.next';
if (required.config?.outputFileTracingRoot) required.config.outputFileTracingRoot = '.';
if (required.config?.turbopack?.root) required.config.turbopack.root = '.';
writeFileSync(serverFiles, JSON.stringify(required));
// Next also writes each source file's absolute path into its server files: in module ids, error
// messages and client-reference keys. Rewrite this checkout's folder to a neutral "/codedna",
// the same way in every file, so the ids still match one another and no path from this machine
// ships. (Escaped form first: JSON and JS strings double the backslashes.)
const rootForms = [root.replaceAll('\\', '\\\\'), root.replaceAll('\\', '/'), root].filter((form, index, all) => all.indexOf(form) === index);
const listFiles = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? listFiles(join(dir, entry.name)) : [join(dir, entry.name)]));
let neutralised = 0;
for (const file of listFiles(join(stage, 'web', '.next'))) {
  if (!/\.(js|cjs|mjs|json|html|rsc|body|meta|txt)$/.test(file)) continue;
  const text = readFileSync(file, 'utf8');
  const next = rootForms.reduce((value, form) => value.split(form).join('/codedna'), text);
  if (next !== text) {
    writeFileSync(file, next);
    neutralised += 1;
  }
}
log(`Build paths: this checkout's folder rewritten to /codedna in ${neutralised} file(s).`);
cpSync(join(webDir, 'public'), join(stage, 'web', 'public'), { recursive: true });
cpSync(join(webDir, 'next.config.mjs'), join(stage, 'web', 'next.config.mjs'));
writeFileSync(join(stage, 'web', 'package.json'), `${JSON.stringify({ name: '@codedna/web', version: cli.version, private: true }, null, 2)}\n`);
cpSync(join(cliDir, 'README.md'), join(stage, 'README.md'));
if (existsSync(join(root, 'LICENSE'))) cpSync(join(root, 'LICENSE'), join(stage, 'LICENSE'));
writeFileSync(join(stage, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`);

/** The extension ships a complete Node resolution tree. Resolve each dependency as installed by pnpm. */
function bundleRuntime() {
  const seen = new Map();
  const copy = (name, from) => {
    if (name.startsWith('@codedna/')) return;
    const lookup = createRequire(join(from, 'package.json'));
    // A dependency such as graphology's `events` can share a name with a Node built-in.
    // Ask for lookup paths for its manifest so Node resolves it as a package.
    const manifestPath = lookup.resolve.paths(`${name}/package.json`)?.map((folder) => join(folder, name, 'package.json')).find(existsSync);
    if (!manifestPath) fail(`The runtime dependency ${name} is missing. Install the workspace dependencies and try again.`);
    const source = dirname(realpathSync(manifestPath));
    const pkg = readJson(join(source, 'package.json'));
    const previous = seen.get(name);
    if (previous) {
      if (previous !== pkg.version) fail(`The runtime uses two versions of ${name}. Use one version before packaging the extension.`);
      return;
    }
    seen.set(name, pkg.version);
    cpSync(source, join(stage, 'node_modules', name), {
      recursive: true,
      filter: (path) => {
        const parts = relative(source, path).split(sep);
        return !parts.some((part) => /^(?:node_modules|\.git|examples|fixtures|tests?|__tests__|\.env(?:\..*)?)$/.test(part)) && !/\.map$|\.tsbuildinfo$/.test(path);
      },
    });
    for (const dependency of Object.keys(pkg.dependencies ?? {})) copy(dependency, source);
  };
  for (const name of Object.keys(cli.dependencies)) copy(name, cliDir);
  for (const name of ['next', 'react', 'react-dom']) copy(name, webDir);
  for (const name of ENGINE) {
    const from = join(root, 'packages', name);
    for (const dependency of Object.keys(readJson(join(from, 'package.json')).dependencies ?? {})) copy(dependency, from);
  }
}

// 4. Pack.
if (vscode) bundleRuntime();
else log('Packing…');
// pnpm packs bundleDependencies only with the hoisted layout; the staged folder is plain files, so
// this changes nothing but the check.
const tarball = `${manifest.name}-${manifest.version}.tgz`;
const tarPath = join(releaseDir, tarball);
if (!vscode) {
  run('pnpm', ['pack', '--config.node-linker=hoisted', '--pack-destination', releaseDir], { cwd: stage });
  if (!existsSync(tarPath)) fail(`pnpm pack did not create ${tarball}.`);
}

// 5. Check what's inside.
const listing = vscode ? listFiles(stage).map((path) => `package/${relative(stage, path).split(sep).join('/')}`) : execFileSync('tar', ['-tzf', tarball], { cwd: releaseDir, encoding: 'utf8' })
  .split('\n')
  .map((line) => line.trim())
  .filter(Boolean);
const FORBIDDEN = [/(^|\/)\.env/, /\.map$/, /\.tsbuildinfo$/, /(^|\/)\.next\/cache\//, /\.nft\.json$/, /(^|\/)src\/.*\.tsx?$/, /\.test\.js$/, /(^|\/)\.codedna\//, /(^|\/)fixtures\//];
const bad = listing.filter((path) => (!vscode || !/^package\/node_modules\/(?!@codedna\/)/.test(path)) && FORBIDDEN.some((pattern) => pattern.test(path)));
if (bad.length) fail(`the tarball has files that must not ship:\n  ${bad.slice(0, 20).join('\n  ')}`);
for (const name of bundled) if (!listing.some((path) => path.startsWith(`package/node_modules/${name}/dist/index.js`))) fail(`${name} isn't inside the tarball (bundleDependencies didn't pack).`);
for (const needed of ['package/dist/cli.js', 'package/web/.next/BUILD_ID', 'package/web/next.config.mjs', 'package/web/.next/required-server-files.json', 'package/web/public/starters/index.json', 'package/node_modules/@codedna/node/dist/worker.js']) if (!listing.includes(needed)) fail(`${needed} is missing from the tarball.`);

// No secrets and no paths from this machine in any packed file. Secret values are compared, never printed.
const secrets = [];
const envFile = join(webDir, '.env.local');
if (existsSync(envFile)) {
  const geminiModule = join(stage, 'node_modules', '@codedna', 'node', 'dist', 'gemini.js');
  const { GEMINI_DEFAULT_MODEL, HOSTED_GEMINI_DEFAULT_MODEL } = await import(pathToFileURL(geminiModule).href);
  const shippedGeminiModels = new Set([GEMINI_DEFAULT_MODEL, HOSTED_GEMINI_DEFAULT_MODEL]);
  for (const line of readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const match = /^\s*([A-Z0-9_]+)\s*=\s*(.+?)\s*$/.exec(line);
    const value = match?.[2]?.replace(/^["']|["']$/g, '');
    // Both shipped defaults are public model identifiers.
    if (match?.[1] === 'CODEDNA_GEMINI_MODEL' && shippedGeminiModels.has(value)) continue;
    if (value && value.length >= 8) secrets.push(value);
  }
}
for (const name of ['GITHUB_TOKEN', 'ANTHROPIC_API_KEY', 'GEMINI_API_KEY', 'GOOGLE_API_KEY', 'CODEDNA_GITHUB_APP_PRIVATE_KEY', 'NPM_TOKEN']) if ((process.env[name] ?? '').length >= 8) secrets.push(process.env[name]);
const machinePaths = [root, root.replaceAll('\\', '/'), root.replaceAll('\\', '\\\\'), process.env.USERPROFILE, process.env.HOME].filter((path) => path && path.length > 3);
const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? walk(join(dir, entry.name)) : [join(dir, entry.name)]));
let secretHits = 0;
const pathHits = [];
for (const file of walk(stage)) {
  const text = readFileSync(file, 'latin1');
  if (secrets.some((secret) => text.includes(secret))) secretHits++;
  if (machinePaths.some((path) => text.includes(path))) pathHits.push(relative(stage, file));
}
if (secretHits) fail(`${secretHits} packed file(s) contain a secret value from .env.local or the environment.`);
if (pathHits.length) fail(`packed files mention this machine's paths:\n  ${pathHits.slice(0, 20).join('\n  ')}`);

if (vscode) {
  for (const name of ['next', 'react', 'playwright-core', 'typescript']) {
    if (!existsSync(join(stage, 'node_modules', name, 'package.json'))) fail(`The VS Code runtime is missing ${name}.`);
  }
  if (!listing.includes('package/node_modules/playwright-core/cli.js')) fail('The VS Code runtime is missing the Chromium installer.');
  log(`Bundled the VS Code CLI and learning app into ${relative(root, stage)}.`);
  process.exit(0);
}

const size = statSync(tarPath).size;
log(`\nPacked ${relative(root, tarPath)}: ${(size / 1024 / 1024).toFixed(1)} MB, ${listing.length} files.`);
log(`Checked: no env files, source maps, caches, tests or fixtures; ${secrets.length} secret value(s) and this machine's paths not found in any file.`);
log(`Dependencies: ${Object.keys(dependencies).sort().join(', ')}`);
writeFileSync(join(releaseDir, 'contents.txt'), `${listing.join('\n')}\n`);
log(`File list: ${relative(root, join(releaseDir, 'contents.txt'))}`);
