import { describe, expect, it } from 'vitest';
import { checkAnswer, namesIn, validFailureWording } from './explain.js';

const packet = {
  names: ['app/actions/orders.ts', 'placeOrder', 'productId', '/notes/[id]', '/api/orders', 'session'],
  facts: { file: 'app/actions/orders.ts', checks: ['signed-in: session.user.id'], rules: ['quantity must be at least 1'], component: 'CheckoutForm' },
};

describe('namesIn', () => {
  it('finds every kind of code name', () => {
    const names = namesIn('`getUser` reads lib/db.ts from /api/users via OrderForm, prisma.order.create() and STRIPE_SECRET; also user_id and saveDraft(');
    expect(names).toEqual(expect.arrayContaining(['getUser', 'lib/db.ts', '/api/users', 'OrderForm', 'prisma.order.create', 'STRIPE_SECRET', 'user_id', 'saveDraft']));
  });

  it('leaves plain English and product names alone', () => {
    expect(namesIn('It uses JavaScript on GitHub with Next.js, e.g. to save the order. Then it shows a message (on the page).')).toEqual([]);
  });
});

describe('QA wording', () => {
  it('keeps the recorded HTTP result and rejects a new verdict or proposed fix', () => {
    const facts = { status: 500 };
    expect(validFailureWording('The server returned HTTP 500 during the request.', facts)).toBe(true);
    expect(validFailureWording('The server returned HTTP 200.', facts)).toBe(false);
    expect(validFailureWording('The form submission went through.', facts)).toBe(false);
    expect(validFailureWording('The test passed.', facts)).toBe(false);
    expect(validFailureWording('The request failed because the database is down.', facts)).toBe(false);
    expect(validFailureWording('Fix: change the handler.', facts)).toBe(false);
  });
});

describe('checkAnswer (grounding)', () => {
  it('lets through names the packet holds, in its names or written in its facts', () => {
    expect(checkAnswer('placeOrder in orders.ts saves the productId.', packet)).toEqual({ ok: true });
    expect(checkAnswer('It checks session.user.id first, then shows CheckoutForm.', packet)).toEqual({ ok: true });
    expect(checkAnswer('It opens /notes/42 after saving.', packet)).toEqual({ ok: true });
  });

  it('catches a made-up file, function, route, field, component or constant', () => {
    expect(checkAnswer('It calls chargeCard() in lib/stripe.ts.', packet)).toMatchObject({ ok: false, unknown: expect.arrayContaining(['chargeCard', 'lib/stripe.ts']) });
    expect(checkAnswer('It posts to /api/payments.', packet)).toMatchObject({ ok: false, unknown: ['/api/payments'] });
    expect(checkAnswer('It reads the discount_code field.', packet)).toMatchObject({ ok: false, unknown: ['discount_code'] });
    expect(checkAnswer('It shows PaymentModal.', packet)).toMatchObject({ ok: false, unknown: ['PaymentModal'] });
    expect(checkAnswer('It needs STRIPE_SECRET.', packet)).toMatchObject({ ok: false, unknown: ['STRIPE_SECRET'] });
    expect(checkAnswer('It writes prisma.payment.', packet)).toMatchObject({ ok: false, unknown: ['prisma.payment'] });
  });

  it('does not treat a [param] route as matching a different route', () => {
    expect(checkAnswer('It opens /notes/42/edit.', packet)).toMatchObject({ ok: false });
  });

  it('rejects invented member expressions, renamed identifiers, and schema labels as facts', () => {
    expect(checkAnswer('It reads session.productId.', packet)).toMatchObject({ ok: false, unknown: ['session.productId'] });
    expect(checkAnswer('The function `PlaceOrder` saves it.', packet)).toMatchObject({ ok: false });
    expect(checkAnswer('It calls file().', packet)).toMatchObject({ ok: false, unknown: ['file'] });
  });
});
