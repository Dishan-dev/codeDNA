import type { CodeRef, Feature, ImportEdge, PageRoute } from '@codedna/shared';
import { describe, expect, it } from 'vitest';
import { buildLearningPath } from './path.js';

const ref = (path: string): CodeRef => ({ path, startLine: 1, endLine: 1, highlightLine: 1 });
const edge = (from: string, target: string): ImportEdge =>
  ({ id: from + '→' + target, from, target, specifier: target, kind: 'static', line: 1, confidence: 'resolved' });

function flow(id: string, entry: string, chain: string[], difficulty: Feature['difficulty'] = 1): Feature {
  return {
    id, key: id, contentHash: id, title: id, entry: ref(entry), entryKind: 'event-handler',
    steps: chain.map((path, index) => ({
      id: id + '-' + index, title: 'Read the next file', plain: 'Read the next file',
      code: ref(path), stage: 'server', concepts: [], confidence: 'resolved', depth: index,
    })),
    branches: [], effects: [], difficulty, partial: false,
  };
}

const fixture = (paths: string[], imports: ImportEdge[] = [], features: Feature[] = [], routes: PageRoute[] = []) => ({
  files: paths.map((path) => ({ path, language: 'ts' as const, lines: 1 })), imports, features, routes,
});

describe('the graph-based learning path', () => {
  it('uses transitions from traced flows as well as imports', () => {
    const app = 'app/page.tsx';
    const action = 'app/actions.ts';
    const store = 'lib/notes.ts';
    const path = buildLearningPath(fixture([app, action, store], [edge(action, store)], [flow('Save note', app, [action])]));
    expect(path.fileOrder).toEqual([store, action, app]);
    expect(path.startHere).toEqual([store, action, app]);
  });

  it('excludes support files from the first five reading suggestions', () => {
    const code = ['app/page.tsx', 'app/layout.tsx', 'lib/notes.ts', 'lib/account.ts', 'lib/db.ts', 'components/form.tsx'];
    const excluded = ['types/db.d.ts', 'next.config.mjs', 'src/notes.test.ts', 'app/generated/query.ts', 'app/types.ts', 'lib/client.generated.ts', 'tsconfig.json'];
    const imports = code.flatMap((file) => excluded.map((target) => edge(file, target)));
    imports.push(edge('app/page.tsx', 'lib/notes.ts'), edge('components/form.tsx', 'lib/notes.ts'));
    const path = buildLearningPath(fixture([...code, ...excluded], imports));
    expect(path.startHere).toHaveLength(5);
    expect(path.startHere[0]).toBe('lib/notes.ts');
    expect(path.startHere.every((file) => code.includes(file))).toBe(true);
    expect(path.fileOrder).toHaveLength(code.length + excluded.length);
  });

  it('keeps cycles together, with dependencies before their callers and stable ties', () => {
    const a = 'a.ts';
    const b = 'b.ts';
    const foundation = 'foundation.ts';
    const caller = 'caller.ts';
    const { fileOrder } = buildLearningPath(fixture([b, caller, foundation, a], [edge(a, b), edge(b, a), edge(b, foundation), edge(caller, a)]));
    expect(fileOrder[0]).toBe(foundation);
    expect(new Set(fileOrder.slice(1, 3))).toEqual(new Set([a, b]));
    expect(fileOrder[3]).toBe(caller);
    expect(buildLearningPath(fixture(['z.ts', 'b.ts', 'a.ts'])).fileOrder).toEqual(['a.ts', 'b.ts', 'z.ts']);
  });

  it('groups related files, names their parts from routes and folders, and is independent of input order', () => {
    const groups = ['billing', 'reports', 'support'].map((folder) => ['page.ts', 'form.ts', 'store.ts'].map((file) => 'app/' + folder + '/' + file));
    const orphan = 'app/billing/format.ts';
    const paths = [...groups.flat(), orphan];
    const imports = groups.flatMap(([a, b, c]) => [edge(a!, b!), edge(b!, c!), edge(c!, a!)]);
    const routes = groups.map(([file], index): PageRoute => ({
      id: String(index), file: file!, kind: 'page', route: file!.split('/')[1] === 'billing' ? '/invoices' : '/' + file!.split('/')[1], dynamic: false,
    }));
    const flows = [flow('Save report', groups[1]![0]!, [groups[1]![1]!]), flow('Open support', groups[2]![0]!, [])];
    const path = buildLearningPath(fixture(paths, imports, flows, routes));
    const parts = path.parts.map(({ title, files }) => ({ title, files: [...files].sort() }));
    expect(parts).toContainEqual({ title: 'Billing', files: [...groups[0]!, orphan].sort() });
    expect(parts).toContainEqual({ title: 'Reports', files: [...groups[1]!].sort() });
    expect(parts).toContainEqual({ title: 'Support', files: [...groups[2]!].sort() });
    expect(path).toEqual(buildLearningPath(fixture([...paths].reverse(), [...imports].reverse(), [...flows].reverse(), [...routes].reverse())));
  });

  it('uses a dominant route label when most files have the same traced route', () => {
    const files = ['components/edit.tsx', 'components/save.tsx', 'lib/db.ts'];
    const flows = files.slice(0, 2).map((file) => ({ ...flow(file, file, []), page: '/notes/[id]' }));
    expect(buildLearningPath(fixture(files, [], flows)).parts[0]?.title).toBe('Notes');
  });

  it('distinguishes parts with the same dominant folder using their files', () => {
    const groups = ['Notes', 'Calendar', 'Search'].map((name) => ['Panel', 'Form', 'List'].map((file) => `components/${name}${file}.tsx`));
    const imports = groups.flatMap(([a, b, c]) => [edge(a!, b!), edge(b!, c!), edge(c!, a!)]);
    const { parts } = buildLearningPath(fixture(groups.flat(), imports));
    expect(parts).toHaveLength(3);
    expect(new Set(parts.map((part) => part.title)).size).toBe(3);
    expect(parts.every((part) => part.title.startsWith('Components · '))).toBe(true);
  });

  it('keeps 3–8 parts of at least three files when the repo is large enough', () => {
    const dense = Array.from({ length: 9 }, (_, i) => 'src/' + i + '.ts');
    const many = Array.from({ length: 36 }, (_, i) => 'feature-' + Math.floor(i / 3) + '/' + i + '.ts');
    const paths = [
      buildLearningPath(fixture(dense, dense.flatMap((from) => dense.filter((to) => to !== from).map((to) => edge(from, to))))),
      buildLearningPath(fixture(many)),
    ];
    for (const path of paths) {
      expect(path.parts.length).toBeGreaterThanOrEqual(3);
      expect(path.parts.length).toBeLessThanOrEqual(8);
      expect(path.parts.every((part) => part.files.length >= 3)).toBe(true);
      const grouped = path.parts.flatMap((part) => part.files);
      expect(grouped.slice().sort()).toEqual(path.fileOrder.slice().sort());
      expect(new Set(path.parts.map((part) => part.id)).size).toBe(path.parts.length);
    }
    expect(buildLearningPath(fixture(['index.ts'])).parts).toHaveLength(1);
    expect(buildLearningPath(fixture([]))).toEqual({ startHere: [], fileOrder: [], parts: [] });
  });

  it('orders easier flows first and uses centrality to choose between them', () => {
    const paths = ['a.ts', 'b.ts', 'hub.ts'];
    const flows = [flow('a simple action', 'a.ts', []), flow('a hard action', 'hub.ts', [], 3), flow('a central simple action', 'hub.ts', [])];
    const path = buildLearningPath(fixture(paths, [edge('a.ts', 'hub.ts'), edge('b.ts', 'hub.ts')], flows));
    expect(path.parts[0]?.featureIds).toEqual(['a central simple action', 'a simple action', 'a hard action']);
  });
});
