import { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, StringSelectMenuBuilder, type Guild } from 'discord.js';
import type { Giveaway } from './schema.js';
import type { Store } from './store.js';

type WinnerRow = ReturnType<Store['winnerRows']>[number];

const BLUE = 0x5865f2;
const GREEN = 0x2ecc71;
const PAGE_SIZE = 10;

export function giveawayButtons(): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId('giveaway:join').setLabel('Entrar').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId('giveaway:leave').setLabel('Salir').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('giveaway:entries').setLabel('Participantes').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId('giveaway:chance').setLabel('Mis posibilidades').setStyle(ButtonStyle.Primary),
  );
}

export function remainingTime(endsAt: number, now: number): string {
  const milliseconds = endsAt - now;
  if (milliseconds <= 0) return 'Cerrando…';
  if (milliseconds < 60_000) return 'Menos de 1 minuto';
  const minutes = Math.ceil(milliseconds / 60_000);
  const days = Math.floor(minutes / 1_440);
  const hours = Math.floor((minutes % 1_440) / 60);
  const rest = minutes % 60;
  return [
    days ? `${days} d` : '',
    hours ? `${hours} h` : '',
    rest ? `${rest} min` : '',
  ].filter(Boolean).join(' ');
}

export function openEmbed(giveaway: Giveaway, participantCount: number, now = Date.now()): EmbedBuilder {
  return new EmbedBuilder()
    .setColor(BLUE)
    .setTitle(`🎉 Sorteo #${giveaway.channelNumber} · ${giveaway.name}`)
    .addFields(
      { name: 'Premio(s)', value: giveaway.prize.slice(0, 1024) },
      { name: 'Ganadores', value: String(giveaway.winnerCount), inline: true },
      { name: 'Participantes', value: String(participantCount), inline: true },
      { name: 'Tipo', value: giveaway.weighted ? 'Con peso' : 'Sin peso', inline: true },
      { name: 'Repartidor', value: giveaway.distributorId ? `<@${giveaway.distributorId}>` : `<@${giveaway.creatorId}> (creador)`, inline: true },
      { name: 'Tiempo restante', value: remainingTime(giveaway.endsAt, now), inline: true },
      { name: 'Cierra', value: `<t:${Math.floor(giveaway.endsAt / 1000)}:F> (<t:${Math.floor(giveaway.endsAt / 1000)}:R>)` },
    )
    .setFooter({ text: `Para cerrar en este canal: /sorteo cerrar id:${giveaway.channelNumber} · Peso independiente por canal` });
}

export function closedEmbed(giveaway: Giveaway, winnerRows: WinnerRow[], participantCount: number): EmbedBuilder {
  return new EmbedBuilder()
    .setColor(GREEN)
    .setTitle(`🏁 Sorteo #${giveaway.channelNumber} · ${giveaway.name}`)
    .setDescription(winnerRows.length ? winnerRows.map((row, index) => `${index + 1}. <@${row.userId}> ${row.paidAt === null ? '☐' : '☑'}`).join('\n') : 'Sin participantes')
    .addFields(
      { name: 'Premio(s)', value: giveaway.prize.slice(0, 1024) },
      { name: 'Ganadores', value: String(winnerRows.length), inline: true },
      { name: 'Participantes', value: String(participantCount), inline: true },
      { name: 'Tipo', value: giveaway.weighted ? 'Con peso' : 'Sin peso', inline: true },
      { name: 'Repartidor', value: giveaway.distributorId ? `<@${giveaway.distributorId}>` : `<@${giveaway.creatorId}> (creador)`, inline: true },
    )
    .setFooter({ text: winnerRows.length
      ? `Sorteo #${giveaway.channelNumber} · Selecciona un ganador para cambiar su entrega`
      : `Sorteo #${giveaway.channelNumber} · Finalizado` });
}

export function payoutControls(rows: WinnerRow[]): ActionRowBuilder<StringSelectMenuBuilder>[] {
  const controls: ActionRowBuilder<StringSelectMenuBuilder>[] = [];
  for (let offset = 0; offset < rows.length; offset += 25) {
    const options = rows.slice(offset, offset + 25).map((row, index) => ({
      label: `${offset + index + 1}. ${row.displayName.replace(/\s+/g, ' ').trim() || 'Ganador'}`.slice(0, 100),
      description: row.paidAt === null ? 'Pendiente de entrega' : 'Entregado',
      value: row.userId,
    }));
    controls.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId(`giveaway:paid:${offset / 25}`)
        .setPlaceholder(`Cambiar entrega: ganadores ${offset + 1}-${offset + options.length}`)
        .addOptions(options),
    ));
  }
  return controls;
}

export function winnerAnnouncement(giveaway: Giveaway, winnerIds: string[]) {
  const heading = `🎉 Ganadores del sorteo #${giveaway.channelNumber} · ${giveaway.name}`;
  if (!winnerIds.length) return {
    content: `${heading}\nFinalizó sin participantes.`,
    allowedMentions: { parse: [] as [] },
  };
  const list = winnerIds.map((id, index) => `${index + 1}. <@${id}>`).join('\n');
  const content = `${heading}\n${list}`;
  if (content.length <= 2000) return {
    content,
    allowedMentions: { users: winnerIds },
  };
  return {
    content: heading,
    embeds: [new EmbedBuilder().setColor(GREEN).setDescription(list)],
    allowedMentions: { parse: [] as [] },
  };
}

function pageButtons(kind: 'history' | 'entries', scopeId: string, page: number, pages: number, ownerId: string) {
  return [new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(`page:${kind}:${scopeId}:${page - 1}:${ownerId}`)
      .setLabel('Anterior').setStyle(ButtonStyle.Secondary).setDisabled(page === 0),
    new ButtonBuilder()
      .setCustomId(`page:${kind}:${scopeId}:${page + 1}:${ownerId}`)
      .setLabel('Siguiente').setStyle(ButtonStyle.Primary).setDisabled(page >= pages - 1),
  )];
}

export function entriesPage(store: Store, giveaway: Giveaway, requestedPage: number, ownerId: string) {
  const total = store.entryCount(giveaway.id);
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = Math.max(0, Math.min(requestedPage, pages - 1));
  const rows = store.entryPage(giveaway.id, page, PAGE_SIZE);
  const description = rows.length
    ? rows.map((row, index) => `${page * PAGE_SIZE + index + 1}. <@${row.userId}>`).join('\n')
    : 'Todavía no hay participantes.';
  return {
    embeds: [new EmbedBuilder().setColor(BLUE).setTitle(`Participantes del sorteo #${giveaway.channelNumber}`)
      .setDescription(description).setFooter({ text: `${total} participantes · Página ${page + 1}/${pages}` })],
    components: pageButtons('entries', String(giveaway.id), page, pages, ownerId),
    allowedMentions: { parse: [] as [] },
  };
}

function cleanName(name: string): string {
  return name.replace(/[\r\n\t`|]/g, ' ').trim().slice(0, 24).padEnd(24, ' ');
}

export async function historyPage(store: Store, guild: Guild, channelId: string, requestedPage: number, ownerId: string) {
  const total = store.historyCount(guild.id, channelId);
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = Math.max(0, Math.min(requestedPage, pages - 1));
  const rows = store.historyPage(guild.id, channelId, page, PAGE_SIZE);
  const names = await Promise.all(rows.map(async (row) => {
    try {
      const member = await guild.members.fetch({ user: row.userId, force: true });
      return member.displayName;
    } catch {
      return row.displayName;
    }
  }));
  const lines = rows.map((row, index) => {
    const ratio = `${(100 * row.wins / row.participations).toFixed(1)}%`;
    return `${String(page * PAGE_SIZE + index + 1).padStart(2)} ${cleanName(names[index] ?? row.displayName)} ${String(row.participations).padStart(5)} ${String(row.wins).padStart(4)} ${ratio.padStart(6)}`;
  });
  const table = lines.length
    ? `\`\`\`text\n#  ${'Perfil del servidor'.padEnd(24)} Part. Gan.  Ratio\n${lines.join('\n')}\n\`\`\``
    : 'Todavía no hay sorteos con peso finalizados con participantes en este canal.';
  return {
    embeds: [new EmbedBuilder().setColor(BLUE).setTitle('Historial de sorteos con peso')
      .setDescription(`Canal: <#${channelId}>\n${table}`)
      .setFooter({ text: `${total} usuarios · Página ${page + 1}/${pages} · Ratio = ganados / participaciones` })],
    components: pageButtons('history', channelId, page, pages, ownerId),
    allowedMentions: { parse: [] as [] },
  };
}
