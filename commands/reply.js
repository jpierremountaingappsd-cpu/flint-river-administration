
const {
  SlashCommandBuilder,
  MessageFlags
} = require("discord.js");

const {
  db,
  logAction
} = require("../database/db");

const {
  isSchoolAdmin
} = require("../utils");

module.exports = {
  data: new SlashCommandBuilder()
    .setName("reply")
    .setDescription("Reply to an administration enquiry.")
    .setDMPermission(false)
    .addIntegerOption(option =>
      option
        .setName("ticket")
        .setDescription("Enquiry reference number")
        .setRequired(true)
    )
    .addStringOption(option =>
      option
        .setName("message")
        .setDescription("Your response")
        .setRequired(true)
        .setMaxLength(2000)
    ),

  async execute(interaction) {

    // Acknowledge immediately to avoid Discord's 3-second timeout.
    await interaction.deferReply({
      flags: MessageFlags.Ephemeral
    });

    // Check administrator permissions.
    if (!isSchoolAdmin(interaction.member)) {
      return interaction.editReply(
        "You are not authorized to reply to enquiries."
      );
    }

    const ticketId = interaction.options.getInteger("ticket");
    const response = interaction.options.getString("message", true);

    // Find the enquiry.
    let ticket;

    try {
      ticket = db.prepare(
        "SELECT * FROM inbox_tickets WHERE id = ?"
      ).get(ticketId);
    } catch (error) {
      console.error("Inbox ticket lookup error:", error);

      return interaction.editReply(
        "An error occurred while retrieving the enquiry."
      );
    }

    if (!ticket || ticket.status !== "Open") {
      return interaction.editReply(
        "That enquiry does not exist or is already closed."
      );
    }

    // Send the response to the customer.
    try {
      const user = await interaction.client.users.fetch(
        ticket.discord_id
      );

      await user.send({
        content: response,
        allowedMentions: {
          parse: []
        }
      });

    } catch (error) {
      console.error("Inbox reply DM error:", error);

      return interaction.editReply(
        "The response could not be delivered. The member may have disabled DMs."
      );
    }

    // Record the outgoing response.
    try {
      db.prepare(`
        INSERT INTO inbox_messages
        (ticket_id, sender_id, message, direction)
        VALUES (?, ?, ?, 'Outgoing')
      `).run(
        ticketId,
        interaction.user.id,
        response
      );

      logAction(
        "INBOX_REPLY_SENT",
        interaction.user.id,
        ticket.discord_id,
        `Enquiry #${ticketId}`
      );

    } catch (error) {
      console.error("Inbox reply logging error:", error);
    }

    // Send a copy to the administration inbox.
    try {
      const inbox = await interaction.client.channels.fetch(
        process.env.ADMIN_INBOX_CHANNEL_ID
      );

      if (inbox && inbox.isTextBased()) {
        await inbox.send({
          content:
            `**RESPONSE SENT — #${ticketId}**\n` +
            `**Administrator:** ${interaction.user.tag}\n\n` +
            response.slice(0, 1700),

          allowedMentions: {
            parse: []
          }
        });
      }

    } catch (error) {
      console.error("Inbox copy error:", error);
    }

    // Confirm successful delivery.
    return interaction.editReply(
      `Your response was delivered for enquiry #${ticketId}.`
    );
  }
};
