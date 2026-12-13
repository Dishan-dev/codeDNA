import ts from 'typescript';
import type { PageRoute } from '@codedna/shared';
import type { AnalysisProgram } from '../../graph/program.js';
import { unwrap, type Resolver } from '../../graph/resolve.js';

const fieldsOf = (node: ts.ObjectLiteralExpression) => {
  const fields = new Map<string, ts.Expression>();
  for (const property of node.properties) {
    if (ts.isPropertyAssignment(property) && (ts.isIdentifier(property.name) || ts.isStringLiteral(property.name))) fields.set(property.name.text, unwrap(property.initializer));
    else if (ts.isShorthandPropertyAssignment(property)) fields.set(property.name.text, property.name);
  }
  return fields;
};

const appendPath = (base: string, path: string) => `/${[base, path].join('/').split('/').filter(Boolean).join('/')}`;

/** Read the literal route objects used by React Router data routers. */
export function findReactRouterPages(program: AnalysisProgram, resolver: Resolver): PageRoute[] {
  const routes = new Map<string, PageRoute>();

  const filesOf = (expression: ts.Expression | undefined): string[] => {
    const files = new Set<string>();
    const visit = (node: ts.Node) => {
      const tag = ts.isJsxElement(node) ? node.openingElement.tagName : ts.isJsxSelfClosingElement(node) ? node.tagName : node;
      if (ts.isIdentifier(tag)) {
        const origin = resolver.originOf(tag);
        const file = origin.kind === 'declaration' ? program.fileOf(origin.declaration) : undefined;
        if (file) files.add(file.path);
      }
      if (ts.isJsxElement(node) || ts.isJsxFragment(node)) for (const child of node.children) visit(child);
    };
    if (expression) visit(expression);
    return [...files];
  };

  const add = (kind: PageRoute['kind'], file: string, route: string, layouts: readonly string[] = []) => {
    const id = `${kind}:${file}:${route}`;
    routes.set(id, { id, kind, file, route, dynamic: route.includes('['), ...(layouts.length ? { layouts: [...layouts] } : {}) });
  };

  const visitRoutes = (array: ts.ArrayLiteralExpression, base: string, parent: string, layouts: readonly string[]) => {
    for (const item of array.elements) {
      if (!ts.isObjectLiteralExpression(item) || item.properties.some(ts.isSpreadAssignment)) continue;
      const fields = fieldsOf(item);
      const path = fields.get('path');
      if (path && (!ts.isStringLiteralLike(path) || /[?*]/.test(path.text))) continue;
      const raw = path && ts.isStringLiteralLike(path) ? path.text : '';
      const own = raw.replace(/(^|\/):([\w-]+)/g, '$1[$2]');
      const here = appendPath(own.startsWith('/') ? base : parent, own);
      const files = filesOf(fields.get('element') ?? fields.get('Component'));
      const children = fields.get('children');
      if (children && ts.isArrayLiteralExpression(children)) {
        for (const file of files) add('layout', file, here);
        visitRoutes(children, base, here, [...layouts, ...files]);
      } else if (raw || fields.get('index')?.kind === ts.SyntaxKind.TrueKeyword) {
        const file = files.at(-1);
        if (file) add('page', file, here, [...layouts, ...files.slice(0, -1)]);
      }
    }
  };

  for (const file of program.files) {
    if (!file.source.text.includes('createBrowserRouter')) continue;
    const visit = (node: ts.Node) => {
      if (ts.isCallExpression(node) && node.arguments[0]) {
        const target = resolver.resolveCall(node);
        if (target.kind === 'external' && /^(?:react-router|react-router-dom)$/.test(target.module) && target.name === 'createBrowserRouter') {
          const routes = unwrap(node.arguments[0]);
          const options = node.arguments[1] && unwrap(node.arguments[1]);
          if (ts.isArrayLiteralExpression(routes) && (!options || ts.isObjectLiteralExpression(options))) {
            const base = options && ts.isObjectLiteralExpression(options) ? fieldsOf(options).get('basename') : undefined;
            if (!base || ts.isStringLiteralLike(base)) {
              const prefix = base && ts.isStringLiteralLike(base) ? base.text : '/';
              visitRoutes(routes, prefix, prefix, []);
            }
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(file.source);
  }
  return [...routes.values()];
}
