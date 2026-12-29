import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Guild } from 'discord.js';
import { Store } from '../src/store.js';
import { closedEmbed, entriesPage, historyPage, openEmbed, payoutControls, remainingTime, winnerAnnouncement } from '../src/ui.js';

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

test('los mensajes muestran el número del canal aunque el ID interno sea mayor', () => {
  const store = new Store(':memory:');
  try {
    const input = {
      guildId: 'guild', creatorId: 'admin', name: 'Prueba', prize: 'Premio',
      winnerCount: 1, weighted: true, endsAt: Date.now() + 60_000,
    };
    store.create({ ...input, channelId: 'other-channel' });
    const id = store.create({ ...input, channelId: 'channel' });
    const giveaway = store.get(id)!;
    assert.equal(id, 2);
    assert.equal(giveaway.channelNumber, 1);
    assert.match(openEmbed(giveaway, 0).toJSON().title ?? '', /Sorteo #1 · Prueba/);
    assert.match(openEmbed(giveaway, 0).toJSON().footer?.text ?? '', /cerrar id:1/);
    assert.match(closedEmbed(giveaway, [], 0).toJSON().title ?? '', /Sorteo #1 · Prueba/);
    assert.match(entriesPage(store, giveaway, 0, 'owner').embeds[0]!.toJSON().title ?? '', /sorteo #1/);
    assert.match(winnerAnnouncement(giveaway, []).content, /sorteo #1/);
  } finally { store.dispose(); }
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
    assert.doesNotMatch(description, /·1111|·2222/);
    assert.deepEqual(requested.sort(), ['1111', '2222']);
  } finally { store.dispose(); }
});

test('el aviso separado enumera a los ganadores y admite sorteos sin participantes', () => {
  const store = new Store(':memory:');
  try {
    const id = store.create({
      guildId: 'guild', channelId: 'channel', creatorId: 'admin', name: 'Prueba',
      prize: 'Premio', winnerCount: 2, weighted: true, endsAt: Date.now() + 60_000,
    });
    const giveaway = store.get(id)!;
    const announcement = winnerAnnouncement(giveaway, ['1111', '2222']);
    assert.match(announcement.content, /Ganadores del sorteo #1/);
    assert.match(announcement.content, /<@1111>/);
    assert.match(announcement.content, /<@2222>/);
    assert.deepEqual(announcement.allowedMentions, { users: ['1111', '2222'] });
    assert.match(winnerAnnouncement(giveaway, []).content, /sin participantes/);
  } finally { store.dispose(); }
});

test('el mensaje principal muestra casillas y menús para hasta 100 ganadores', () => {
  const store = new Store(':memory:');
  try {
    const id = store.create({
      guildId: 'guild', channelId: 'channel', creatorId: 'admin', distributorId: 'delivery',
      name: 'Prueba', prize: 'Premio', winnerCount: 100, weighted: true, endsAt: Date.now() + 60_000,
    });
    const giveaway = store.get(id)!;
    const rows = Array.from({ length: 100 }, (_, index) => ({
      userId: String(index + 1), displayName: `Personaje ${index + 1}`, paidAt: index === 1 ? 12345 : null,
    }));
    const embed = closedEmbed(giveaway, rows, 100).toJSON();
    assert.match(embed.description ?? '', /1\. <@1> ☐/);
    assert.match(embed.description ?? '', /2\. <@2> ☑/);
    assert.equal(embed.fields?.find((field) => field.name === 'Repartidor')?.value, '<@delivery>');
    const controls = payoutControls(rows);
    assert.equal(controls.length, 4);
    for (const control of controls) assert.equal(control.toJSON().components[0]?.options.length, 25);
    assert.equal(payoutControls([]).length, 0);
  } finally { store.dispose(); }
});
