import type { DirectedGraph } from 'graphology';

/** Group cycles together, then order their components with dependencies first. */
export function dependencyOrder(graph: DirectedGraph, compare: (left: string, right: string) => number): string[] {
  // Two iterative passes keep long import chains off the JS call stack.
  const visited = new Set<string>();
  const finished: string[] = [];
  for (const start of graph.nodes()) {
    if (visited.has(start)) continue;
    visited.add(start);
    const stack = [{ file: start, neighbours: graph.outNeighbors(start), next: 0 }];
    while (stack.length) {
      const current = stack.at(-1)!;
      const next = current.neighbours[current.next++];
      if (next === undefined) {
        finished.push(current.file);
        stack.pop();
      } else if (!visited.has(next)) {
        visited.add(next);
        stack.push({ file: next, neighbours: graph.outNeighbors(next), next: 0 });
      }
    }
  }

  const componentOf = new Map<string, number>();
  const components: string[][] = [];
  for (const start of finished.reverse()) {
    if (componentOf.has(start)) continue;
    const component = components.length;
    const members: string[] = [];
    const stack = [start];
    componentOf.set(start, component);
    while (stack.length) {
      const file = stack.pop()!;
      members.push(file);
      for (const previous of graph.inNeighbors(file)) {
        if (componentOf.has(previous)) continue;
        componentOf.set(previous, component);
        stack.push(previous);
      }
    }
    components.push(members.sort(compare));
  }

  // An edge points from code that uses something to the file it needs.
  const dependents = components.map(() => new Set<number>());
  const outstanding = components.map(() => 0);
  graph.forEachEdge((_edge, _attributes, source, target) => {
    const needs = componentOf.get(target)!;
    const uses = componentOf.get(source)!;
    if (needs === uses || dependents[needs]!.has(uses)) return;
    dependents[needs]!.add(uses);
    outstanding[uses]!++;
  });

  const ready = outstanding.flatMap((count, index) => (count === 0 ? [index] : []));
  const order: string[] = [];
  const byPriority = (a: number, b: number) => compare(components[b]![0]!, components[a]![0]!);
  ready.sort(byPriority);
  while (ready.length) {
    const component = ready.pop()!;
    order.push(...components[component]!);
    const released: number[] = [];
    for (const next of dependents[component]!) {
      if (--outstanding[next]! === 0) released.push(next);
    }
    if (released.length) {
      ready.push(...released);
      ready.sort(byPriority);
    }
  }
  return order;
}
