import { createHash } from 'node:crypto';
import { lstat, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Feature } from '@codedna/shared';

// Descriptions can contain labels from the repository. Keep them as text in the tour reader.
const plainMarkdown = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/[\\`*_{}[\]()#!|]/g, '\\$&').replace(/\s+/g, ' ').trim();

export async function exportCodeTours(root: string, features: readonly Feature[]): Promise<{ created: number; kept: number }> {
  const folder = join(root, '.tours');
  if (!features.length) return { created: 0, kept: 0 };
  await mkdir(folder, { recursive: true });
  if (!(await lstat(folder)).isDirectory()) throw new Error('CodeDNA needs a real .tours folder in this project.');
  let created = 0;
  let kept = 0;
  for (const feature of features) {
    const id = createHash('sha256').update(feature.id).digest('hex').slice(0, 16);
    const stem = feature.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 56);
    const tour = {
      title: feature.title,
      steps: feature.steps.length ? feature.steps.map((step) => ({
        title: step.title,
        description: plainMarkdown(step.unknownReason ?? step.plain) || plainMarkdown(step.title),
        file: step.code.path,
        line: step.code.highlightLine,
      })) : [{ description: plainMarkdown(feature.title), file: feature.entry.path, line: feature.entry.highlightLine }],
    };
    try {
      await writeFile(join(folder, `${stem || 'flow'}-${id}.tour`), `${JSON.stringify(tour, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' });
      created++;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      kept++;
    }
  }
  return { created, kept };
}
