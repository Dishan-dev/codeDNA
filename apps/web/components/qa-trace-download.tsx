'use client';
import { useState } from 'react';
import { qaTracePath } from '@codedna/shared';
import { cn } from '@/lib/utils';
import { useRepo } from './repo-shell';
import { focus } from './ui';

export function QaTraceDownload({ trace }: { trace: string | undefined }) {
  const { bundle } = useRepo();
  const [state, setState] = useState<'idle' | 'loading' | 'failed'>('idle');
  const path = qaTracePath(trace);
  if (!path || bundle.source !== 'local') return null;

  const download = async () => {
    setState('loading');
    const id = encodeURIComponent(bundle.id);
    try {
      const session = await fetch(`/api/local/qa-session/${id}`, { cache: 'no-store', signal: AbortSignal.timeout(10_000) });
      if (!session.ok) throw new Error('CodeDNA is unavailable.');
      const { token } = await session.json() as { token?: unknown };
      if (typeof token !== 'string') throw new Error('CodeDNA has no active session.');
      const response = await fetch(`/api/local/qa-trace/${id}/${path}`, { headers: { 'X-CodeDNA-Token': token }, signal: AbortSignal.timeout(30_000) });
      if (!response.ok) throw new Error('The trace is unavailable.');
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement('a');
      link.href = url;
      link.download = path.split('/').at(-1)!;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      setState('idle');
    } catch {
      setState('failed');
    }
  };

  return (
    <span>
      <button type="button" disabled={state === 'loading'} onClick={() => void download()} className={cn('rounded text-[12.5px] font-medium text-accent hover:underline disabled:text-muted', focus)}>
        {state === 'loading' ? 'Downloading browser trace…' : 'Download browser trace'}
      </button>
      {state === 'failed' ? <span className="ml-2 text-[12.5px] text-muted" role="status">This trace could not be downloaded. Check that CodeDNA is running and the archive is still in your project.</span> : null}
    </span>
  );
}
