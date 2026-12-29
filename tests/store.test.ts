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
    try {
      const result = legacy.prepare(`INSERT INTO giveaways
        (guild_id, channel_id, message_id, creator_id, name, prize, winner_count, weighted, ends_at, status, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
          'guild', 'channel', 'message-1', 'admin', 'Prueba', 'Premio', 1, 1, now + 180_000, 'open', now,
        );
      id = Number(result.lastInsertRowid);
      legacy.prepare('INSERT INTO entries (giveaway_id, user_id, display_name, joined_at) VALUES (?, ?, ?, ?)')
        .run(id, 'a', 'Ana', now);
    } finally { legacy.close(); }

    const updated = new Store(file);
    try {
      assert.equal(updated.entryCount(id), 1);
      assert.equal(updated.get(id)?.renderedAt, null);
      assert.equal(updated.refreshDueIds(now + 61_000).includes(id), true);
    } finally { updated.dispose(); }
  } finally { rmSync(directory, { recursive: true, force: true }); }
});
