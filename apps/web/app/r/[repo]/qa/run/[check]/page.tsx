import { RunReplay } from '@/components/run-replay';

export const metadata = { title: 'Test run' };

export default async function RunPage({ params }: { params: Promise<{ check: string }> }) {
  const { check } = await params;
  return <RunReplay checkId={decodeURIComponent(check)} />;
}
