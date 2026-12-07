import type { CodeRef, ConceptId, RepoBundle } from '@codedna/shared';

/**
 * The code view's model: every file CodeDNA shows code from, built only from excerpts already in
 * the bundle (so it works for starters, GitHub imports and local runs alike), with the concepts
 * found on each line and the lessons that use the file. Pure, so it can be tested.
 */
export interface CodeLine {
  number: number;
  text: string;
  concepts: ConceptId[];
  /** Story steps that point at this line. */
  steps: { featureId: string; title: string }[];
}
export interface CodeBlock {
  startLine: number;
  endLine: number;
  lines: CodeLine[];
}
export interface CodeFile {
  path: string;
  /** Total lines in the file, when CodeDNA read it. */
  lines?: number;
  blocks: CodeBlock[];
  concepts: ConceptId[];
  lessons: { id: string; title: string }[];
}

export function codeFiles(bundle: Pick<RepoBundle, 'features' | 'plan' | 'files'>): CodeFile[] {
  const texts = new Map<string, Map<number, string>>();
  const concepts = new Map<string, Map<number, Set<ConceptId>>>();
  const steps = new Map<string, Map<number, { featureId: string; title: string }[]>>();
  const lessons = new Map<string, Map<string, string>>();
  const lessonOf = new Map(Object.values(bundle.plan.lessons).map((lesson) => [lesson.featureId, lesson]));
  const take = (ref: CodeRef) => {
    if (!ref.excerpt) return;
    const lines = texts.get(ref.path) ?? new Map<number, string>();
    ref.excerpt.split('\n').forEach((text, index) => {
      const number = ref.startLine + index;
      if (number <= ref.endLine && !lines.has(number)) lines.set(number, text);
    });
    texts.set(ref.path, lines);
  };
  const mark = (path: string, line: number, ids: readonly ConceptId[]) => {
    if (!ids.length) return;
    const file = concepts.get(path) ?? new Map<number, Set<ConceptId>>();
    const set = file.get(line) ?? new Set<ConceptId>();
    ids.forEach((id) => set.add(id));
    file.set(line, set);
    concepts.set(path, file);
  };
  for (const feature of bundle.features) {
    take(feature.entry);
    const lesson = lessonOf.get(feature.id);
    for (const step of feature.steps) {
      take(step.code);
      mark(step.code.path, step.code.highlightLine, step.concepts);
      const file = steps.get(step.code.path) ?? new Map<number, { featureId: string; title: string }[]>();
      const list = file.get(step.code.highlightLine) ?? [];
      if (!list.some((item) => item.featureId === feature.id && item.title === step.title)) list.push({ featureId: feature.id, title: step.title });
      file.set(step.code.highlightLine, list);
      steps.set(step.code.path, file);
      if (lesson) {
        const used = lessons.get(step.code.path) ?? new Map<string, string>();
        used.set(lesson.id, lesson.title);
        lessons.set(step.code.path, used);
      }
    }
    for (const rule of feature.rules ?? []) {
      take(rule.code);
      mark(rule.code.path, rule.code.highlightLine, ['validation']);
    }
  }
  for (const use of bundle.plan.conceptUses) {
    take(use.code);
    mark(use.code.path, use.code.highlightLine, [use.conceptId]);
  }
  const sizes = new Map((bundle.files ?? []).map((file) => [file.path, file.lines]));
  const files: CodeFile[] = [];
  for (const [path, lines] of texts) {
    const numbers = [...lines.keys()].sort((a, b) => a - b);
    const blocks: CodeBlock[] = [];
    for (const number of numbers) {
      const line: CodeLine = { number, text: lines.get(number)!, concepts: [...(concepts.get(path)?.get(number) ?? [])], steps: steps.get(path)?.get(number) ?? [] };
      const last = blocks[blocks.length - 1];
      if (last && number === last.endLine + 1) {
        last.lines.push(line);
        last.endLine = number;
      } else blocks.push({ startLine: number, endLine: number, lines: [line] });
    }
    const fileConcepts = new Set<ConceptId>();
    for (const set of concepts.get(path)?.values() ?? []) set.forEach((id) => fileConcepts.add(id));
    const size = sizes.get(path);
    files.push({
      path,
      ...(size ? { lines: size } : {}),
      blocks,
      concepts: [...fileConcepts],
      lessons: [...(lessons.get(path) ?? new Map<string, string>())].map(([id, title]) => ({ id, title })),
    });
  }
  return files.sort((a, b) => b.lessons.length - a.lessons.length || a.path.localeCompare(b.path));
}
