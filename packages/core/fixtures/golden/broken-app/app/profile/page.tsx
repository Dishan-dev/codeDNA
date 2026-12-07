'use client';
import { renameUser, reorder } from '../actions';
import { track } from '@/lib/analytics';

export default function ProfilePage() {
  return (
    <main>
      <button onClick={() => renameUser('u1', 'Ada')}>Rename</button>
      <button onClick={() => reorder('u1')}>Order again</button>
      <button onClick={() => track('clicked')}>Track</button>
    </main>
  );
}
