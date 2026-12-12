const addresses = new Map();

export async function POST(request) {
  const { email } = await request.json();
  // Keep signup records for one case, including the attempt after reopening the form.
  const run = request.headers.get('x-codedna-qa');
  const key = JSON.stringify([run, email]);
  if (addresses.has(key)) return Response.json({ error: 'Email already registered' }, { status: 409 });
  addresses.set(key, true);
  return Response.json({ accountCreated: true }, { status: 201 });
}
