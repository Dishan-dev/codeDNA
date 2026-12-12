'use client';

import { useState } from 'react';

export default function Page() {
  const [message, setMessage] = useState('');
  async function addEntry(event) {
    event.preventDefault();
    const { title } = Object.fromEntries(new FormData(event.currentTarget));
    const response = await fetch('/api/entries', { method: 'POST', body: JSON.stringify({ title }) });
    setMessage(response.ok ? 'Entry added.' : 'Could not add your entry.');
  }
  return <form onSubmit={addEntry}>
    <label>Title <input name="title" required /></label>
    <button type="submit">Add entry</button>
    <p role="status">{message}</p>
  </form>;
}
