import { renameNote } from '../actions';

export default async function NotePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const rename = renameNote.bind(null, id);
  return (
    <form action={rename}>
      <input name="title" />
      <button type="submit">Rename note</button>
    </form>
  );
}
