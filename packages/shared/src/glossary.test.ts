import { describe, expect, it } from 'vitest';
import { GLOSSARY, glossaryEntry, glossaryMatches } from './glossary.js';

const terms = (text: string, limit?: number) => glossaryMatches(text, limit).map((match) => text.slice(match.start, match.end));

describe('the glossary', () => {
  it('marks developer words in plain text, longest first', () => {
    expect(terms('On the server, it runs a server action and reads the session cookie.', 5)).toEqual(['server', 'server action', 'session', 'cookie']);
    expect(terms('The middleware checks the token before the page opens.')).toEqual(['middleware', 'token']);
  });

  it('marks each word once, and at most a few per text', () => {
    expect(terms('The database, the database and the database.')).toEqual(['database']);
    expect(terms('server database session cookie token', 3)).toHaveLength(3);
  });

  it('leaves alone paths, code, everyday words and lower-case acronyms', () => {
    expect(terms('It sends a request to /api/session with the form.')).toEqual([]);
    expect(terms('The API answers in JSON; the api folder holds it.', 5)).toEqual(['API', 'JSON']);
    expect(terms('Calls `session.get()` on this page.')).toEqual([]);
  });

  it('finds entries by any spelling, with a plain meaning for each', () => {
    expect(glossaryEntry('Server Actions')?.term).toBe('server action');
    expect(GLOSSARY.every((entry) => entry.plain.length > 20 && !/\b(?:TODO|lorem)\b/i.test(entry.plain))).toBe(true);
    expect(new Set(GLOSSARY.map((entry) => entry.term)).size).toBe(GLOSSARY.length);
  });
});
