import type { Feature, FlowPrediction, Step } from '@codedna/shared';
import type { dependencyGraphOf } from '../path.js';
import { choices, happyPath } from '../util.js';

type Graph = ReturnType<typeof dependencyGraphOf>;

const code = (text: string) => '\x60' + text + '\x60';
const returnedValue = (step: Step) => step.confidence === 'resolved' && step.title === 'Sends back an answer'
  ? /^Sends \x60([^\x60\r\n…]{1,140})\x60 back as the answer\.$/.exec(step.plain)?.[1]
  : undefined;
const isCheck = (step: Step) => step.confidence === 'resolved' && step.stage === 'check' && step.title.startsWith('Checks ');

export function predictionStepsByFile(features: readonly Feature[]): Map<string, Step[]> {
  const index = new Map<string, Step[]>();
  for (const feature of features) {
    for (const step of feature.steps) {
      if (!isCheck(step) && !returnedValue(step)) continue;
      const list = index.get(step.code.path) ?? [];
      list.push(step);
      index.set(step.code.path, list);
    }
  }
  return index;
}

function nearbyFiles(graph: Graph, ...paths: string[]): string[] {
  return [...new Set(paths.flatMap((path) => graph.hasNode(path) ? [path, ...graph.neighbors(path)] : [path]))];
}

function question(
  lessonId: string,
  topic: FlowPrediction['topic'],
  before: Step,
  answer: Step,
  label: string,
  others: Iterable<string>,
  prompt: string,
  hint: string,
): FlowPrediction | undefined {
  const wrong = new Set<string>();
  for (const other of others) {
    if (other !== label) wrong.add(other);
    if (wrong.size === 3) break;
  }
  if (wrong.size < 2) return undefined;
  const id = `${lessonId}/trace:${topic}:${before.id}:${answer.id}`;
  return {
    kind: 'predict',
    id,
    topic,
    answerStepId: answer.id,
    ...choices(label, [...wrong], id),
    prompt,
    explanation: `${answer.plain} See line ${answer.code.highlightLine} in ${code(answer.code.path)}.`,
    hint,
    codeRef: answer.code,
    concepts: [...new Set([...before.concepts, ...answer.concepts])],
    replay: Object.fromEntries([...(before.when ?? []), ...(answer.when ?? [])].map(({ branchId, outcomeId }) => [branchId, outcomeId])),
  };
}

/** Use actual neighbouring files and traced alternatives. Skip cases with too little evidence. */
export function flowPredictions(feature: Feature, lessonId: string, graph: Graph, stepsByFile: ReadonlyMap<string, Step[]>): FlowPrediction[] {
  const result: FlowPrediction[] = [];
  const path = happyPath(feature);
  for (let index = 1; index < path.length; index++) {
    const before = path[index - 1]!;
    const after = path[index]!;
    if (before.confidence === 'gap' || after.confidence === 'gap' || before.code.path === after.code.path) continue;
    const files = nearbyFiles(graph, before.code.path, after.code.path).filter((file) => file !== before.code.path);
    const next = question(
      lessonId, 'next-file', before, after, after.code.path, files,
      `On the path CodeDNA shows first, which file runs right after “${before.title}” in ${code(before.code.path)}?`,
      'Follow where the current step hands work off to another file.',
    );
    if (!next) continue;
    result.push(next);
    break;
  }

  const byId = new Map(feature.steps.map((step) => [step.id, step]));
  for (const branch of feature.branches) {
    const check = byId.get(branch.stepId);
    if (!check || !isCheck(check) || check.when?.length || !branch.condition.startsWith('if (')) continue;
    const neighbours = nearbyFiles(graph, check.code.path).flatMap((file) => stepsByFile.get(file) ?? []);
    for (const outcome of branch.outcomes) {
      if (outcome.label !== 'Yes' && outcome.label !== 'No') continue;
      const next = outcome.nextStepId ? byId.get(outcome.nextStepId) : undefined;
      // A nested choice or a gap can hide a different result.
      if (!next || next.confidence !== 'resolved' || next.when?.length !== 1
        || next.when[0]?.branchId !== branch.id || next.when[0]?.outcomeId !== outcome.id) continue;
      const value = returnedValue(next);
      if (value && !result.some((item) => item.topic === 'server-answer')) {
        const options = neighbours.flatMap((step) => returnedValue(step) ?? []);
        const prediction = question(
          lessonId, 'server-answer', check, next, value, options,
          `What does the server send back when ${code(branch.condition.slice(4, -1))} is ${outcome.label === 'Yes' ? 'true' : 'false'}?`,
          'Read the answer on the matching side of this check.',
        );
        if (prediction) result.push(prediction);
      }
      if (/^Stops early(?:$| and gives back )/.test(next.title) && !result.some((item) => item.topic === 'early-check')) {
        const other = branch.outcomes.find((item) => item !== outcome);
        const continues = other?.nextStepId ? byId.get(other.nextStepId) : undefined;
        if (!continues || continues.confidence === 'gap' || /^Stops (?:early|with an error)/.test(continues.title) || returnedValue(continues)) continue;
        const options = neighbours.filter(isCheck).map((step) => step.title);
        const prediction = question(
          lessonId, 'early-check', next, check, check.title, options,
          `Which check leads directly to “${next.title}” on line ${next.code.highlightLine} in ${code(next.code.path)}?`,
          'Look for the decision with an answer that stops this function early.',
        );
        if (prediction) result.push({ ...prediction, explanation: `${check.plain} That path reaches “${next.title}”.` });
      }
    }
    if (result.some((item) => item.topic === 'server-answer') && result.some((item) => item.topic === 'early-check')) break;
  }
  return result;
}
