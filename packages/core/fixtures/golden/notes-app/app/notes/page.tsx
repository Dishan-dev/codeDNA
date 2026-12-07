import { FolderPicker } from '@/components/folder-picker';
import { ExportButton } from '@/components/export-button';

export default function NotesPage() {
  return (
    <main>
      <FolderPicker fromId="inbox" toId="archive" />
      <ExportButton />
    </main>
  );
}
