import { FileCard } from '@/components/file-card';

export const metadata = { title: 'File' };

export default async function Page({ params }: { params: Promise<{ path: string[] }> }) {
  const { path } = await params;
  return <FileCard path={path.map(decodeURIComponent).join('/')} />;
}
