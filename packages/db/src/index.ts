import { PrismaClient } from '@prisma/client';

const globalForPrisma = globalThis as unknown as {
  __twiggyPrisma?: PrismaClient;
};

export const prisma =
  globalForPrisma.__twiggyPrisma ??
  new PrismaClient({
    log: process.env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
  });

if (process.env.NODE_ENV !== 'production') {
  globalForPrisma.__twiggyPrisma = prisma;
}

export * from '@prisma/client';
