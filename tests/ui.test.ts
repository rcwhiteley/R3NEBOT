import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Guild } from 'discord.js';
import { Store } from '../src/store.js';
import { closedEmbed, historyPage, openEmbed, remainingTime } from '../src/ui.js';

test('el mensaje abierto identifica el sorteo y muestra participantes y tiempo restante', () => {
  const store = new Store(':memory:');
  try {
    const now = Date.now();
    const id = store.create({
      guildId: 'guild', channelId: 'channel', creatorId: 'admin', name: 'Prueba',
      prize: 'Premio', winnerCount: 1, weighted: true, endsAt: now + 120_000,
    });
    const giveaway = store.get(id)!;
    const embed = openEmbed(giveaway, 2, now).toJSON();
    assert.equal(embed.title, `🎉 Sorteo #${id} · Prueba`);
    assert.equal(embed.fields?.find((field) => field.name === 'Participantes')?.value, '2');
    assert.equal(embed.fields?.find((field) => field.name === 'Tiempo restante')?.value, '2 min');
    assert.match(embed.footer?.text ?? '', new RegExp(`/sorteo cerrar id:${id}`));
    assert.equal(openEmbed(giveaway, 3, now + 60_000).toJSON().fields?.find((field) => field.name === 'Tiempo restante')?.value, '1 min');
    assert.equal(closedEmbed(giveaway, [], 3).toJSON().title, `🏁 Sorteo #${id} · Prueba`);
  } finally { store.dispose(); }
});

test('el tiempo restante se expresa en días, horas y minutos', () => {
  assert.equal(remainingTime(90_000, 0), '2 min');
  assert.equal(remainingTime(59_000, 0), 'Menos de 1 minuto');
  assert.equal(remainingTime(0, 0), 'Cerrando…');
});

test('el historial usa el perfil actual del servidor y conserva un nombre de respaldo', async () => {
  const store = new Store(':memory:');
  try {
    const id = store.create({
      guildId: 'guild', channelId: 'channel', creatorId: 'admin', name: 'Prueba',
      prize: 'Premio', winnerCount: 1, weighted: true, endsAt: Date.now() + 60_000,
    });
    store.activate(id, 'message');
    store.join(id, '1111', 'Nombre antiguo');
    store.join(id, '2222', 'Personaje guardado');
    store.settle(id, Date.now(), true);

    const requested: string[] = [];
    const guild = {
      id: 'guild',
      members: {
        fetch: async ({ user, force }: { user: string; force: boolean }) => {
          assert.equal(force, true);
          requested.push(user);
          if (user === '2222') throw new Error('Ya no está en el servidor');
          return { displayName: 'Nombre del personaje' };
        },
      },
    } as unknown as Guild;
    const page = await historyPage(store, guild, 'channel', 0, 'owner');
    const description = page.embeds[0]!.toJSON().description ?? '';
    assert.match(description, /Nombre del personaje/);
    assert.doesNotMatch(description, /Nombre antiguo/);
    assert.match(description, /Personaje guardado/);
    assert.deepEqual(requested.sort(), ['1111', '2222']);
  } finally { store.dispose(); }
});
