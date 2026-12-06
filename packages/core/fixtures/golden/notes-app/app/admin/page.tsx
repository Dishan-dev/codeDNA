'use client';
import { purgeTrash } from '@/lib/actions';

export default function AdminPage() {
  return <button onClick={() => purgeTrash()}>Empty trash</button>;
}
