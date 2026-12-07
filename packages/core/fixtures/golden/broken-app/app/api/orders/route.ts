import { withRateLimit } from '@/lib/rate-limit';
import { prisma } from '@/lib/db';

export const POST = withRateLimit(async (request: Request) => {
  const body = await request.json();
  await prisma.order.create({ data: body });
  return Response.json({ ok: true });
});
