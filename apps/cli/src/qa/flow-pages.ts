/// <reference lib="dom" />
import type { Browser } from 'playwright-core';
import { isParameterizedPage } from '@codedna/shared';
import { openQaPage, openSession } from './browser.js';
import type { QaContext } from './types.js';

const MAX_PAGES = 10;
const MAX_LINKS = 200;
const DISCOVERY_MS = 20_000;
const UNSAFE_PATH = /\/(?:api|logout|log-out|signout|sign-out|delete|remove|pay)(?:\/|$)/i;
const normalizePath = (path: string) => path.replace(/(.)\/+$/, '$1');

function flowPagePattern(template: string): RegExp {
  const segments = normalizePath(template).split('/').slice(1);
  const pattern = segments.map((segment) => {
    if (/^\[\[\.\.\.[^\]]+\]\]$/.test(segment)) return '(?:/[^/]+)*';
    if (/^\[\.\.\.[^\]]+\]$/.test(segment)) return '(?:/[^/]+)+';
    if (/^\[[^\]]+\]$/.test(segment)) return '/[^/]+';
    return `/${segment.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`;
  }).join('');
  return new RegExp(`^${pattern}/?$`);
}

export const matchesFlowPage = (template: string, path: string): boolean => !isParameterizedPage(path) && flowPagePattern(template).test(path);

/** Look at a bounded number of traced pages and use only concrete URLs exposed by the app. */
export async function discoverFlowPages(browser: Browser, context: QaContext, routes: readonly string[]): Promise<Map<string, string>> {
  const pages = new Map<string, string>();
  const unresolved = new Map(routes.filter(isParameterizedPage).map((route) => [route, flowPagePattern(route)]));
  if (!context.appUrl || !unresolved.size || context.signal?.aborted) return pages;

  const origin = new URL(context.appUrl).origin;
  const queue = new Set(['/']);
  const seeds = new Set(routes.filter((route) => !isParameterizedPage(route) && !UNSAFE_PATH.test(route)));
  const parents = new Set<string>();
  for (const template of unresolved.keys()) {
    for (let slash = template.lastIndexOf('/'); slash > 0; slash = template.lastIndexOf('/', slash - 1)) parents.add(template.slice(0, slash));
  }
  const parentPatterns = [...parents].map(flowPagePattern);
  const visited = new Set<string>();
  const deadline = Date.now() + Math.min(DISCOVERY_MS, context.timeoutMs);
  const session = await openSession(browser, { ...context, interact: false });
  try {
    await session.route('**/*', (route) => {
      const request = route.request();
      return request.isNavigationRequest() && new URL(request.url()).origin !== origin ? route.abort() : route.fallback();
    });
    const page = await openQaPage(session, context.clock);
    for (let visitedCount = 0; visitedCount < MAX_PAGES && unresolved.size && !context.signal?.aborted; ) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) break;
      const candidate = queue.values().next().value ?? seeds.values().next().value;
      if (!candidate) break;
      queue.delete(candidate);
      seeds.delete(candidate);
      const path = normalizePath(candidate);
      if (visited.has(path)) continue;
      visited.add(path);
      visitedCount++;
      const response = await page.goto(new URL(path, origin).href, { waitUntil: 'domcontentloaded', timeout: Math.min(4_000, remaining) }).catch(() => undefined);
      if (!response?.ok() || new URL(page.url()).origin !== origin) continue;
      await page.waitForLoadState('networkidle', { timeout: Math.max(1, Math.min(1_500, deadline - Date.now())) }).catch(() => undefined);
      const links = await page.locator('a[href]').evaluateAll((elements, max) => elements.slice(0, max).map((element) => (element as HTMLAnchorElement).href), MAX_LINKS).catch(() => []);
      for (const href of links) {
        if (!URL.canParse(href)) continue;
        const link = new URL(href);
        const linkedPath = normalizePath(link.pathname);
        if (link.origin !== origin || isParameterizedPage(linkedPath) || UNSAFE_PATH.test(linkedPath)) continue;
        if (!visited.has(linkedPath) && (seeds.has(linkedPath) || parentPatterns.some((pattern) => pattern.test(linkedPath)))) queue.add(linkedPath);
        for (const [template, pattern] of unresolved) {
          if (!pattern.test(linkedPath)) continue;
          pages.set(template, linkedPath);
          unresolved.delete(template);
          if (!visited.has(linkedPath)) queue.add(linkedPath);
        }
      }
    }
  } finally {
    await session.close().catch(() => undefined);
  }
  return pages;
}
