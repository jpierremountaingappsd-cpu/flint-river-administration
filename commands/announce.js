
const {
  SlashCommandBuilder,
  ChannelType
} = require("discord.js");

const { isSchoolAdmin } = require("../utils");

// Prevent the same interaction from being processed twice
const processedAnnouncements = new Set();

module.exports = {
  data: new SlashCommandBuilder()
    .setName("announce")
    .setDescription("Publish a Costa Coffee announcement.")
    .addChannelOption(option =>
      option
        .setName("channel")
        .setDescription("Channel for the announcement")
        .addChannelTypes(ChannelType.GuildText)
        .setRequired(true)
    )
    .addStringOption(option =>
      option
        .setName("message")
        .setDescription("Write your announcement")
        .setRequired(true)
        .setMaxLength(2000)
    ),

  async execute(interaction) {
    // Check authorization
    if (!isSchoolAdmin(interaction.member)) {
      return interaction.reply({
        content: "You are not authorized to publish announcements.",
        ephemeral: true
      });
    }

    // Prevent duplicate execution of the same interaction
    if (processedAnnouncements.has(interaction.id)) {
      console.warn(
        `[ANNOUNCE DEBUG] Duplicate interaction blocked: ${interaction.id}`
      );
      return;
    }

    processedAnnouncements.add(interaction.id);

    console.log(
      `[ANNOUNCE DEBUG] Processing interaction: ${interaction.id} | Process: ${process.pid}`
    );

    const channel = interaction.options.getChannel("channel");
    const message = interaction.options.getString("message", true);

    try {
      await channel.send({
        content: message,
        allowedMentions: {
          parse: ["users", "roles", "everyone"]
        }
      });

      await interaction.reply({
        content: `Announcement successfully published in ${channel}.`,
        ephemeral: true
      });

    } catch (error) {
      console.error("Announcement error:", error);

      const response = {
        content: "Unable to publish the announcement. Check the bot's channel permissions.",
        ephemeral: true
      };

      if (interaction.replied || interaction.deferred) {
        await interaction.followUp(response).catch(() => {});
      } else {
        await interaction.reply(response).catch(() => {});
      }

    } finally {
      // Keep a short-lived record to prevent immediate duplicate execution
      setTimeout(() => {
        processedAnnouncements.delete(interaction.id);
      }, 60_000);
    }
  }
};
