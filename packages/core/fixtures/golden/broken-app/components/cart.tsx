'use client';

export function Cart({ endpoint }: { endpoint: string }) {
  return (
    <div>
      <button onClick={() => fetch('/api/orders', { method: 'POST' })}>Checkout</button>
      <button onClick={() => fetch('/api/cart/clear', { method: 'POST' })}>Clear cart</button>
      <button onClick={() => fetch(endpoint)}>Refresh</button>
    </div>
  );
}
