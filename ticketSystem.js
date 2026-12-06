const {
  ChannelType,
  PermissionFlagsBits,
  EmbedBuilder,
  ActionRowBuilder,
  StringSelectMenuBuilder,
  ButtonBuilder,
  ButtonStyle,
  AttachmentBuilder,
  MessageFlags
} = require("discord.js");

const { db, logAction } = require("./database/db");

const TICKET_CATEGORIES = {
  general: {
    name: "General Assistance",
    description: "General questions and in-game assistance.",
    emoji: "☕",
    roleId: process.env.GENERAL_SUPPORT_ROLE_ID
  },
  staffing: {
    name: "Staffing Assistance",
    description: "Applications, staff reports and ranking concerns.",
    emoji: "👥",
    roleId: process.env.STAFFING_SUPPORT_ROLE_ID
  },
  relations: {
    name: "Relations Assistance",
    description: "Partnerships, affiliations and collaborations.",
    emoji: "🤝",
    roleId: process.env.GENERAL_SUPPORT_ROLE_ID
  },
  moderation: {
    name: "Moderation Assistance",
    description: "Reports and Discord moderation concerns.",
    emoji: "🛡️",
    roleId: process.env.MODERATION_SUPPORT_ROLE_ID
  },
  ownership: {
    name: "Ownership Assistance",
    description: "Urgent senior management and ownership matters.",
    emoji: "🔒",
    roleId: process.env.OWNERSHIP_SUPPORT_ROLE_ID
  }
};

function createTicketPanel() {
  const embed = new EmbedBuilder()
    .setColor("#6B172A")
    .setTitle("☕ COSTA COFFEE | SUPPORT CENTRE")
    .setDescription(
      "Welcome to the Costa Coffee Support Centre!\n\n" +
      "Please select the ticket category that best describes the assistance you require. " +
      "Our team will review your request and direct it to the appropriate department."
    )
    .addFields(
      Object.values(TICKET_CATEGORIES).map(category => ({
        name: `${category.emoji} ${category.name}`,
        value: category.description
      }))
    )
    .setFooter({ text: "Costa Coffee • Customer & Community Support" });

  const menu = new StringSelectMenuBuilder()
    .setCustomId("costa_ticket_category")
    .setPlaceholder("Select a support category")
    .addOptions(
      Object.entries(TICKET_CATEGORIES).map(([value, category]) => ({
        label: category.name,
        description: category.description,
        value,
        emoji: category.emoji
      }))
    );

  return {
    embeds: [embed],
    components: [new ActionRowBuilder().addComponents(menu)]
  };
}

// Retrieve the complete available ticket message history
async function generateTranscript(channel, ticket, closedBy) {
  const messages = [];
  let lastId;

  while (true) {
    const batch = await channel.messages.fetch({
      limit: 100,
      ...(lastId ? { before: lastId } : {})
    });

    if (batch.size === 0) break;

    messages.push(...batch.values());
    lastId = batch.last().id;

    if (batch.size < 100) break;
  }

  messages.sort((a, b) => a.createdTimestamp - b.createdTimestamp);

  const lines = [
    "COSTA COFFEE - SUPPORT TICKET TRANSCRIPT",
    "==========================================",
    "",
    `Ticket Number: #${ticket.id}`,
    `Ticket Creator: ${ticket.username} (${ticket.discord_id})`,
    `Category: ${ticket.category}`,
    `Closed By: ${closedBy.username} (${closedBy.id})`,
    `Transcript Generated: ${new Date().toISOString()}`,
    "",
    "MESSAGE HISTORY",
    "---------------",
    ""
  ];

  for (const message of messages) {
    const timestamp = new Date(message.createdTimestamp).toLocaleString(
      "en-US",
      { timeZone: "UTC", timeZoneName: "short" }
    );

    lines.push(`[${timestamp}] ${message.author.username}:`);

    if (message.content) lines.push(message.content);

    for (const attachment of message.attachments.values()) {
      lines.push(`Attachment: ${attachment.url}`);
    }

    if (message.embeds.length > 0) {
      lines.push(`[${message.embeds.length} embed(s) attached]`);
    }

    lines.push("");
  }

  return lines.join("\n");
}

async function handleTicketInteraction(interaction) {
  if (!interaction.isStringSelectMenu() && !interaction.isButton()) {
    return false;
  }

  // CREATE TICKET
  if (interaction.customId === "costa_ticket_category") {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const categoryKey = interaction.values[0];
    const category = TICKET_CATEGORIES[categoryKey];

    if (!category) {
      await interaction.editReply("Invalid ticket category.");
      return true;
    }

    const existing = db.prepare(`
      SELECT * FROM support_tickets
      WHERE guild_id = ? AND discord_id = ? AND status = 'Open'
    `).get(interaction.guildId, interaction.user.id);

    if (existing) {
      // If the channel was deleted manually, close the stale record
      // instead of locking the user out forever.
      const stillThere = await interaction.guild.channels
        .fetch(existing.channel_id)
        .catch(() => null);

      if (stillThere) {
        await interaction.editReply(
          `You already have an open ticket: <#${existing.channel_id}>`
        );
        return true;
      }

      db.prepare(`
        UPDATE support_tickets
        SET status = 'Closed', closed_at = CURRENT_TIMESTAMP, closed_by = 'system'
        WHERE id = ?
      `).run(existing.id);

      logAction(
        "SUPPORT_TICKET_AUTO_CLOSED",
        interaction.client.user.id,
        existing.discord_id,
        `Ticket #${existing.id} - channel no longer exists`
      );
    }

    if (!category.roleId) {
      await interaction.editReply(
        "This support department has not been configured."
      );
      return true;
    }

    const role = await interaction.guild.roles
      .fetch(category.roleId)
      .catch(() => null);

    if (!role) {
      await interaction.editReply(
        "The support department role could not be found."
      );
      return true;
    }

    const channelName =
      `ticket-${categoryKey}-${interaction.user.username}`
        .toLowerCase()
        .replace(/[^a-z0-9-]/g, "")
        .slice(0, 90) || `ticket-${categoryKey}`;

    const channel = await interaction.guild.channels.create({
      name: channelName,
      type: ChannelType.GuildText,
      permissionOverwrites: [
        {
          id: interaction.guild.roles.everyone.id,
          deny: [PermissionFlagsBits.ViewChannel]
        },
        {
          id: interaction.user.id,
          allow: [
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.SendMessages,
            PermissionFlagsBits.ReadMessageHistory,
            PermissionFlagsBits.AttachFiles
          ]
        },
        {
          id: role.id,
          allow: [
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.SendMessages,
            PermissionFlagsBits.ReadMessageHistory,
            PermissionFlagsBits.AttachFiles
          ]
        },
        {
          id: interaction.client.user.id,
          allow: [
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.SendMessages,
            PermissionFlagsBits.ReadMessageHistory,
            PermissionFlagsBits.ManageChannels,
            PermissionFlagsBits.AttachFiles
          ]
        }
      ]
    });

    let result;

    try {
      result = db.prepare(`
        INSERT INTO support_tickets
        (guild_id, channel_id, discord_id, username, category)
        VALUES (?, ?, ?, ?, ?)
      `).run(
        interaction.guildId,
        channel.id,
        interaction.user.id,
        interaction.user.username,
        category.name
      );
    } catch (error) {
      // Don't leave an orphaned channel with no database record
      console.error("Ticket insert error:", error);
      await channel.delete("Ticket record could not be saved").catch(() => {});
      await interaction.editReply(
        "Your ticket could not be created. Please try again."
      );
      return true;
    }

    logAction(
      "SUPPORT_TICKET_CREATED",
      interaction.user.id,
      interaction.user.id,
      `Ticket #${result.lastInsertRowid} - ${category.name}`
    );

    const ticketEmbed = new EmbedBuilder()
      .setColor("#6B172A")
      .setTitle("☕ COSTA COFFEE | SUPPORT TICKET")
      .setDescription(
        `Welcome, <@${interaction.user.id}>!\n\n` +
        "Your support request has been created successfully. " +
        "Please explain your concern below."
      )
      .addFields(
        { name: "Ticket Number", value: `#${result.lastInsertRowid}`, inline: true },
        { name: "Category", value: category.name, inline: true },
        { name: "Status", value: "Open", inline: true }
      )
      .setFooter({ text: "Costa Coffee Support Team" });

    const closeButton = new ButtonBuilder()
      .setCustomId("costa_ticket_close")
      .setLabel("Close Ticket")
      .setEmoji("🔒")
      .setStyle(ButtonStyle.Danger);

    await channel.send({
      content: `<@${interaction.user.id}> <@&${role.id}>`,
      // Only ping exactly these two, nothing else
      allowedMentions: { users: [interaction.user.id], roles: [role.id] },
      embeds: [ticketEmbed],
      components: [new ActionRowBuilder().addComponents(closeButton)]
    });

    await interaction.editReply(
      `Your **${category.name}** ticket has been created: ${channel}`
    );

    return true;
  }

  // CLOSE TICKET AND GENERATE TRANSCRIPT
  if (interaction.customId === "costa_ticket_close") {
    const ticket = db.prepare(`
      SELECT * FROM support_tickets
      WHERE channel_id = ? AND status = 'Open'
    `).get(interaction.channelId);

    if (!ticket) {
      await interaction.reply({
        content: "This ticket is already closed or does not exist.",
        flags: MessageFlags.Ephemeral
      });
      return true;
    }

    const category = Object.values(TICKET_CATEGORIES).find(
      item => item.name === ticket.category
    );

    const member = await interaction.guild.members
      .fetch(interaction.user.id)
      .catch(() => null);

    const isOwner = interaction.user.id === ticket.discord_id;
    const isSupport = Boolean(
      category?.roleId && member?.roles.cache.has(category.roleId)
    );
    const isAdmin = interaction.memberPermissions?.has(
      PermissionFlagsBits.Administrator
    );

    if (!isOwner && !isSupport && !isAdmin) {
      await interaction.reply({
        content: "You do not have permission to close this ticket.",
        flags: MessageFlags.Ephemeral
      });
      return true;
    }

    await interaction.deferReply();

    const transcriptChannel = await interaction.guild.channels
      .fetch(process.env.TICKET_TRANSCRIPT_CHANNEL_ID)
      .catch(() => null);

    if (!transcriptChannel || !transcriptChannel.isTextBased()) {
      await interaction.editReply(
        "The transcript channel could not be found. Please contact an administrator. The ticket has not been closed."
      );
      return true;
    }

    try {
      const transcriptText = await generateTranscript(
        interaction.channel,
        ticket,
        interaction.user
      );

      const transcriptFile = new AttachmentBuilder(
        Buffer.from(transcriptText, "utf8"),
        { name: `costa-ticket-${ticket.id}-transcript.txt` }
      );

      const transcriptEmbed = new EmbedBuilder()
        .setColor("#6B172A")
        .setTitle("☕ COSTA COFFEE | TICKET TRANSCRIPT")
        .addFields(
          { name: "Ticket Number", value: `#${ticket.id}`, inline: true },
          { name: "Creator", value: ticket.username, inline: true },
          { name: "Category", value: ticket.category, inline: true },
          { name: "Closed By", value: interaction.user.username, inline: true }
        )
        .setTimestamp();

      await transcriptChannel.send({
        embeds: [transcriptEmbed],
        files: [transcriptFile],
        allowedMentions: { parse: [] }
      });

      // Mark the ticket closed only after transcript delivery
      db.prepare(`
        UPDATE support_tickets
        SET status = 'Closed',
            closed_at = CURRENT_TIMESTAMP,
            closed_by = ?
        WHERE channel_id = ?
      `).run(interaction.user.id, interaction.channelId);

      logAction(
        "SUPPORT_TICKET_CLOSED",
        interaction.user.id,
        ticket.discord_id,
        `Ticket #${ticket.id} - ${ticket.category}`
      );

      await interaction.editReply(
        "The ticket transcript has been saved successfully. This channel will now be deleted."
      );

      setTimeout(() => {
        interaction.channel
          .delete("Costa Coffee support ticket closed")
          .catch(console.error);
      }, 5000);
    } catch (error) {
      console.error("Ticket transcript error:", error);

      await interaction.editReply(
        "The transcript could not be generated or delivered. The ticket has not been closed."
      );
    }

    return true;
  }

  return false;
}

module.exports = {
  createTicketPanel,
  handleTicketInteraction
};