import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, type Giveaway as PgGiveaway } from './generated/prisma/client.js';
import { drawWinners } from './draw.js';
import type { Giveaway } from './schema.js';

export type CreateGiveaway = {
  guildId: string; channelId: string; creatorId: string; distributorId?: string | null;
  name: string; prize: string; winnerCount: number; weighted: boolean; endsAt: number;
};

function asGiveaway(row: PgGiveaway): Giveaway {
  return { ...row, endsAt: Number(row.endsAt), createdAt: Number(row.createdAt),
    closedAt: row.closedAt === null ? null : Number(row.closedAt),
    publishedAt: row.publishedAt === null ? null : Number(row.publishedAt),
    announcedAt: row.announcedAt === null ? null : Number(row.announcedAt) };
}

export class Store {
  private readonly db: PrismaClient;

  constructor(url = process.env.DATABASE_URL) {
    if (!url) throw new Error('Configura DATABASE_URL con la conexión PostgreSQL.');
    this.db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url, max: 5, connectionTimeoutMillis: 5_000 }) });
  }
  async connect(): Promise<void> { await this.db.$connect(); }
  async dispose(): Promise<void> { await this.db.$disconnect(); }

  async create(input: CreateGiveaway): Promise<number> {
    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${input.guildId}), hashtext(${input.channelId}))::text`;
      const last = await tx.giveaway.findFirst({ where: { guildId: input.guildId, channelId: input.channelId },
        orderBy: { channelNumber: 'desc' }, select: { channelNumber: true } });
      const row = await tx.giveaway.create({ data: { ...input, endsAt: BigInt(input.endsAt),
        channelNumber: (last?.channelNumber ?? 0) + 1, status: 'publishing', createdAt: BigInt(Date.now()) } });
      return row.id;
    });
  }
  async activate(id: number, messageId: string): Promise<void> {
    const result = await this.db.giveaway.updateMany({ where: { id, status: 'publishing' }, data: { messageId, status: 'open' } });
    if (result.count !== 1) throw new Error(`No se pudo activar el sorteo ${id}`);
  }
  async cancelPublishing(id: number): Promise<void> {
    await this.db.giveaway.deleteMany({ where: { id, status: 'publishing' } });
  }
  async get(id: number): Promise<Giveaway | undefined> {
    const row = await this.db.giveaway.findUnique({ where: { id } });
    return row ? asGiveaway(row) : undefined;
  }
  async getByChannelNumber(guildId: string, channelId: string, channelNumber: number): Promise<Giveaway | undefined> {
    const row = await this.db.giveaway.findUnique({ where: { guildId_channelId_channelNumber: { guildId, channelId, channelNumber } } });
    return row ? asGiveaway(row) : undefined;
  }
  async getByMessage(messageId: string): Promise<Giveaway | undefined> {
    const row = await this.db.giveaway.findUnique({ where: { messageId } });
    return row ? asGiveaway(row) : undefined;
  }

  async join(id: number, userId: string, displayName: string, now = Date.now()): Promise<'joined' | 'already' | 'ended'> {
    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM giveaways WHERE id = ${id} FOR UPDATE`;
      const row = await tx.giveaway.findUnique({ where: { id } });
      if (!row || row.status !== 'open' || now >= Number(row.endsAt)) return 'ended';
      const result = await tx.entry.createMany({ data: [{ giveawayId: id, userId, displayName, joinedAt: BigInt(now) }], skipDuplicates: true });
      return result.count === 1 ? 'joined' : 'already';
    });
  }
  async leave(id: number, userId: string, now = Date.now()): Promise<'left' | 'absent' | 'ended'> {
    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM giveaways WHERE id = ${id} FOR UPDATE`;
      const row = await tx.giveaway.findUnique({ where: { id } });
      if (!row || row.status !== 'open' || now >= Number(row.endsAt)) return 'ended';
      const result = await tx.entry.deleteMany({ where: { giveawayId: id, userId } });
      return result.count === 1 ? 'left' : 'absent';
    });
  }
  async hasEntered(id: number, userId: string): Promise<boolean> {
    return (await this.db.entry.findUnique({ where: { giveawayId_userId: { giveawayId: id, userId } } })) !== null;
  }
  async entryCount(id: number): Promise<number> { return this.db.entry.count({ where: { giveawayId: id } }); }
  async entryPage(id: number, page: number, size: number): Promise<{ userId: string; displayName: string }[]> {
    return this.db.entry.findMany({ where: { giveawayId: id }, orderBy: [{ joinedAt: 'asc' }, { userId: 'asc' }],
      skip: page * size, take: size, select: { userId: true, displayName: true } });
  }
  async weightedEntrants(id: number): Promise<{ userId: string; weight: number }[]> {
    const giveaway = await this.db.giveaway.findUnique({ where: { id } });
    if (!giveaway) return [];
    const entrants = await this.db.entry.findMany({ where: { giveawayId: id }, select: { userId: true } });
    if (!entrants.length) return [];
    const stats = await this.db.channelStat.findMany({ where: { guildId: giveaway.guildId, channelId: giveaway.channelId,
      userId: { in: entrants.map((row) => row.userId) } }, select: { userId: true, weight: true } });
    const weights = new Map(stats.map((row) => [row.userId, row.weight]));
    return entrants.map((row) => ({ userId: row.userId, weight: weights.get(row.userId) ?? 1 }));
  }
  async userWeight(guildId: string, channelId: string, userId: string): Promise<number> {
    const row = await this.db.channelStat.findUnique({ where: { guildId_channelId_userId: { guildId, channelId, userId } } });
    return row?.weight ?? 1;
  }

  async pendingWork(now = Date.now()): Promise<{ dueIds: number[]; unpublishedIds: number[]; unannouncedIds: number[] }> {
    const rows = await this.db.giveaway.findMany({ where: { OR: [
      { status: 'open', endsAt: { lte: BigInt(now) } },
      { status: 'closed', OR: [{ publishedAt: null }, { announcedAt: null }] },
    ] }, select: { id: true, status: true, publishedAt: true, announcedAt: true },
    orderBy: [{ endsAt: 'asc' }, { id: 'asc' }] });
    const dueIds: number[] = [], unpublishedIds: number[] = [], unannouncedIds: number[] = [];
    for (const row of rows) {
      if (row.status === 'open') dueIds.push(row.id);
      else {
        if (row.publishedAt === null) unpublishedIds.push(row.id);
        if (row.announcedAt === null) unannouncedIds.push(row.id);
      }
    }
    return { dueIds, unpublishedIds, unannouncedIds };
  }
  async activeIds(now = Date.now()): Promise<number[]> {
    const rows = await this.db.giveaway.findMany({ where: { status: 'open', endsAt: { gt: BigInt(now) }, messageId: { not: null } }, select: { id: true } });
    return rows.map((row) => row.id);
  }
  async markAnnounced(id: number): Promise<void> {
    await this.db.giveaway.updateMany({ where: { id, announcedAt: null }, data: { announcedAt: BigInt(Date.now()) } });
  }

  async settle(id: number, now = Date.now(), force = false): Promise<boolean> {
    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM giveaways WHERE id = ${id} FOR UPDATE`;
      const giveaway = await tx.giveaway.findUnique({ where: { id } });
      if (!giveaway || giveaway.status !== 'open' || (!force && now < Number(giveaway.endsAt))) return false;
      const participants = await tx.entry.findMany({ where: { giveawayId: id } });
      const stats = giveaway.weighted && participants.length ? await tx.channelStat.findMany({ where: { guildId: giveaway.guildId, channelId: giveaway.channelId,
        userId: { in: participants.map((row) => row.userId) } }, select: { userId: true, weight: true } }) : [];
      const weights = new Map(stats.map((row) => [row.userId, row.weight]));
      const selected = drawWinners(participants.map((row) => ({ userId: row.userId, weight: weights.get(row.userId) ?? 1 })),
        giveaway.winnerCount, giveaway.weighted);
      const selectedIds = new Set(selected.map((row) => row.userId));
      if (selected.length) await tx.winner.createMany({ data: selected.map((row) => ({ giveawayId: id, userId: row.userId })) });
      if (giveaway.weighted && participants.length) {
        const changes = JSON.stringify(participants.map((entry) => ({
          user_id: entry.userId, display_name: entry.displayName, won: selectedIds.has(entry.userId),
        })));
        await tx.$executeRaw`
          INSERT INTO channel_stats (guild_id, channel_id, user_id, display_name, participations, wins, weight)
          SELECT ${giveaway.guildId}, ${giveaway.channelId}, item.user_id, item.display_name,
            1, CASE WHEN item.won THEN 1 ELSE 0 END, CASE WHEN item.won THEN 1 ELSE 2 END
          FROM jsonb_to_recordset(CAST(${changes} AS jsonb)) AS item(user_id text, display_name text, won boolean)
          ON CONFLICT (guild_id, channel_id, user_id) DO UPDATE SET
            display_name = EXCLUDED.display_name,
            participations = channel_stats.participations + 1,
            wins = channel_stats.wins + EXCLUDED.wins,
            weight = CASE WHEN EXCLUDED.wins = 1 THEN 1 ELSE channel_stats.weight + 1 END`;
      }
      await tx.giveaway.update({ where: { id }, data: { status: 'closed', closedAt: BigInt(now) } });
      return true;
    }, { timeout: 60_000 });
  }
  async winnerIds(id: number): Promise<string[]> {
    const rows = await this.db.winner.findMany({ where: { giveawayId: id }, orderBy: { userId: 'asc' }, select: { userId: true } });
    return rows.map((row) => row.userId);
  }
  async winnerRows(id: number): Promise<{ userId: string; displayName: string; paidAt: number | null }[]> {
    const rows = await this.db.winner.findMany({ where: { giveawayId: id }, orderBy: { userId: 'asc' } });
    if (!rows.length) return [];
    const entries = await this.db.entry.findMany({ where: { giveawayId: id, userId: { in: rows.map((row) => row.userId) } },
      select: { userId: true, displayName: true } });
    const names = new Map(entries.map((row) => [row.userId, row.displayName]));
    return rows.map((row) => ({ userId: row.userId, displayName: names.get(row.userId) ?? row.userId,
      paidAt: row.paidAt === null ? null : Number(row.paidAt) }));
  }
  async toggleWinnerPaid(id: number, winnerUserId: string, actorUserId: string, now = Date.now()): Promise<'paid' | 'unpaid' | 'forbidden' | 'missing' | 'open'> {
    return this.db.$transaction(async (tx) => {
      const giveaway = await tx.giveaway.findUnique({ where: { id } });
      if (!giveaway) return 'missing';
      if (giveaway.status !== 'closed') return 'open';
      if (actorUserId !== (giveaway.distributorId ?? giveaway.creatorId)) return 'forbidden';
      await tx.$queryRaw`SELECT user_id FROM winners WHERE giveaway_id = ${id} AND user_id = ${winnerUserId} FOR UPDATE`;
      const winner = await tx.winner.findUnique({ where: { giveawayId_userId: { giveawayId: id, userId: winnerUserId } } });
      if (!winner) return 'missing';
      const paidAt = winner.paidAt === null ? BigInt(now) : null;
      await tx.winner.update({ where: { giveawayId_userId: { giveawayId: id, userId: winnerUserId } }, data: { paidAt } });
      await tx.giveaway.update({ where: { id }, data: { publishedAt: null } });
      return paidAt === null ? 'unpaid' : 'paid';
    });
  }
  async markPublished(id: number): Promise<void> {
    await this.db.giveaway.updateMany({ where: { id, status: 'closed' }, data: { publishedAt: BigInt(Date.now()) } });
  }
  async historyCount(guildId: string, channelId: string): Promise<number> {
    return this.db.channelStat.count({ where: { guildId, channelId } });
  }
  async historyPage(guildId: string, channelId: string, page: number, size: number): Promise<{
    guildId: string; channelId: string; userId: string; displayName: string; participations: number; wins: number; weight: number;
  }[]> {
    return this.db.channelStat.findMany({ where: { guildId, channelId },
      orderBy: [{ wins: 'desc' }, { participations: 'desc' }, { userId: 'asc' }], skip: page * size, take: size });
  }
}
