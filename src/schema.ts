import type { Giveaway as PgGiveaway } from './generated/prisma/client.js';

export type Giveaway = Omit<PgGiveaway, 'endsAt' | 'createdAt' | 'closedAt' | 'publishedAt' | 'announcedAt'> & {
  endsAt: number; createdAt: number; closedAt: number | null;
  publishedAt: number | null; announcedAt: number | null;
};
