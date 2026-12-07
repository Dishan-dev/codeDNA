import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth-options';
import { db } from '@/lib/db';

async function handler() {
  const session = await getServerSession(authOptions);
  if (!session) return Response.json({ error: 'Sign in first' }, { status: 401 });
  const notes = await db.note.findMany({ where: { ownerId: session.user.id } });
  return Response.json(notes);
}

export { handler as GET };
