import { FlowTrip } from '@/components/flow-trip';

export const metadata = { title: 'Flow' };

export default async function FlowPage({ params }: { params: Promise<{ flow: string }> }) {
  const { flow } = await params;
  return <FlowTrip slug={decodeURIComponent(flow)} />;
}
