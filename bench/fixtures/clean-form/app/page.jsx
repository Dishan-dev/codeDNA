'use client';

import { useState } from 'react';

export default function Page() {
  const [message, setMessage] = useState('');
  const [sending, setSending] = useState(false);
  async function submitNote(event) {
    event.preventDefault();
    const { note } = Object.fromEntries(new FormData(event.currentTarget));
    setSending(true);
    const response = await fetch('/api/notes', { method: 'POST', body: JSON.stringify({ note }) });
    setSending(false);
    setMessage(response.ok ? 'Note saved.' : 'Enter a note first.');
  }
  return <form onSubmit={submitNote}>
    <label>Note <input name="note" required /></label>
    <button type="submit" disabled={sending}>Save note</button>
    <p role="status">{message}</p>
  </form>;
}
