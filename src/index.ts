import {
  ChannelType,
  Client,
  Events,
  GatewayIntentBits,
  GuildMember,
  MessageFlags,
  REST,
  Routes,
  SlashCommandBuilder,
  TextChannel,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type Interaction,
  type Message,
  type StringSelectMenuInteraction,
} from 'discord.js';
import { config } from 'dotenv';
import { chanceOfWinning } from './draw.js';
import { hasSorteosRole, SORTEOS_ROLE_NAME } from './role-access.js';
import { Store } from './store.js';
import { closedEmbed, entriesPage, giveawayButtons, historyPage, openEmbed, payoutControls, winnerAnnouncement } from './ui.js';

config({ path: ['.env.local', '.env'], quiet: true });
const token = process.env.DISCORD_TOKEN;
const clientId = process.env.DISCORD_CLIENT_ID;
if (!token || !clientId) throw new Error('Configura DISCORD_TOKEN y DISCORD_CLIENT_ID.');

const store = new Store();
const client = new Client({ intents: [GatewayIntentBits.Guilds], allowedMentions: { parse: [] } });

const commands = [
  new SlashCommandBuilder()
    .setName('sorteo').setDescription('Administrar sorteos')
    .setDefaultMemberPermissions(null)
    .addSubcommand((command) => command.setName('crear').setDescription('Publicar un sorteo')
      .addStringOption((option) => option.setName('nombre').setDescription('Nombre del sorteo').setRequired(true).setMaxLength(100))
      .addStringOption((option) => option.setName('premios').setDescription('Descripción de los premios').setRequired(true).setMaxLength(1000))
      .addIntegerOption((option) => option.setName('duracion_minutos').setDescription('Tiempo hasta el cierre, en minutos').setRequired(true).setMinValue(1).setMaxValue(43_200))
      .addIntegerOption((option) => option.setName('ganadores').setDescription('Cantidad de ganadores').setRequired(true).setMinValue(1).setMaxValue(100))
      .addStringOption((option) => option.setName('tipo').setDescription('Tipo de sorteo').setRequired(true)
        .addChoices({ name: 'Con peso', value: 'con_peso' }, { name: 'Sin peso', value: 'sin_peso' }))
      .addChannelOption((option) => option.setName('canal').setDescription('Canal donde se publicará; por defecto, este canal').addChannelTypes(ChannelType.GuildText))
      .addUserOption((option) => option.setName('repartidor').setDescription('Persona que marcará los premios entregados; por defecto, el creador')))
    .addSubcommand((command) => command.setName('cerrar').setDescription('Cerrar un sorteo antes de tiempo')
      .addIntegerOption((option) => option.setName('id').setDescription('Número mostrado en el sorteo de este canal').setRequired(true).setMinValue(1))),
  new SlashCommandBuilder().setName('historial').setDescription('Tabla de sorteos con peso de este canal'),
].map((command) => command.toJSON());

async function registerCommands(): Promise<void> {
  const rest = new REST({ version: '10' }).setToken(token!);
  const guildId = process.env.DISCORD_GUILD_ID;
  const route = guildId
    ? Routes.applicationGuildCommands(clientId!, guildId)
    : Routes.applicationCommands(clientId!);
  await rest.put(route, { body: commands });
  console.log(`Comandos registrados ${guildId ? `en el servidor ${guildId}` : 'globalmente'}.`);
}

const messageEdits = new Map<number, Promise<unknown>>();
function queueMessageEdit<T>(id: number, edit: () => Promise<T>): Promise<T> {
  const previous = messageEdits.get(id) ?? Promise.resolve();
  const current = previous.catch(() => undefined).then(edit);
  messageEdits.set(id, current);
  void current.finally(() => {
    if (messageEdits.get(id) === current) messageEdits.delete(id);
  }).catch(() => undefined);
  return current;
}

async function refreshOpen(id: number): Promise<void> {
  await queueMessageEdit(id, async () => {
    const giveaway = await store.get(id);
    if (!giveaway || giveaway.status !== 'open' || !giveaway.messageId || Date.now() >= giveaway.endsAt) return;
    const channel = await client.channels.fetch(giveaway.channelId);
    if (!(channel instanceof TextChannel)) throw new Error(`No se pudo acceder al canal ${giveaway.channelId}`);
    try {
      await channel.messages.edit(giveaway.messageId, {
        embeds: [openEmbed(giveaway, await store.entryCount(id))],
        allowedMentions: { parse: [] },
      });
    } catch (error) {
      if (typeof error === 'object' && error !== null && 'code' in error && error.code === 10008) {
        console.warn(`El mensaje del sorteo ${id} fue eliminado.`);
      } else {
        throw error;
      }
    }
  });
}

async function refreshExistingOpenMessages(): Promise<void> {
  for (const id of await store.activeIds()) {
    try { await refreshOpen(id); } catch (error) { console.error(`Error al actualizar sorteo ${id}:`, error); }
  }
}

const refreshTimers = new Map<number, ReturnType<typeof setTimeout>>();
function scheduleRefresh(id: number): void {
  if (refreshTimers.has(id)) return;
  refreshTimers.set(id, setTimeout(() => {
    refreshTimers.delete(id);
    void refreshOpen(id).catch((error) => console.error(`Error al actualizar sorteo ${id}:`, error));
  }, 750));
}

async function updateClosedMessage(id: number): Promise<void> {
  const giveaway = await store.get(id);
  if (!giveaway || giveaway.status !== 'closed' || !giveaway.messageId) return;
  const channel = await client.channels.fetch(giveaway.channelId);
  if (!(channel instanceof TextChannel)) throw new Error(`No se pudo acceder al canal ${giveaway.channelId}`);
  try {
    const winnerRows = await store.winnerRows(id);
    await channel.messages.edit(giveaway.messageId, {
      embeds: [closedEmbed(giveaway, winnerRows, await store.entryCount(id))],
      components: payoutControls(winnerRows),
      allowedMentions: { parse: [] },
    });
  } catch (error) {
    // A deleted message cannot be edited; the database still keeps the result.
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 10008) {
      console.warn(`El mensaje del sorteo ${id} fue eliminado.`);
    } else {
      throw error;
    }
  }
  await store.markPublished(id);
}

async function publishClosed(id: number): Promise<void> {
  await queueMessageEdit(id, () => updateClosedMessage(id));
}

async function announceWinners(id: number): Promise<void> {
  await queueMessageEdit(id, async () => {
    const giveaway = await store.get(id);
    if (!giveaway || giveaway.status !== 'closed' || giveaway.announcedAt !== null) return;
    const channel = await client.channels.fetch(giveaway.channelId);
    if (!(channel instanceof TextChannel)) throw new Error(`No se pudo acceder al canal ${giveaway.channelId}`);
    await channel.send(winnerAnnouncement(giveaway, await store.winnerIds(id)));
    await store.markAnnounced(id);
  });
}

let sweepRunning = false;
async function sweep(): Promise<void> {
  if (sweepRunning) return;
  sweepRunning = true;
  try {
    const pending = await store.pendingWork();
    for (const id of pending.dueIds) {
      try {
        if (await store.settle(id)) {
          pending.unpublishedIds.push(id);
          pending.unannouncedIds.push(id);
        }
      } catch (error) { console.error(`Error al cerrar sorteo ${id}:`, error); }
    }
    for (const id of pending.unpublishedIds) {
      try { await publishClosed(id); } catch (error) { console.error(`Error al publicar sorteo ${id}:`, error); }
    }
    for (const id of pending.unannouncedIds) {
      try { await announceWinners(id); } catch (error) { console.error(`Error al anunciar ganadores del sorteo ${id}:`, error); }
    }
  } finally {
    sweepRunning = false;
  }
}

function runSweep(): void {
  void sweep().catch((error) => console.error('Error al revisar sorteos pendientes:', error));
}

function replyText(result: 'joined' | 'already' | 'left' | 'absent' | 'ended'): string {
  switch (result) {
    case 'joined': return 'Ya estás participando. ¡Suerte!';
    case 'already': return 'Ya estabas participando.';
    case 'left': return 'Saliste del sorteo.';
    case 'absent': return 'No estabas participando.';
    case 'ended': return 'Este sorteo ya terminó.';
  }
}

async function canManageGiveaways(interaction: ChatInputCommandInteraction): Promise<boolean> {
  if (!interaction.guild || !interaction.member) return false;
  const memberRoleIds = new Set(
    interaction.member instanceof GuildMember
      ? interaction.member.roles.cache.keys()
      : interaction.member.roles,
  );
  let roles = interaction.guild.roles.cache;
  if (!roles.some((role) => role.name === SORTEOS_ROLE_NAME)) {
    roles = await interaction.guild.roles.fetch();
  }
  return hasSorteosRole(memberRoleIds, roles.values());
}

async function handleCommand(interaction: ChatInputCommandInteraction): Promise<void> {
  if (!interaction.inGuild() || !interaction.guildId) {
    await interaction.reply({ content: 'Usa este comando en un servidor.', flags: MessageFlags.Ephemeral });
    return;
  }

  if (interaction.commandName === 'historial') {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const guild = interaction.guild ?? await client.guilds.fetch(interaction.guildId);
    await interaction.editReply(await historyPage(store, guild, interaction.channelId, 0, interaction.user.id));
    return;
  }

  if (interaction.commandName !== 'sorteo') return;
  if (!await canManageGiveaways(interaction)) {
    await interaction.reply({ content: 'Necesitas el rol SORTEOS de este servidor para crear o cerrar sorteos.', flags: MessageFlags.Ephemeral });
    return;
  }

  if (interaction.options.getSubcommand() === 'cerrar') {
    const id = interaction.options.getInteger('id', true);
    const giveaway = await store.getByChannelNumber(interaction.guildId, interaction.channelId, id);
    if (!giveaway) {
      await interaction.reply({ content: 'No encontré ese sorteo en este canal.', flags: MessageFlags.Ephemeral });
      return;
    }
    if (giveaway.creatorId !== interaction.user.id) {
      await interaction.reply({ content: 'Solo quien creó este sorteo puede cerrarlo antes de tiempo.', flags: MessageFlags.Ephemeral });
      return;
    }
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const closed = await store.settle(giveaway.id, Date.now(), true);
    if (!closed) {
      await interaction.editReply(`El sorteo #${id} ya estaba finalizado.`);
      return;
    }
    let pending = false;
    try { await publishClosed(giveaway.id); }
    catch (error) { pending = true; console.error(`No se pudo actualizar el sorteo ${giveaway.id}:`, error); }
    try { await announceWinners(giveaway.id); }
    catch (error) { pending = true; console.error(`No se pudo anunciar ganadores del sorteo ${giveaway.id}:`, error); }
    await interaction.editReply(pending
      ? `Sorteo #${id} finalizado. Reintentaré la actualización y el aviso de ganadores.`
      : `Sorteo #${id} finalizado. Ganadores anunciados en <#${giveaway.channelId}>.`);
    return;
  }

  const channel = interaction.options.getChannel('canal') ?? interaction.channel;
  if (!(channel instanceof TextChannel)) {
    await interaction.reply({ content: 'Elige un canal de texto.', flags: MessageFlags.Ephemeral });
    return;
  }
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const id = await store.create({
    guildId: interaction.guildId,
    channelId: channel.id,
    creatorId: interaction.user.id,
    distributorId: interaction.options.getUser('repartidor')?.id ?? null,
    name: interaction.options.getString('nombre', true),
    prize: interaction.options.getString('premios', true),
    winnerCount: interaction.options.getInteger('ganadores', true),
    weighted: interaction.options.getString('tipo', true) === 'con_peso',
    endsAt: Date.now() + interaction.options.getInteger('duracion_minutos', true) * 60_000,
  });
  const createdGiveaway = (await store.get(id))!;
  let posted: Message | undefined;
  try {
    posted = await channel.send({
      content: createdGiveaway.distributorId ? `📦 Repartidor: <@${createdGiveaway.distributorId}>` : undefined,
      embeds: [openEmbed(createdGiveaway, 0)],
      components: [giveawayButtons()],
      allowedMentions: createdGiveaway.distributorId ? { users: [createdGiveaway.distributorId] } : { parse: [] },
    });
    await store.activate(id, posted.id);
  } catch (error) {
    await store.cancelPublishing(id);
    if (posted) await posted.delete().catch(() => undefined);
    throw error;
  }
  await interaction.editReply(`Sorteo #${createdGiveaway.channelNumber} publicado en <#${channel.id}>.`);
}

async function handlePayoutSelect(interaction: StringSelectMenuInteraction): Promise<void> {
  if (!/^giveaway:paid:\d+$/.test(interaction.customId)) return;
  const giveaway = await store.getByMessage(interaction.message.id);
  if (!giveaway || giveaway.guildId !== interaction.guildId) {
    await interaction.reply({ content: 'No encontré el sorteo.', flags: MessageFlags.Ephemeral });
    return;
  }
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const result = await queueMessageEdit(giveaway.id, async () => {
    const result = await store.toggleWinnerPaid(giveaway.id, interaction.values[0]!, interaction.user.id);
    if (result === 'paid' || result === 'unpaid') await updateClosedMessage(giveaway.id);
    return result;
  });
  if (result === 'forbidden') {
    await interaction.editReply('Solo el repartidor asignado puede marcar las entregas. Si no hay repartidor, puede hacerlo el creador.');
    return;
  }
  if (result === 'missing' || result === 'open') {
    await interaction.editReply('Ese ganador ya no está disponible para marcar.');
    return;
  }
  await interaction.editReply(result === 'paid' ? 'Premio marcado como entregado.' : 'Premio marcado como pendiente.');
}

async function handleButton(interaction: ButtonInteraction): Promise<void> {
  const pageMatch = /^page:(history|entries):(\d+):(\d+):(\d+)$/.exec(interaction.customId);
  if (pageMatch) {
    const [, kind, scopeId, pageText, ownerId] = pageMatch;
    if (interaction.user.id !== ownerId) {
      await interaction.reply({ content: 'Esta tabla pertenece a otra persona.', flags: MessageFlags.Ephemeral });
      return;
    }
    if (!interaction.guildId) return;
    const page = Number(pageText);
    if (kind === 'history') {
      await interaction.deferUpdate();
      const guild = interaction.guild ?? await client.guilds.fetch(interaction.guildId);
      await interaction.editReply(await historyPage(store, guild, interaction.channelId, page, ownerId!));
    } else {
      const giveaway = await store.get(Number(scopeId));
      if (!giveaway || giveaway.guildId !== interaction.guildId) {
        await interaction.reply({ content: 'No encontré el sorteo.', flags: MessageFlags.Ephemeral });
        return;
      }
      await interaction.update(await entriesPage(store, giveaway, page, ownerId!));
    }
    return;
  }

  if (!interaction.customId.startsWith('giveaway:')) return;
  const giveaway = await store.getByMessage(interaction.message.id);
  if (!giveaway || giveaway.guildId !== interaction.guildId) {
    await interaction.reply({ content: 'No encontré el sorteo.', flags: MessageFlags.Ephemeral });
    return;
  }
  const action = interaction.customId.slice('giveaway:'.length);
  if (action === 'join' || action === 'leave') {
    const result = await (action === 'join'
      ? store.join(giveaway.id, interaction.user.id,
        interaction.member instanceof GuildMember
          ? interaction.member.displayName
          : interaction.member?.nick ?? interaction.user.displayName)
      : store.leave(giveaway.id, interaction.user.id));
    await interaction.reply({ content: replyText(result), flags: MessageFlags.Ephemeral });
    if (result === 'joined' || result === 'left') scheduleRefresh(giveaway.id);
    return;
  }
  if (action === 'entries') {
    await interaction.reply({ ...await entriesPage(store, giveaway, 0, interaction.user.id), flags: MessageFlags.Ephemeral });
    return;
  }
  if (action === 'chance') {
    if (giveaway.status !== 'open' || Date.now() >= giveaway.endsAt) {
      await interaction.reply({ content: 'Este sorteo ya terminó.', flags: MessageFlags.Ephemeral });
      return;
    }
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const [entered, entrants, weight] = await Promise.all([
      store.hasEntered(giveaway.id, interaction.user.id),
      store.weightedEntrants(giveaway.id),
      store.userWeight(giveaway.guildId, giveaway.channelId, interaction.user.id),
    ]);
    if (!entered) entrants.push({ userId: interaction.user.id, weight });
    const chance = chanceOfWinning(entrants, interaction.user.id, giveaway.winnerCount, giveaway.weighted);
    const qualifier = entered ? '' : ' si entras ahora';
    const probability = `${(chance.probability * 100).toFixed(2)}%`;
    const lines = [
      `Tu probabilidad de ganar al menos un premio${qualifier}: **${chance.estimated ? 'aprox. ' : ''}${probability}**.`,
      `Participantes considerados: **${entrants.length}** · Ganadores: **${giveaway.winnerCount}**.`,
    ];
    if (giveaway.weighted) {
      lines.push(`Tu peso en este canal: **${weight}**.`);
      if (chance.estimated) lines.push(`Probabilidad exacta de salir primero: **${(chance.firstPick * 100).toFixed(2)}%**. La probabilidad total es una estimación.`);
    }
    await interaction.editReply(lines.join('\n'));
  }
}

client.on(Events.InteractionCreate, async (interaction: Interaction) => {
  try {
    if (interaction.isChatInputCommand()) await handleCommand(interaction);
    else if (interaction.isButton()) await handleButton(interaction);
    else if (interaction.isStringSelectMenu()) await handlePayoutSelect(interaction);
  } catch (error) {
    console.error('Error de interacción:', error);
    const content = 'Ocurrió un error. Revisa los permisos del bot o vuelve a intentarlo.';
    try {
      if (interaction.isRepliable()) {
        if (interaction.deferred) await interaction.editReply({ content });
        else if (interaction.replied) await interaction.followUp({ content, flags: MessageFlags.Ephemeral });
        else await interaction.reply({ content, flags: MessageFlags.Ephemeral });
      }
    } catch (replyError) {
      console.error('No se pudo informar el error:', replyError);
    }
  }
});

let started = false;
client.on(Events.ClientReady, () => {
  console.log(`Conectado como ${client.user?.tag}`);
  if (started) return;
  started = true;
  runSweep();
  void refreshExistingOpenMessages().catch((error) => console.error('Error al actualizar sorteos abiertos:', error));
  setInterval(runSweep, 60_000);
});

await store.connect();
await registerCommands();
await client.login(token);
