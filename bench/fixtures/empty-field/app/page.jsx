'use client';

import { useState } from 'react';

export default function Page() {
  const [message, setMessage] = useState('');
  async function submitNote(event) {
    event.preventDefault();
    const { note } = Object.fromEntries(new FormData(event.currentTarget));
    const response = await fetch('/api/notes', { method: 'POST', body: JSON.stringify({ note }) });
    setMessage(response.ok ? 'Note saved.' : 'Could not save your note.');
  }
  return <form onSubmit={submitNote}>
    <label>Note <input name="note" /></label>
    <button type="submit">Save note</button>
    <p role="status">{message}</p>
  </form>;
}
