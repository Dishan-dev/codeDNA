'use client';
import { useCallback } from 'react';
import { moveNotes } from '@/app/notes/actions';

export function FolderPicker({ fromId, toId }: { fromId: string; toId: string }) {
  const onMove = useCallback(async () => {
    await moveNotes(fromId, toId);
  }, [fromId, toId]);
  return <button onClick={onMove}>Move notes</button>;
}
