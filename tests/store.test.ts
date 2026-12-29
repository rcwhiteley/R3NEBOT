import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { Pool } from 'pg';
import { Store } from '../src/store.js';

const databaseUrl = process.env.TEST_DATABASE_URL;

async function removeTestGuild(guildId: string): Promise<void> {
  const pool = new Pool({ connectionString: databaseUrl, max: 1 });
  try {
    await pool.query('DELETE FROM giveaways WHERE guild_id = $1', [guildId]);
    await pool.query('DELETE FROM channel_stats WHERE guild_id = $1', [guildId]);
  } finally { await pool.end(); }
}

test('Prisma en PostgreSQL: pesos, historial y sorteos sin peso', { skip: !databaseUrl }, async () => {
  const store = new Store(databaseUrl);
  const guildId = randomUUID();
  const channelId = randomUUID();
  try {
    await store.connect();
    const weighted = await store.create({ guildId, channelId, creatorId: 'admin', name: 'Con peso',
      prize: 'Premio', winnerCount: 1, weighted: true, endsAt: Date.now() + 60_000 });
    assert.equal((await store.get(weighted))?.channelNumber, 1);
    await store.activate(weighted, randomUUID());
    assert.equal(await store.join(weighted, 'a', 'Ana'), 'joined');
    assert.equal(await store.join(weighted, 'b', 'Beto'), 'joined');
    assert.equal(await store.join(weighted, 'a', 'Ana'), 'already');
    assert.equal(await store.settle(weighted, Date.now(), true), true);
    assert.equal(await store.settle(weighted, Date.now(), true), false);
    const winner = (await store.winnerIds(weighted))[0]!;
    const loser = winner === 'a' ? 'b' : 'a';
    assert.equal(await store.userWeight(guildId, channelId, winner), 1);
    assert.equal(await store.userWeight(guildId, channelId, loser), 2);
    assert.equal(await store.historyCount(guildId, channelId), 2);

    const retry = await store.create({ guildId, channelId, creatorId: 'admin', name: 'Reintento',
      prize: 'Premio', winnerCount: 1, weighted: true, endsAt: Date.now() + 60_000 });
    await store.activate(retry, randomUUID());
    await store.join(retry, loser, 'Personaje');
    assert.equal(await store.settle(retry, Date.now(), true), true);
    assert.equal(await store.userWeight(guildId, channelId, loser), 1);

    const plain = await store.create({ guildId, channelId, creatorId: 'admin', name: 'Sin peso',
      prize: 'Premio', winnerCount: 1, weighted: false, endsAt: Date.now() + 60_000 });
    assert.equal((await store.get(plain))?.channelNumber, 3);
    await store.activate(plain, randomUUID());
    await store.join(plain, 'a', 'Ana');
    await store.join(plain, 'b', 'Beto');
    const before = await store.historyPage(guildId, channelId, 0, 10);
    assert.equal(await store.settle(plain, Date.now(), true), true);
    assert.deepEqual(await store.historyPage(guildId, channelId, 0, 10), before);
    assert.equal(await store.userWeight(guildId, channelId, loser), 1);
  } finally { await store.dispose(); await removeTestGuild(guildId); }
});

test('Prisma en PostgreSQL: pendientes, entregas y permisos', { skip: !databaseUrl }, async () => {
  const store = new Store(databaseUrl);
  const guildId = randomUUID();
  const channelId = randomUUID();
  try {
    await store.connect();
    const id = await store.create({ guildId, channelId, creatorId: 'admin', distributorId: 'delivery',
      name: 'Prueba', prize: 'Premio', winnerCount: 1, weighted: true, endsAt: Date.now() + 60_000 });
    await store.activate(id, randomUUID());
    await store.join(id, 'winner', 'Personaje');
    assert.equal(await store.toggleWinnerPaid(id, 'winner', 'delivery'), 'open');
    assert.equal(await store.settle(id, Date.now(), true), true);
    assert.deepEqual(await store.pendingWork(), { dueIds: [], unpublishedIds: [id], unannouncedIds: [id] });
    assert.equal(await store.toggleWinnerPaid(id, 'winner', 'admin'), 'forbidden');
    assert.equal(await store.toggleWinnerPaid(id, 'winner', 'delivery', 12345), 'paid');
    assert.equal((await store.winnerRows(id))[0]?.paidAt, 12345);
    await store.markPublished(id);
    await store.markAnnounced(id);
    assert.deepEqual(await store.pendingWork(), { dueIds: [], unpublishedIds: [], unannouncedIds: [] });
    assert.equal(await store.toggleWinnerPaid(id, 'winner', 'delivery'), 'unpaid');
    assert.deepEqual(await store.pendingWork(), { dueIds: [], unpublishedIds: [id], unannouncedIds: [] });
  } finally { await store.dispose(); await removeTestGuild(guildId); }
});
