'use server';
import { prisma } from '@/lib/db';
import { notFound } from 'next/navigation';
import { getUserOrders } from '@/lib/orders';

export async function renameUser(id: string, name: string) {
  const user = await prisma.user.findUnique({ where: { id } });
  if (!user) notFound();
  await prisma.user.update({ where: { id }, data: { name } });
}

export async function reorder(userId: string) {
  const orders = await getUserOrders(userId);
  await prisma.order.create({ data: { userId, items: orders.length } });
}
