import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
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
