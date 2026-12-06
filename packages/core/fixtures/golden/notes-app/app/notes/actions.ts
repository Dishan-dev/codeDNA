'use server';
import { getServerSession } from 'next-auth';
import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { authOptions } from '@/lib/auth-options';
import { db } from '@/lib/db';

const NoteSchema = z.object({ title: z.string().min(1).max(80) });

export async function renameNote(noteId: string, formData: FormData) {
  const session = await getServerSession(authOptions);
  if (!session) redirect('/login');
  const parsed = NoteSchema.safeParse({ title: formData.get('title') });
  if (!parsed.success) return { error: 'Title is required.' };
  const note = await db.note.findUnique({ where: { id: noteId } });
  if (!note) return { error: 'Note not found.' };
  if (note.ownerId !== session.user.id) return { error: 'Not your note.' };
  await db.note.update({ where: { id: noteId }, data: { title: parsed.data.title } });
  revalidatePath('/notes');
}

export async function moveNotes(fromId: string, toId: string) {
  const session = await getServerSession(authOptions);
  if (!session) redirect('/login');
  await db.$transaction(async (tx) => {
    await tx.folder.update({ where: { id: fromId }, data: { count: { decrement: 1 } } });
    await tx.folder.update({ where: { id: toId }, data: { count: { increment: 1 } } });
  });
}

async function purgeTrash() {
  const session = await getServerSession(authOptions);
  if (session?.user.role !== 'admin') redirect('/');
  await db.note.deleteMany({ where: { trashed: true } });
}

export { purgeTrash };
