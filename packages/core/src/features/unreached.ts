import type { Feature, PageRoute, UnreachedEntry } from '@codedna/shared';

function pageMatcher(route: PageRoute): RegExp {
  const segments = route.route.split('/').slice(1).map((segment) => {
    if (segment.startsWith('[[...')) return '(?:/.*)?';
    if (segment.startsWith('[...')) return '/.+';
    if (segment.startsWith('[')) return '/[^/]+';
    return `/${segment.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`;
  });
  return new RegExp(`^${segments.join('')}$`);
}

export function findUnreached(routes: readonly PageRoute[], features: readonly Feature[]): UnreachedEntry[] {
  const targets = new Map<string, Set<string | undefined>>();
  for (const feature of features) {
    for (const effect of feature.effects) {
      if (effect.confidence === 'gap' || (effect.kind !== 'navigation' && effect.kind !== 'redirect')) continue;
      const path = effect.label.replace(/^(?:redirects to|opens|goes to)\s+/i, '').split(/[?#]/, 1)[0]!.replace(/\/$/, '');
      if (!path.startsWith('/') || path.startsWith('//')) continue;
      const sources = targets.get(path) ?? new Set<string | undefined>();
      sources.add(feature.page);
      targets.set(path, sources);
    }
  }
  const pages = routes.flatMap((route): UnreachedEntry[] => {
    if (route.kind !== 'page' || route.route === '/') return [];
    const matcher = pageMatcher(route);
    const reached = route.dynamic
      ? [...targets].some(([path, sources]) => matcher.test(path) && [...sources].some((source) => source !== route.route))
      : [...(targets.get(route.route) ?? [])].some((source) => source !== route.route);
    return reached ? [] : [{ kind: 'page', label: route.route, path: route.file, line: 1 }];
  });
  // The tracer emits standalone server features only when no screen flow resolved that export.
  const server = features.flatMap((feature): UnreachedEntry[] => feature.entryKind === 'server-action' || feature.entryKind === 'route-handler'
    ? [{ kind: feature.entryKind, label: feature.codeName ?? feature.title, path: feature.entry.path, line: feature.entry.highlightLine }]
    : []);
  return [...pages, ...server];
}
