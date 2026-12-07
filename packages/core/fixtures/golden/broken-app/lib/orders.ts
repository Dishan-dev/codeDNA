import { prisma } from './db';

export async function getUserOrders(userId: string) {
  return prisma.order.findMany({ where: { userId } });
}
