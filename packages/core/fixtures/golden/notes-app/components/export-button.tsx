'use client';

export function ExportButton() {
  async function download() {
    const response = await fetch('/api/notes/export');
    return response.blob();
  }
  return <button onClick={download}>Export notes</button>;
}
