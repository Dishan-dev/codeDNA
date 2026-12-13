export async function POST(request) {
  const { note } = await request.json();
  if (!note.trim()) return Response.json({ error: 'Note is required' }, { status: 400 });
  return Response.json({ saved: true }, { status: 201 });
}
