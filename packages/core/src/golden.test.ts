import { describe, expect, it } from 'vitest';
import { loadFixture } from '../fixtures/load.js';
import { formatScore, scoreAnalysis, type GoldenExpectation } from '../fixtures/golden/score.js';
import { analyzeRepository } from './analyze.js';
import { findHiddenLessons } from './learn/index.js';

/**
 * Golden fixtures: small Next.js App Router apps with every expected feature, effect, gate,
 * unknown part and finding written out by hand from the source, not copied from the engine's
 * output. Each category is scored for precision (nothing invented) and recall (nothing missed).
 */

const FINDINGS = ['missing-auth-check', 'missing-validation'];

/** A correct app: protected flows, aliases, re-exports, `.bind`, `useCallback`, `$transaction`. */
const NOTES: GoldenExpectation = {
  features: {
    'event-handler app/admin/page.tsx:5': '/admin',
    'route-handler app/api/auth/[...nextauth]/route.ts:6#GET': '/api/auth/[...nextauth]',
    'route-handler app/api/auth/[...nextauth]/route.ts:6#POST': '/api/auth/[...nextauth]',
    'form-action app/notes/[id]/page.tsx:7': '/notes/[id]',
    'event-handler components/export-button.tsx:8': '/notes',
    'event-handler components/folder-picker.tsx:9': '/notes',
  },
  effects: {
    'event-handler app/admin/page.tsx:5': ['redirect redirects to / (conventional)', 'db-write writes note (conventional)'],
    'form-action app/notes/[id]/page.tsx:7': [
      'redirect redirects to /login (conventional)',
      'validation validates with NoteSchema (conventional)',
      'db-read reads note (conventional)',
      'db-write writes note (conventional)',
      'revalidate refreshes /notes (conventional)',
    ],
    'event-handler components/export-button.tsx:8': ['api-call GET /api/notes/export (conventional)', 'db-read reads note (conventional)'],
    'event-handler components/folder-picker.tsx:9': ['redirect redirects to /login (conventional)', 'db-write writes folder (conventional)', 'db-write writes folder (conventional)'],
  },
  gates: {
    'event-handler app/admin/page.tsx:5': ['signed-in middleware middleware.ts:1 (conventional)', 'role:admin flow app/notes/actions.ts:34 (heuristic)', 'database database app/notes/actions.ts:35 (gap)'],
    'form-action app/notes/[id]/page.tsx:7': [
      'signed-in layout app/notes/layout.tsx:7 (conventional)',
      'signed-in flow app/notes/actions.ts:13 (conventional)',
      'owner flow app/notes/actions.ts:18 (heuristic)',
      'database database app/notes/actions.ts:19 (gap)',
    ],
    'event-handler components/export-button.tsx:8': ['signed-in layout app/notes/layout.tsx:7 (conventional)', 'signed-in flow app/api/notes/export/route.ts:7 (conventional)'],
    'event-handler components/folder-picker.tsx:9': ['signed-in layout app/notes/layout.tsx:7 (conventional)', 'signed-in flow app/notes/actions.ts:25 (conventional)', 'database database app/notes/actions.ts:27 (gap)'],
  },
  unknowns: {
    // NextAuth builds the handler (line 4); CodeDNA says so instead of guessing what it does.
    'route-handler app/api/auth/[...nextauth]/route.ts:6#GET': ['app/api/auth/[...nextauth]/route.ts:4'],
    'route-handler app/api/auth/[...nextauth]/route.ts:6#POST': ['app/api/auth/[...nextauth]/route.ts:4'],
  },
  findings: {
    'missing-auth-check': [],
    'missing-validation': ['event-handler app/admin/page.tsx:5', 'event-handler components/folder-picker.tsx:9'],
  },
  flows: {
    'event-handler app/admin/page.tsx:5': [
      'click: You click “Empty trash” (conventional)',
      '  request: Sends the data to the server (conventional)',
      '    server: The server runs purgeTrash (resolved)',
      '    check: Checks who is signed in (conventional)',
      "    check: Checks session?.user.role !== 'admin' (resolved)",
      '    screen: Sends you to / (conventional)',
      '    database: Deletes note (conventional)',
    ],
    'form-action app/notes/[id]/page.tsx:7': [
      'form: You press “Rename note” (conventional)',
      '  request: Sends the data to the server (conventional)',
      '    server: The server runs renameNote (resolved)',
      '    check: Checks who is signed in (conventional)',
      '    check: Checks !session (resolved)',
      '    screen: Sends you to /login (conventional)',
      '    check: Checks the data with NoteSchema (conventional)',
      '    check: Checks !parsed.success (resolved)',
      '    response: Sends back an answer (resolved)',
      '    database: Reads note from the database (conventional)',
      '    check: Checks !note (resolved)',
      '    response: Sends back an answer (resolved)',
      '    check: Checks note.ownerId !== session.user.id (resolved)',
      '    response: Sends back an answer (resolved)',
      '    database: Updates a note (conventional)',
      '    response: Refreshes /notes (conventional)',
    ],
    'event-handler components/folder-picker.tsx:9': [
      'click: You click “Move notes” (conventional)',
      '  client: Runs onMove (resolved)',
      '    request: Sends the data to the server (conventional)',
      '      server: The server runs moveNotes (resolved)',
      '      check: Checks who is signed in (conventional)',
      '      check: Checks !session (resolved)',
      '      screen: Sends you to /login (conventional)',
      '      database: Updates a folder (conventional)',
      '      database: Updates a folder (conventional)',
    ],
    'event-handler components/export-button.tsx:8': [
      'click: You click “Export notes” (conventional)',
      '  client: Runs download (resolved)',
      '    request: Sends a GET request to /api/notes/export (conventional)',
      '      server: The server answers GET /api/notes/export (conventional)',
      '      check: Checks who is signed in (conventional)',
      '      check: Checks !session (resolved)',
      '      response: Sends back an answer (resolved)',
      '      database: Reads note from the database (conventional)',
      '      response: Sends back an answer (resolved)',
    ],
  },
};

/** An intentionally broken app: no sign-in checks, a missing file, a route that isn't there. */
const BROKEN: GoldenExpectation = {
  features: {
    'event-handler app/profile/page.tsx:8': '/profile',
    'event-handler app/profile/page.tsx:9': '/profile',
    'event-handler app/profile/page.tsx:10': '/profile',
    'event-handler components/cart.tsx:6': '-',
    'event-handler components/cart.tsx:7': '-',
    'event-handler components/cart.tsx:8': '-',
    'event-handler components/editor.tsx:8': '-',
  },
  effects: {
    'event-handler app/profile/page.tsx:8': ['db-read reads user (conventional)', 'redirect shows not found (conventional)', 'db-write writes user (conventional)'],
    'event-handler app/profile/page.tsx:9': ['db-read reads order (conventional)', 'db-write writes order (conventional)'],
    'event-handler components/cart.tsx:6': ['api-call POST /api/orders (conventional)'],
    'event-handler components/cart.tsx:7': ['api-call POST /api/cart/clear (conventional)'],
    'event-handler components/cart.tsx:8': ['api-call GET (address decided at runtime) (gap)'],
  },
  gates: {
    // `if (!user)` after a database lookup checks the record exists; it is not a sign-in check.
    'event-handler app/profile/page.tsx:8': ['database database app/actions.ts:9 (gap)'],
    'event-handler app/profile/page.tsx:9': ['database database app/actions.ts:14 (gap)'],
  },
  unknowns: {
    'event-handler app/profile/page.tsx:10': ['app/profile/page.tsx:10'],
    // The route exists, but its handler is built by a wrapper: unknown, not "can't find".
    'event-handler components/cart.tsx:6': ['app/api/orders/route.ts:4'],
    'event-handler components/cart.tsx:7': ['components/cart.tsx:7'],
    'event-handler components/cart.tsx:8': ['components/cart.tsx:8'],
    'event-handler components/editor.tsx:8': ['components/editor.tsx:8'],
  },
  findings: {
    'missing-auth-check': ['event-handler app/profile/page.tsx:8', 'event-handler app/profile/page.tsx:9'],
    'missing-validation': ['event-handler app/profile/page.tsx:8', 'event-handler app/profile/page.tsx:9'],
  },
  flows: {
    'event-handler app/profile/page.tsx:8': [
      'click: You click “Rename” (conventional)',
      '  request: Sends the data to the server (conventional)',
      '    server: The server runs renameUser (resolved)',
      '    database: Reads user from the database (conventional)',
      '    check: Checks !user (resolved)',
      '    screen: Shows the “not found” page (conventional)',
      '    database: Updates a user (conventional)',
    ],
    'event-handler components/cart.tsx:6': [
      'click: You click “Checkout” (conventional)',
      '  request: Sends a POST request to /api/orders (conventional)',
      '    server: The server answers POST /api/orders (conventional)',
      '    server: Runs code made by withRateLimit (gap)',
    ],
    'event-handler components/cart.tsx:7': [
      'click: You click “Clear cart” (conventional)',
      '  request: Sends a POST request to /api/cart/clear (conventional)',
      '    client: Can’t find the code for /api/cart/clear (gap)',
    ],
    'event-handler components/editor.tsx:8': ['click: You click “Save draft” (conventional)', '  client: Runs props.onSave, passed in from outside (gap)'],
  },
};

const CASES: [string, string, GoldenExpectation][] = [
  ['notes-app (valid)', 'golden/notes-app', NOTES],
  ['broken-app (intentionally broken)', 'golden/broken-app', BROKEN],
];

describe('golden fixtures', () => {
  for (const [name, fixture, golden] of CASES) {
    it(`${name}: every expected fact is found and nothing is invented`, () => {
      const analysis = analyzeRepository(loadFixture(fixture));
      const result = scoreAnalysis(analysis, findHiddenLessons(analysis), golden, FINDINGS);
      console.log(formatScore(name, result));
      for (const category of ['features', 'effects', 'gates', 'unknowns', 'findings'] as const)
        expect({ category, extra: result[category].extra, missing: result[category].missing }).toEqual({ category, extra: [], missing: [] });
      expect(result.flowMismatches).toEqual([]);
    });
  }

  it('is deterministic: the same snapshot gives byte-identical output, ids included', () => {
    for (const [, fixture] of CASES) {
      const first = analyzeRepository(loadFixture(fixture), { now: () => 0 });
      const second = analyzeRepository(loadFixture(fixture), { now: () => 0 });
      expect(JSON.stringify(second)).toBe(JSON.stringify(first));
      expect(new Set(first.features.map((feature) => feature.id)).size).toBe(first.features.length);
    }
  });
});
