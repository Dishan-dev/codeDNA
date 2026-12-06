import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { QaReport, RepoBundle } from '@codedna/shared';
import { accessTable } from './access';
import { filePurpose, flowTrip, type TripItem } from './flow-model';

const bundle = JSON.parse(readFileSync(join(__dirname, '..', 'public', 'starters', 'snackshop.json'), 'utf8')) as RepoBundle;
const feature = (title: string) => bundle.features.find((item) => item.title === title)!;
const show = (items: TripItem[]) => items.map((item) => (item.type === 'gate' ? `gate: ${item.label} ${item.condition ?? ''} ${item.exit}` : `${item.layer}: ${item.purpose} (${item.path})`));

describe('who can do what', () => {
  it('locks Place order to signed-in people and warns where anyone can save', () => {
    const table = accessTable(bundle.features);
    expect(table.columns).toEqual(['Visitor', 'Signed in']);
    const row = (title: string) => table.rows.find((item) => item.feature.title === title)!;
    expect(row('Place order').cells).toEqual(['no', 'yes']);
    expect(row('Save to favorites').cells).toEqual(['yes', 'yes']);
    expect(table.warnings.map((warning) => warning.text)).toEqual(['Anyone can save to favorites']);
    expect(table.complete).toBe(true);
  });

  it('says "may" instead of "can" when part of an unprotected flow is unknown', () => {
    const base = feature('Save to favorites');
    const unknown = { ...base, id: 'u', steps: [...base.steps, { ...base.steps[0]!, id: 'u#gap', title: 'Runs code CodeDNA can’t follow', confidence: 'gap' as const }] };
    expect(accessTable([unknown]).warnings.map((warning) => warning.text)).toEqual(['Anyone may be able to save to favorites']);
  });

  it('adds a column per role and marks owner-only flows', () => {
    const base = feature('Place order');
    const admin = { ...base, id: 'a', title: 'Delete product', gates: [{ kind: 'role' as const, role: 'admin', scope: 'layout' as const, code: base.entry, onFail: { redirect: '/' }, confidence: 'conventional' as const }] };
    const own = { ...base, id: 'b', title: 'Edit post', gates: [{ kind: 'owner' as const, scope: 'flow' as const, code: base.entry, onFail: { status: 403 }, confidence: 'heuristic' as const }] };
    const table = accessTable([admin, own]);
    expect(table.columns).toEqual(['Visitor', 'Signed in', 'Admin']);
    expect(table.rows.map((item) => item.cells)).toEqual([
      ['no', 'no', 'yes'],
      ['no', 'own', 'own'],
    ]);
  });
});

describe('flow trip', () => {
  it('walks Place order from the form to the server, through the sign-in gate, to the database', () => {
    const trip = flowTrip(feature('Place order'));
    expect(trip.needsSignIn).toBe(true);
    expect(trip.gates.map((gate) => [gate.kind, gate.condition, gate.exit])).toEqual([
      ['signed-in', '!session', 'No → /login'],
      ['database', undefined, 'CodeDNA can’t see these rules'],
    ]);
    const shown = show(trip.items);
    expect(shown[0]).toBe('screen: The order form (components/order-form.tsx)');
    expect(shown).toContain('gate: Signed in? !session No → /login');
    // The database's own rules sit just before the save, as something CodeDNA can't see.
    const save = shown.findIndex((line) => line.startsWith('database: Saves a new order'));
    expect(shown[save - 1]).toBe('gate: Database rules  CodeDNA can’t see these rules');
    expect([...trip.links.values()]).toContain('sends: productId, quantity');
    expect([...trip.links.values()]).toContain('saves: userId, productId, quantity');
    // The side exit's redirect isn't on the main trip.
    expect(trip.items.flatMap((item) => (item.type === 'stop' ? item.steps.map((step) => step.title) : []))).not.toContain('Sends you to /login');
  });

  it('labels the way from the screen to the server with what it sends', () => {
    const trip = flowTrip(feature('Apply coupon'));
    const labels = [...trip.links.values()];
    expect(labels[0]).toMatch(/^sends/);
    expect(labels).toContain('answers');
    expect(trip.needsSignIn).toBe(false);
  });

  it('colours stops from the last test and says what broke', () => {
    const place = feature('Place order');
    const saveStep = place.steps.find((step) => step.title === 'Saves a new order')!;
    const report = { suites: [{ runner: 'flows', checks: [{ id: 'x', title: 'Place order', status: 'failed', featureId: place.id, caseKind: 'happy-path', steps: [{ kind: 'server', label: 'Server answered', status: 'failed', detail: 'The server answered 500.', featureStepId: saveStep.id }] }] }] } as unknown as QaReport;
    const trip = flowTrip(place, report);
    const db = trip.items.find((item) => item.type === 'stop' && item.steps.includes(saveStep));
    expect(db).toMatchObject({ state: 'failed', failure: 'The server answered 500.' });
  });

  it('shows beside each arrow what the last test really sent', () => {
    const place = feature('Place order');
    const request = place.steps.find((step) => step.stage === 'request')!;
    const report = { suites: [{ runner: 'flows', checks: [{ id: 'x', title: 'Place order', status: 'passed', featureId: place.id, caseKind: 'happy-path', steps: [{ kind: 'request', label: 'Send to the server', status: 'passed', http: { method: 'POST', url: '/checkout', status: 200, sent: ['productId', 'quantity', 'coupon'] }, featureStepId: request.id }] }] }] } as unknown as QaReport;
    expect([...flowTrip(place, report).links.values()][0]).toBe('sends: productId, quantity · the test sent: productId, quantity, coupon');
    expect([...flowTrip(place).links.values()][0]).toBe('sends: productId, quantity');
  });

  it('names files from where they sit', () => {
    expect(filePurpose('app/checkout/page.tsx', 'screen')).toBe('The /checkout page');
    expect(filePurpose('app/page.tsx', 'screen')).toBe('The home page');
    expect(filePurpose('app/api/coupons/route.ts', 'server')).toBe('The /api/coupons endpoint');
    expect(filePurpose('app/actions/orders.ts', 'server')).toBe('Server code for orders');
    expect(filePurpose('lib/auth.ts', 'server')).toBe('Helper: auth');
    expect(filePurpose('src/app/(shop)/cart/page.tsx', 'screen')).toBe('The /cart page');
  });
});
