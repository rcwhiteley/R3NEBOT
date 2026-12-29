import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import Database from 'better-sqlite3';
import { Store } from '../src/store.js';

function create(store: Store, channelId: string, weighted: boolean, endsAt = Date.now() + 60_000): number {
  const id = store.create({
    guildId: 'guild', channelId, creatorId: 'admin', name: 'Prueba', prize: 'Premio',
    winnerCount: 1, weighted, endsAt,
  });
  store.activate(id, `message-${id}`);
  return id;
}

test('sorteo con peso incrementa perdedores y reinicia ganadores una sola vez', () => {
  const store = new Store(':memory:');
  try {
    const id = create(store, 'channel', true);
    assert.equal(store.join(id, 'a', 'Ana'), 'joined');
    assert.equal(store.join(id, 'b', 'Beto'), 'joined');
    assert.equal(store.join(id, 'a', 'Ana'), 'already');
    assert.equal(store.settle(id, Date.now(), true), true);
    assert.equal(store.settle(id, Date.now(), true), false);
    const winner = store.winnerIds(id)[0];
    assert.ok(winner === 'a' || winner === 'b');
    const loser = winner === 'a' ? 'b' : 'a';
    assert.equal(store.userWeight('guild', 'channel', winner), 1);
    assert.equal(store.userWeight('guild', 'channel', loser), 2);
    assert.equal(store.historyCount('guild', 'channel'), 2);
    assert.deepEqual(store.historyPage('guild', 'channel', 0, 10).map(({ participations, wins }) => [participations, wins]), [[1, 1], [1, 0]]);
  } finally { store.dispose(); }
});

test('sorteo sin peso no modifica peso ni historial', () => {
  const store = new Store(':memory:');
  try {
    const weighted = create(store, 'channel', true);
    store.join(weighted, 'a', 'Ana');
    store.join(weighted, 'b', 'Beto');
    store.settle(weighted, Date.now(), true);
    const before = store.historyPage('guild', 'channel', 0, 10);

    const plain = create(store, 'channel', false);
    store.join(plain, 'a', 'Ana');
    store.join(plain, 'b', 'Beto');
    assert.equal(store.settle(plain, Date.now(), true), true);
    assert.equal(store.winnerIds(plain).length, 1);
    assert.deepEqual(store.historyPage('guild', 'channel', 0, 10), before);
  } finally { store.dispose(); }
});

test('el número visible es consecutivo e independiente por canal y servidor', () => {
  const store = new Store(':memory:');
  try {
    const first = create(store, 'one', true);
    const otherChannel = create(store, 'two', true);
    const second = create(store, 'one', false);
    const otherGuild = store.create({
      guildId: 'another-guild', channelId: 'one', creatorId: 'admin', name: 'Prueba',
      prize: 'Premio', winnerCount: 1, weighted: true, endsAt: Date.now() + 60_000,
    });
    assert.equal(store.get(first)?.channelNumber, 1);
    assert.equal(store.get(otherChannel)?.channelNumber, 1);
    assert.equal(store.get(second)?.channelNumber, 2);
    assert.equal(store.get(otherGuild)?.channelNumber, 1);
    assert.equal(store.getByChannelNumber('guild', 'one', 2)?.id, second);
    assert.equal(store.getByChannelNumber('guild', 'two', 2), undefined);
    assert.equal(store.getByChannelNumber('another-guild', 'one', 1)?.id, otherGuild);
  } finally { store.dispose(); }
});

test('el aviso de ganadores queda pendiente hasta marcarlo como enviado', () => {
  const store = new Store(':memory:');
  try {
    const id = create(store, 'channel', true);
    store.join(id, 'a', 'Ana');
    store.settle(id, Date.now(), true);
    assert.deepEqual(store.unannouncedIds(), [id]);
    store.markAnnounced(id);
    assert.deepEqual(store.unannouncedIds(), []);
  } finally { store.dispose(); }
});

test('solo el repartidor marca entregas y el estado persiste después de reiniciar', () => {
  const directory = mkdtempSync(join(tmpdir(), 'sorteos-entregas-'));
  const file = join(directory, 'sorteos.sqlite');
  try {
    const first = new Store(file);
    const id = first.create({
      guildId: 'guild', channelId: 'channel', creatorId: 'admin', distributorId: 'delivery',
      name: 'Prueba', prize: 'Premio', winnerCount: 1, weighted: true, endsAt: Date.now() + 60_000,
    });
    first.activate(id, 'message');
    first.join(id, 'winner', 'Personaje');
    assert.equal(first.toggleWinnerPaid(id, 'winner', 'delivery'), 'open');
    first.settle(id, Date.now(), true);
    assert.equal(first.toggleWinnerPaid(id, 'winner', 'admin'), 'forbidden');
    assert.equal(first.toggleWinnerPaid(id, 'someone-else', 'delivery'), 'missing');
    assert.equal(first.toggleWinnerPaid(id, 'winner', 'delivery', 12345), 'paid');
    assert.equal(first.winnerRows(id)[0]?.paidAt, 12345);
    assert.deepEqual(first.unpublishedIds(), [id]);
    first.dispose();

    const second = new Store(file);
    try {
      assert.equal(second.get(id)?.distributorId, 'delivery');
      assert.equal(second.winnerRows(id)[0]?.paidAt, 12345);
      assert.deepEqual(second.unpublishedIds(), [id]);
      second.markPublished(id);
      assert.deepEqual(second.unpublishedIds(), []);
      assert.equal(second.toggleWinnerPaid(id, 'winner', 'delivery'), 'unpaid');
      assert.equal(second.winnerRows(id)[0]?.paidAt, null);
      assert.deepEqual(second.unpublishedIds(), [id]);
    } finally { second.dispose(); }
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('si no hay repartidor, el creador puede marcar los premios', () => {
  const store = new Store(':memory:');
  try {
    const id = create(store, 'channel', true);
    store.join(id, 'winner', 'Personaje');
    store.settle(id, Date.now(), true);
    assert.equal(store.toggleWinnerPaid(id, 'winner', 'another-user'), 'forbidden');
    assert.equal(store.toggleWinnerPaid(id, 'winner', 'admin'), 'paid');
  } finally { store.dispose(); }
});

test('participación cierra a tiempo y el peso es independiente por canal', () => {
  const store = new Store(':memory:');
  try {
    const id = create(store, 'one', true, Date.now() + 1_000);
    assert.equal(store.join(id, 'a', 'Ana'), 'joined');
    assert.equal(store.leave(id, 'a'), 'left');
    assert.equal(store.entryCount(id), 0);
    assert.equal(store.join(id, 'a', 'Ana', Date.now() + 2_000), 'ended');
    assert.equal(store.settle(id, Date.now(), false), false);
    assert.equal(store.settle(id, Date.now() + 2_000), true);
    assert.equal(store.historyCount('guild', 'one'), 0);
    assert.equal(store.userWeight('guild', 'two', 'a'), 1);
  } finally { store.dispose(); }
});

test('recupera un sorteo vencido y sus participaciones después de reiniciar', () => {
  const directory = mkdtempSync(join(tmpdir(), 'sorteos-test-'));
  const file = join(directory, 'sorteos.sqlite');
  try {
    const first = new Store(file);
    const id = create(first, 'channel', true, Date.now() + 60_000);
    first.join(id, 'a', 'Ana');
    first.dispose();

    const second = new Store(file);
    try {
      assert.equal(second.entryCount(id), 1);
      assert.equal(second.dueIds(Date.now() + 120_000).includes(id), true);
      assert.equal(second.settle(id, Date.now() + 120_000), true);
      assert.deepEqual(second.unpublishedIds(), [id]);
      second.markPublished(id);
      assert.deepEqual(second.unpublishedIds(), []);
    } finally { second.dispose(); }
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('programa una actualización del mensaje cada minuto mientras sigue abierto', () => {
  const store = new Store(':memory:');
  try {
    const now = Date.now();
    const id = create(store, 'channel', true, now + 180_000);
    assert.equal(store.refreshDueIds(now + 59_000).includes(id), false);
    assert.equal(store.refreshDueIds(now + 61_000).includes(id), true);
    store.markRendered(id, now + 61_000);
    assert.equal(store.refreshDueIds(now + 62_000).includes(id), false);
    assert.equal(store.refreshDueIds(now + 122_000).includes(id), true);
    assert.equal(store.refreshDueIds(now + 181_000).includes(id), false);
  } finally { store.dispose(); }
});

test('la migración conserva sorteos de una base SQLite anterior', () => {
  const directory = mkdtempSync(join(tmpdir(), 'sorteos-migration-'));
  const file = join(directory, 'sorteos.sqlite');
  const oldMigrations = join(directory, 'old-migrations');
  try {
    mkdirSync(join(oldMigrations, 'meta'), { recursive: true });
    copyFileSync(resolve('drizzle/0000_outstanding_black_bird.sql'), join(oldMigrations, '0000_outstanding_black_bird.sql'));
    const journal = JSON.parse(readFileSync(resolve('drizzle/meta/_journal.json'), 'utf8'));
    journal.entries = journal.entries.filter((entry: { idx: number }) => entry.idx === 0);
    writeFileSync(join(oldMigrations, 'meta/_journal.json'), JSON.stringify(journal));

    const now = Date.now();
    const first = new Store(file, oldMigrations);
    first.dispose();
    const legacy = new Database(file);
    let id: number;
    let secondId: number;
    try {
      const result = legacy.prepare(`INSERT INTO giveaways
        (guild_id, channel_id, message_id, creator_id, name, prize, winner_count, weighted, ends_at, status, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
          'guild', 'channel', 'message-1', 'admin', 'Prueba', 'Premio', 1, 1, now + 180_000, 'open', now,
        );
      id = Number(result.lastInsertRowid);
      secondId = Number(legacy.prepare(`INSERT INTO giveaways
        (guild_id, channel_id, message_id, creator_id, name, prize, winner_count, weighted, ends_at, status, created_at, published_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
          'guild', 'channel', 'message-2', 'admin', 'Segundo', 'Premio', 1, 1, now + 180_000, 'closed', now, now,
        ).lastInsertRowid);
      legacy.prepare(`INSERT INTO giveaways
        (guild_id, channel_id, message_id, creator_id, name, prize, winner_count, weighted, ends_at, status, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
          'guild', 'other-channel', 'message-3', 'admin', 'Otro canal', 'Premio', 1, 1, now + 180_000, 'open', now,
        );
      legacy.prepare('INSERT INTO entries (giveaway_id, user_id, display_name, joined_at) VALUES (?, ?, ?, ?)')
        .run(id, 'a', 'Ana', now);
      legacy.prepare('INSERT INTO entries (giveaway_id, user_id, display_name, joined_at) VALUES (?, ?, ?, ?)')
        .run(secondId, 'b', 'Beto', now);
      legacy.prepare('INSERT INTO winners (giveaway_id, user_id) VALUES (?, ?)').run(secondId, 'b');
    } finally { legacy.close(); }

    const updated = new Store(file);
    try {
      assert.equal(updated.entryCount(id), 1);
      assert.equal(updated.get(id)?.renderedAt, null);
      assert.equal(updated.get(id)?.channelNumber, 1);
      assert.equal(updated.getByChannelNumber('guild', 'channel', 2)?.name, 'Segundo');
      assert.equal(updated.get(secondId)?.publishedAt, null);
      assert.equal(updated.get(secondId)?.distributorId, null);
      assert.equal(updated.winnerRows(secondId)[0]?.paidAt, null);
      assert.notEqual(updated.get(secondId)?.announcedAt, null);
      assert.ok(updated.unpublishedIds().includes(secondId));
      assert.equal(updated.getByChannelNumber('guild', 'other-channel', 1)?.name, 'Otro canal');
      assert.deepEqual(updated.unannouncedIds(), []);
      assert.equal(updated.refreshDueIds(now + 61_000).includes(id), true);
    } finally { updated.dispose(); }
  } finally { rmSync(directory, { recursive: true, force: true }); }
});
