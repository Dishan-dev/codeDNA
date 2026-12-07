import ts from 'typescript';
import { composeFileSummary, type Feature, type FileLayer, type FileRole, type FileSummary, type Step } from '@codedna/shared';
import type { ParsedFile } from '../snapshot/parse.js';

/**
 * File roles: for each file a flow passes through, its layer (Screen, Server, Database, Shared), a
 * one-line caption from a template, the flows it is in, and the data it receives and passes on.
 * Captions are templates from where the file sits, never generated text.
 */

/** "OrderForm" / "order-form.tsx" → "order form". */
const words = (name: string) =>
  name
    .replace(/\.[cm]?[jt]sx?$/, '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .toLowerCase()
    .trim();

/** The URL a file under `app/` serves, without route groups and parallel slots. */
function routeOf(parts: string[], end: number): string {
  const appAt = parts.indexOf('app');
  const segments = parts.slice(appAt + 1, end).filter((part) => !/^\(.*\)$/.test(part) && !part.startsWith('@'));
  return `/${segments.join('/')}`;
}

/** What a file is for, from where it sits: "The /checkout page", "The /api/coupons endpoint". */
export function fileCaption(path: string, layer: FileLayer): string {
  const parts = path.split('/');
  const file = parts[parts.length - 1] ?? path;
  const inApp = parts.includes('app');
  if (inApp && /^page\.[jt]sx?$/.test(file)) return routeOf(parts, parts.length - 1) === '/' ? 'The home page' : `The ${routeOf(parts, parts.length - 1)} page`;
  if (inApp && /^layout\.[jt]sx?$/.test(file)) return `The layout around ${routeOf(parts, parts.length - 1)}`;
  if (inApp && /^route\.[jt]s$/.test(file)) return `The ${routeOf(parts, parts.length - 1)} endpoint`;
  if (/^middleware\.[jt]s$/.test(file)) return 'The middleware that runs before pages';
  if (parts.includes('actions') || /actions?\.[jt]s$/.test(file)) return `Server code for ${words(/^(?:actions|index)\.[jt]s$/.test(file) ? (parts[parts.length - 2] ?? file) : file)}`;
  if (layer === 'database') return `Talks to the database: ${words(file)}`;
  if (layer === 'screen') return `The ${words(file)}`;
  if (layer === 'server') return `Server helper: ${words(file)}`;
  return `Helper: ${words(file)}`;
}

const SCREEN = new Set<Step['stage']>(['click', 'form', 'client', 'screen']);
const SERVER = new Set<Step['stage']>(['server', 'response']);

/** A file's layer from its directive, its place and what happens in it. */
export function fileLayer(path: string, steps: readonly Step[], summary?: FileSummary): FileLayer {
  if (summary?.directive === 'use server' || /(?:^|\/)route\.[jt]s$|(?:^|\/)middleware\.[jt]s$|(?:^|\/)actions?(?:\/|\.[jt]s$)/.test(path)) return 'server';
  if (summary?.directive === 'use client') return 'screen';
  const stages = steps.map((step) => step.stage);
  if (stages.length && stages.every((stage) => stage === 'database' || stage === 'check' || stage === 'logic') && stages.includes('database') && /(?:^|\/)(?:db|prisma|supabase|database|repositor(?:y|ies)|models?|queries)(?:\/|\.[jt]s$)/i.test(path)) return 'database';
  if (stages.some((stage) => SERVER.has(stage) || stage === 'database')) return 'server';
  if (/\.[jt]sx$/.test(path) && (stages.some((stage) => SCREEN.has(stage)) || /(?:^|\/)app\/.*(?:page|layout)\.[jt]sx$/.test(path))) return 'screen';
  return 'shared';
}

/** Comments that are tooling or legal notes, not a description. */
const NOT_A_DESCRIPTION = /copyright|licen[cs]e|eslint|@ts-|prettier|istanbul|c8 ignore|generated|do not edit|\bTODO\b|\bFIXME\b|#region|biome-ignore/i;
const MAX_COMMENT = 240;

/** A comment's words: no markers, no @tags, one paragraph, the first sentence or two. */
function commentText(raw: string): string | undefined {
  const lines = raw
    .replace(/^\/\*\*?|\*\/$/g, '')
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*(?:\/\/+|\*+)\s?/, '').trim());
  const words: string[] = [];
  for (const line of lines) {
    if (line.startsWith('@')) break;
    if (!line) {
      if (words.length) break;
      continue;
    }
    words.push(line);
  }
  let text = words.join(' ').replace(/\s+/g, ' ').replace(/\{@link\s+([^}|]+)(?:\|[^}]*)?\}/g, '$1').trim();
  if (text.length < 12 || NOT_A_DESCRIPTION.test(text) || /[;{}]|=>|^import\b|^export\b/.test(text)) return undefined;
  const sentences = text.match(/[^.!?]+[.!?]+(?:\s|$)/g);
  if (sentences && sentences.length > 2) text = sentences.slice(0, 2).join('').trim();
  return text.length > MAX_COMMENT ? `${text.slice(0, MAX_COMMENT - 1).trimEnd()}…` : text;
}

/** The last real comment just before a node (its JSDoc, or a // note above it). */
function commentBefore(source: ts.SourceFile, position: number): string | undefined {
  const ranges = ts.getLeadingCommentRanges(source.text, position) ?? [];
  for (const range of [...ranges].reverse()) {
    const text = commentText(source.text.slice(range.pos, range.end));
    if (text) return text;
  }
  return undefined;
}

const isExported = (node: ts.Node) => ts.canHaveModifiers(node) && (ts.getModifiers(node) ?? []).some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword);

/**
 * The developer's own description of a file: the comment at its top (after 'use client' and the
 * like), else the JSDoc on its default export, else on its first exported function or component.
 */
export function ownComment(source: ts.SourceFile): string | undefined {
  const statements = source.statements;
  const first = statements.findIndex((statement) => !(ts.isExpressionStatement(statement) && ts.isStringLiteral(statement.expression)));
  // The top of the file: comments before the first real statement (imports included).
  const top = first >= 0 ? commentBefore(source, statements[first]!.getFullStart()) : undefined;
  // A comment right above an import is usually about the file, but one above a function is about the function.
  if (top && first >= 0 && ts.isImportDeclaration(statements[first]!)) return top;
  const exported = statements.filter(isExported);
  const main = exported.find((statement) => (ts.getModifiers(statement as ts.HasModifiers) ?? []).some((modifier) => modifier.kind === ts.SyntaxKind.DefaultKeyword)) ?? exported.find((statement) => ts.isFunctionDeclaration(statement) || ts.isVariableStatement(statement));
  return (main ? commentBefore(source, main.getFullStart()) : undefined) ?? top;
}

export function buildFileRoles(features: readonly Feature[], files: readonly FileSummary[], sources: readonly ParsedFile[] = []): FileRole[] {
  const summaries = new Map(files.map((file) => [file.path, file]));
  const parsed = new Map(sources.map((file) => [file.path, file.source]));
  const byPath = new Map<string, { steps: Step[]; featureIds: Set<string> }>();
  for (const feature of features)
    for (const step of feature.steps) {
      let entry = byPath.get(step.code.path);
      if (!entry) byPath.set(step.code.path, (entry = { steps: [], featureIds: new Set() }));
      entry.steps.push(step);
      entry.featureIds.add(feature.id);
    }
  const names = (steps: Step[], side: 'in' | 'out') => [...new Set(steps.flatMap((step) => (step.data?.[side] ?? []).map((item) => item.name)))].slice(0, 20);
  return [...byPath.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([path, entry]) => {
      const layer = fileLayer(path, entry.steps, summaries.get(path));
      const summary = composeFileSummary(path, features, layer);
      const source = parsed.get(path);
      const comment = source ? ownComment(source) : undefined;
      return { path, layer, caption: fileCaption(path, layer), ...(summary ? { summary } : {}), ...(comment ? { comment } : {}), featureIds: [...entry.featureIds], receives: names(entry.steps, 'in'), passes: names(entry.steps, 'out') };
    });
}
