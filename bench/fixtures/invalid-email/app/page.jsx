'use client';

import { useState } from 'react';

export default function Page() {
  const [outcome, setOutcome] = useState('');
  const [sending, setSending] = useState(false);
  async function submitSignup(event) {
    event.preventDefault();
    const { email } = Object.fromEntries(new FormData(event.currentTarget));
    setSending(true);
    const response = await fetch('/api/signup', { method: 'POST', body: JSON.stringify({ email }) });
    setSending(false);
    setOutcome(response.ok ? 'created' : 'duplicate');
  }
  return <form onSubmit={submitSignup}>
    <label>Email <input name="email" required /></label>
    <button type="submit" disabled={sending}>Sign up</button>
    {outcome === 'created' && <p>Account created.</p>}
    {outcome === 'duplicate' && <p role="alert">That email is already registered.</p>}
  </form>;
}
