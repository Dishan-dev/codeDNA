// Downloads the golden repos (repos.json) at their pinned commits into .golden-repos/, which git
// ignores. Each is a GitHub source tarball, unpacked with the system tar. Safe to run again: a
// repo already there is skipped.
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const here = dirname(fileURLToPath(import.meta.url));
const listFile = join(here, '..', 'golden-repos', 'repos.json');
const target = join(here, '..', '.golden-repos');
const { repos } = JSON.parse(await readFile(listFile, 'utf8'));
await mkdir(target, { recursive: true });

for (const { name, repo, commit } of repos) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo) || !/^[0-9a-f]{40}$/.test(commit) || !/^[\w.-]+$/.test(name)) throw new Error(`Bad entry in repos.json: ${name}`);
  const folder = join(target, `${name}@${commit.slice(0, 12)}`);
  if (existsSync(folder)) {
    console.log(`have ${name}`);
    continue;
  }
  const response = await fetch(`https://codeload.github.com/${repo}/tar.gz/${commit}`);
  if (!response.ok) throw new Error(`${repo}@${commit}: GitHub answered ${response.status}`);
  const archive = join(target, `${name}.tar.gz`);
  await writeFile(archive, Buffer.from(await response.arrayBuffer()));
  const unpack = `${folder}.unpacking`;
  await rm(unpack, { recursive: true, force: true });
  await mkdir(unpack, { recursive: true });
  // Relative paths from inside the folder: GNU tar reads "C:" in a path as a remote host.
  await promisify(execFile)('tar', ['-xzf', `../${name}.tar.gz`, '--strip-components=1'], { cwd: unpack });
  await rename(unpack, folder);
  await rm(archive, { force: true });
  console.log(`got  ${name} (${repo}@${commit.slice(0, 7)})`);
}
