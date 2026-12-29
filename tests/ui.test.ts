import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Guild } from 'discord.js';
import type { Giveaway } from '../src/schema.js';
import type { Store } from '../src/store.js';
import { closedEmbed, entriesPage, historyPage, openEmbed, payoutControls, winnerAnnouncement } from '../src/ui.js';

const giveaway: Giveaway = {
  id: 394, guildId: 'guild', channelId: 'channel', channelNumber: 1, messageId: 'message',
  creatorId: 'admin', distributorId: 'delivery', name: 'Prueba', prize: 'Premio', winnerCount: 2,
  weighted: true, endsAt: Date.now() + 120_000, status: 'open', createdAt: Date.now(),
  closedAt: null, publishedAt: null, announcedAt: null,
};

test('el mensaje usa el número del canal y muestra participantes y cierre relativo', () => {
  const embed = openEmbed(giveaway, 2).toJSON();
  assert.match(embed.title ?? '', /Sorteo #1/);
  assert.equal(embed.fields?.find((field) => field.name === 'Participantes')?.value, '2');
  assert.equal(embed.fields?.find((field) => field.name === 'Cierra')?.value,
    `<t:${Math.floor(giveaway.endsAt / 1000)}:F> (<t:${Math.floor(giveaway.endsAt / 1000)}:R>)`);
  assert.match(embed.footer?.text ?? '', /cerrar id:1/);
  assert.match(closedEmbed(giveaway, [], 2).toJSON().title ?? '', /Sorteo #1/);
});

test('la lista de participantes usa el número visible del canal', async () => {
  const store = {
    entryCount: async () => 2,
    entryPage: async () => [
      { userId: '1111', displayName: 'Ana' },
      { userId: '2222', displayName: 'Beto' },
    ],
  } as unknown as Store;
  const page = await entriesPage(store, giveaway, 0, 'owner');
  assert.match(page.embeds[0]!.toJSON().title ?? '', /sorteo #1/);
  assert.match(page.embeds[0]!.toJSON().description ?? '', /<@1111>/);
});

test('el historial muestra nombres del perfil y usa respaldo si alguien salió', async () => {
  const store = {
    historyCount: async () => 2,
    historyPage: async () => [
      { userId: '1111', displayName: 'Nombre antiguo', participations: 2, wins: 1 },
      { userId: '2222', displayName: 'Personaje guardado', participations: 1, wins: 0 },
    ],
  } as unknown as Store;
  const guild = { id: 'guild', members: { fetch: async ({ user }: { user: string }) => {
    if (user === '2222') throw new Error('Salió del servidor');
    return { displayName: 'Nombre del personaje' };
  } } } as unknown as Guild;
  const page = await historyPage(store, guild, 'channel', 0, 'owner');
  const description = page.embeds[0]!.toJSON().description ?? '';
  assert.match(description, /Nombre del personaje/);
  assert.match(description, /Personaje guardado/);
  assert.doesNotMatch(description, /Nombre antiguo/);
});

test('el aviso separado menciona a los ganadores', () => {
  const announcement = winnerAnnouncement(giveaway, ['1111', '2222']);
  assert.match(announcement.content, /Ganadores del sorteo #1/);
  assert.match(announcement.content, /<@1111>/);
  assert.deepEqual(announcement.allowedMentions, { users: ['1111', '2222'] });
  assert.match(winnerAnnouncement(giveaway, []).content, /sin participantes/);
});

test('el mensaje principal muestra entregas y controles para 100 ganadores', () => {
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
});
