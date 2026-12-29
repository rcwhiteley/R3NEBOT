import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import Database from 'better-sqlite3';
import { and, asc, count, desc, eq, gt, isNotNull, isNull, lte, max, or, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { drawWinners } from './draw.js';
import { channelStats, entries, giveaways, winners } from './schema.js';

export type CreateGiveaway = {
  guildId: string;
  channelId: string;
  creatorId: string;
  distributorId?: string | null;
  name: string;
  prize: string;
  winnerCount: number;
  weighted: boolean;
  endsAt: number;
};

export class Store {
  private readonly sqlite: Database.Database;
  private readonly db;

  constructor(path: string, migrationsFolder = resolve('drizzle')) {
    if (path !== ':memory:') mkdirSync(dirname(resolve(path)), { recursive: true });
    this.sqlite = new Database(path);
    this.sqlite.pragma('foreign_keys = ON');
    this.sqlite.pragma('busy_timeout = 5000');
    if (path !== ':memory:') this.sqlite.pragma('journal_mode = WAL');
    this.db = drizzle(this.sqlite);
    migrate(this.db, { migrationsFolder });
  }

  dispose(): void {
    this.sqlite.close();
  }

  create(input: CreateGiveaway): number {
    return this.db.transaction((tx) => {
      const lastNumber = tx.select({ number: max(giveaways.channelNumber) }).from(giveaways)
        .where(and(eq(giveaways.guildId, input.guildId), eq(giveaways.channelId, input.channelId)))
        .get()?.number ?? 0;
      const result = tx.insert(giveaways).values({
        ...input,
        channelNumber: lastNumber + 1,
        status: 'publishing',
        createdAt: Date.now(),
      }).run();
      return Number(result.lastInsertRowid);
    });
  }

  activate(id: number, messageId: string): void {
    const result = this.db.update(giveaways)
      .set({ messageId, status: 'open' })
      .where(and(eq(giveaways.id, id), eq(giveaways.status, 'publishing'))).run();
    if (result.changes !== 1) throw new Error(`No se pudo activar el sorteo ${id}`);
  }

  cancelPublishing(id: number): void {
    this.db.delete(giveaways).where(and(eq(giveaways.id, id), eq(giveaways.status, 'publishing'))).run();
  }

  get(id: number) {
    return this.db.select().from(giveaways).where(eq(giveaways.id, id)).get();
  }

  getByChannelNumber(guildId: string, channelId: string, channelNumber: number) {
    return this.db.select().from(giveaways).where(and(
      eq(giveaways.guildId, guildId),
      eq(giveaways.channelId, channelId),
      eq(giveaways.channelNumber, channelNumber),
    )).get();
  }

  getByMessage(messageId: string) {
    return this.db.select().from(giveaways).where(eq(giveaways.messageId, messageId)).get();
  }

  join(id: number, userId: string, displayName: string, now = Date.now()): 'joined' | 'already' | 'ended' {
    return this.db.transaction((tx) => {
      const giveaway = tx.select().from(giveaways).where(eq(giveaways.id, id)).get();
      if (!giveaway || giveaway.status !== 'open' || now >= giveaway.endsAt) return 'ended';
      const result = tx.insert(entries).values({ giveawayId: id, userId, displayName, joinedAt: now })
        .onConflictDoNothing().run();
      return result.changes === 1 ? 'joined' : 'already';
    });
  }

  leave(id: number, userId: string, now = Date.now()): 'left' | 'absent' | 'ended' {
    return this.db.transaction((tx) => {
      const giveaway = tx.select().from(giveaways).where(eq(giveaways.id, id)).get();
      if (!giveaway || giveaway.status !== 'open' || now >= giveaway.endsAt) return 'ended';
      const result = tx.delete(entries).where(and(eq(entries.giveawayId, id), eq(entries.userId, userId))).run();
      return result.changes === 1 ? 'left' : 'absent';
    });
  }

  hasEntered(id: number, userId: string): boolean {
    return !!this.db.select({ userId: entries.userId }).from(entries)
      .where(and(eq(entries.giveawayId, id), eq(entries.userId, userId))).get();
  }

  entryCount(id: number): number {
    return this.db.select({ total: count() }).from(entries).where(eq(entries.giveawayId, id)).get()?.total ?? 0;
  }

  entryPage(id: number, page: number, size: number) {
    return this.db.select({ userId: entries.userId, displayName: entries.displayName })
      .from(entries).where(eq(entries.giveawayId, id))
      .orderBy(asc(entries.joinedAt), asc(entries.userId)).limit(size).offset(page * size).all();
  }

  weightedEntrants(id: number) {
    const giveaway = this.get(id);
    if (!giveaway) return [];
    return this.db.select({ userId: entries.userId, weight: channelStats.weight })
      .from(entries)
      .leftJoin(channelStats, and(
        eq(channelStats.guildId, giveaway.guildId),
        eq(channelStats.channelId, giveaway.channelId),
        eq(channelStats.userId, entries.userId),
      ))
      .where(eq(entries.giveawayId, id)).all()
      .map((row) => ({ userId: row.userId, weight: row.weight ?? 1 }));
  }

  userWeight(guildId: string, channelId: string, userId: string): number {
    return this.db.select({ weight: channelStats.weight }).from(channelStats)
      .where(and(eq(channelStats.guildId, guildId), eq(channelStats.channelId, channelId), eq(channelStats.userId, userId)))
      .get()?.weight ?? 1;
  }

  dueIds(now = Date.now()): number[] {
    return this.db.select({ id: giveaways.id }).from(giveaways)
      .where(and(eq(giveaways.status, 'open'), lte(giveaways.endsAt, now)))
      .orderBy(asc(giveaways.endsAt)).limit(50).all().map((row) => row.id);
  }

  pendingWork(now = Date.now()): { dueIds: number[]; unpublishedIds: number[]; unannouncedIds: number[] } {
    const rows = this.db.select({
      id: giveaways.id,
      status: giveaways.status,
      publishedAt: giveaways.publishedAt,
      announcedAt: giveaways.announcedAt,
    }).from(giveaways).where(or(
      and(eq(giveaways.status, 'open'), lte(giveaways.endsAt, now)),
      and(eq(giveaways.status, 'closed'), or(isNull(giveaways.publishedAt), isNull(giveaways.announcedAt))),
    )).orderBy(asc(giveaways.endsAt), asc(giveaways.id)).all();

    const dueIds: number[] = [];
    const unpublishedIds: number[] = [];
    const unannouncedIds: number[] = [];
    for (const row of rows) {
      if (row.status === 'open') dueIds.push(row.id);
      else {
        if (row.publishedAt === null) unpublishedIds.push(row.id);
        if (row.announcedAt === null) unannouncedIds.push(row.id);
      }
    }
    return { dueIds, unpublishedIds, unannouncedIds };
  }

  activeIds(now = Date.now()): number[] {
    return this.db.select({ id: giveaways.id }).from(giveaways)
      .where(and(eq(giveaways.status, 'open'), gt(giveaways.endsAt, now), isNotNull(giveaways.messageId)))
      .all().map((row) => row.id);
  }

  unpublishedIds(): number[] {
    return this.db.select({ id: giveaways.id }).from(giveaways)
      .where(and(eq(giveaways.status, 'closed'), sql`${giveaways.publishedAt} is null`))
      .orderBy(asc(giveaways.closedAt)).limit(50).all().map((row) => row.id);
  }

  unannouncedIds(): number[] {
    return this.db.select({ id: giveaways.id }).from(giveaways)
      .where(and(eq(giveaways.status, 'closed'), isNull(giveaways.announcedAt)))
      .orderBy(asc(giveaways.closedAt)).limit(50).all().map((row) => row.id);
  }

  markAnnounced(id: number): void {
    this.db.update(giveaways).set({ announcedAt: Date.now() })
      .where(and(eq(giveaways.id, id), isNull(giveaways.announcedAt))).run();
  }

  settle(id: number, now = Date.now(), force = false): boolean {
    return this.db.transaction((tx) => {
      const giveaway = tx.select().from(giveaways).where(eq(giveaways.id, id)).get();
      if (!giveaway || giveaway.status !== 'open' || (!force && now < giveaway.endsAt)) return false;

      const participants = tx.select({
        userId: entries.userId,
        displayName: entries.displayName,
        weight: channelStats.weight,
      }).from(entries).leftJoin(channelStats, and(
        eq(channelStats.guildId, giveaway.guildId),
        eq(channelStats.channelId, giveaway.channelId),
        eq(channelStats.userId, entries.userId),
      )).where(eq(entries.giveawayId, id)).all();

      const selected = drawWinners(
        participants.map((entry) => ({ ...entry, weight: entry.weight ?? 1 })),
        giveaway.winnerCount,
        giveaway.weighted,
      );
      const selectedIds = new Set(selected.map((entry) => entry.userId));
      for (const entry of selected) {
        tx.insert(winners).values({ giveawayId: id, userId: entry.userId }).run();
      }

      if (giveaway.weighted) {
        for (const entry of participants) {
          const won = selectedIds.has(entry.userId);
          tx.insert(channelStats).values({
            guildId: giveaway.guildId,
            channelId: giveaway.channelId,
            userId: entry.userId,
            displayName: entry.displayName,
            participations: 1,
            wins: won ? 1 : 0,
            weight: won ? 1 : 2,
          }).onConflictDoUpdate({
            target: [channelStats.guildId, channelStats.channelId, channelStats.userId],
            set: {
              displayName: entry.displayName,
              participations: sql`${channelStats.participations} + 1`,
              wins: sql`${channelStats.wins} + ${won ? 1 : 0}`,
              weight: won ? 1 : sql`${channelStats.weight} + 1`,
            },
          }).run();
        }
      }

      tx.update(giveaways).set({ status: 'closed', closedAt: now })
        .where(and(eq(giveaways.id, id), eq(giveaways.status, 'open'))).run();
      return true;
    });
  }

  winnerIds(id: number): string[] {
    return this.winnerRows(id).map((row) => row.userId);
  }

  winnerRows(id: number) {
    return this.db.select({
      userId: winners.userId,
      displayName: entries.displayName,
      paidAt: winners.paidAt,
    }).from(winners).innerJoin(entries, and(
      eq(entries.giveawayId, winners.giveawayId),
      eq(entries.userId, winners.userId),
    )).where(eq(winners.giveawayId, id)).orderBy(asc(winners.userId)).all();
  }

  toggleWinnerPaid(id: number, winnerUserId: string, actorUserId: string, now = Date.now()): 'paid' | 'unpaid' | 'forbidden' | 'missing' | 'open' {
    return this.db.transaction((tx) => {
      const giveaway = tx.select().from(giveaways).where(eq(giveaways.id, id)).get();
      if (!giveaway) return 'missing';
      if (giveaway.status !== 'closed') return 'open';
      if (actorUserId !== (giveaway.distributorId ?? giveaway.creatorId)) return 'forbidden';
      const winner = tx.select().from(winners).where(and(eq(winners.giveawayId, id), eq(winners.userId, winnerUserId))).get();
      if (!winner) return 'missing';
      const paidAt = winner.paidAt === null ? now : null;
      tx.update(winners).set({ paidAt })
        .where(and(eq(winners.giveawayId, id), eq(winners.userId, winnerUserId))).run();
      tx.update(giveaways).set({ publishedAt: null }).where(eq(giveaways.id, id)).run();
      return paidAt === null ? 'unpaid' : 'paid';
    });
  }

  markPublished(id: number): void {
    this.db.update(giveaways).set({ publishedAt: Date.now() })
      .where(and(eq(giveaways.id, id), eq(giveaways.status, 'closed'))).run();
  }

  historyCount(guildId: string, channelId: string): number {
    return this.db.select({ total: count() }).from(channelStats)
      .where(and(eq(channelStats.guildId, guildId), eq(channelStats.channelId, channelId)))
      .get()?.total ?? 0;
  }

  historyPage(guildId: string, channelId: string, page: number, size: number) {
    return this.db.select().from(channelStats)
      .where(and(eq(channelStats.guildId, guildId), eq(channelStats.channelId, channelId)))
      .orderBy(desc(channelStats.wins), desc(channelStats.participations), asc(channelStats.userId))
      .limit(size).offset(page * size).all();
  }
}
