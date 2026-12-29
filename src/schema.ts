import { index, integer, primaryKey, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

export const giveaways = sqliteTable('giveaways', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  guildId: text('guild_id').notNull(),
  channelId: text('channel_id').notNull(),
  channelNumber: integer('channel_number').notNull().default(0),
  messageId: text('message_id'),
  creatorId: text('creator_id').notNull(),
  distributorId: text('distributor_id'),
  name: text('name').notNull(),
  prize: text('prize').notNull(),
  winnerCount: integer('winner_count').notNull(),
  weighted: integer('weighted', { mode: 'boolean' }).notNull(),
  endsAt: integer('ends_at').notNull(),
  status: text('status', { enum: ['publishing', 'open', 'closed'] }).notNull(),
  createdAt: integer('created_at').notNull(),
  closedAt: integer('closed_at'),
  publishedAt: integer('published_at'),
  announcedAt: integer('announced_at'),
  renderedAt: integer('rendered_at'),
}, (table) => [
  uniqueIndex('giveaways_message_id_unique').on(table.messageId),
  uniqueIndex('giveaways_channel_number_unique').on(table.guildId, table.channelId, table.channelNumber),
  index('giveaways_due_idx').on(table.status, table.endsAt),
]);

export const entries = sqliteTable('entries', {
  giveawayId: integer('giveaway_id').notNull().references(() => giveaways.id, { onDelete: 'cascade' }),
  userId: text('user_id').notNull(),
  displayName: text('display_name').notNull(),
  joinedAt: integer('joined_at').notNull(),
}, (table) => [
  primaryKey({ columns: [table.giveawayId, table.userId] }),
  index('entries_giveaway_joined_idx').on(table.giveawayId, table.joinedAt),
]);

export const winners = sqliteTable('winners', {
  giveawayId: integer('giveaway_id').notNull().references(() => giveaways.id, { onDelete: 'cascade' }),
  userId: text('user_id').notNull(),
  paidAt: integer('paid_at'),
}, (table) => [primaryKey({ columns: [table.giveawayId, table.userId] })]);

export const channelStats = sqliteTable('channel_stats', {
  guildId: text('guild_id').notNull(),
  channelId: text('channel_id').notNull(),
  userId: text('user_id').notNull(),
  displayName: text('display_name').notNull(),
  participations: integer('participations').notNull().default(0),
  wins: integer('wins').notNull().default(0),
  weight: integer('weight').notNull().default(1),
}, (table) => [
  primaryKey({ columns: [table.guildId, table.channelId, table.userId] }),
  index('channel_stats_ranking_idx').on(table.guildId, table.channelId, table.wins),
]);

export type Giveaway = typeof giveaways.$inferSelect;
export type Entry = typeof entries.$inferSelect;
export type ChannelStat = typeof channelStats.$inferSelect;
