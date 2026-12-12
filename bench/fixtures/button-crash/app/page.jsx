'use client';

export default function Page() {
  function showSummary() {
    throw new Error('The summary could not be displayed.');
  }
  return <button type="button" onClick={showSummary}>Show summary</button>;
}
