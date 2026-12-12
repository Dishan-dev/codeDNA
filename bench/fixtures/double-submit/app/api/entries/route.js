const entries = [];

export async function POST(request) {
  const { title } = await request.json();
  if (!title.trim()) return Response.json({ error: 'Title is required' }, { status: 400 });
  entries.push({ title });
  return Response.json({ id: entries.length }, { status: 201 });
}
