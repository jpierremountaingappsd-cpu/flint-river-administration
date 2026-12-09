
const { EmbedBuilder } = require("discord.js");
const { db, getSetting, setSetting } = require("./database/db");

const DIRECTORY_CHANNEL_ID =
  process.env.STAFF_DIRECTORY_CHANNEL_ID;

function categorizePosition(position) {
  const title = position.toLowerCase();

  if (title.includes("superintendent")) {
    return "superintendency";
  }

  if (title.includes("director")) {
    return "directorate";
  }

  if (
    title.includes("principal") ||
    title.includes("assistant principal") ||
    title.includes("associate principal")
  ) {
    return "administration";
  }

  return null;
}

function buildDirectoryEmbeds() {
  const staff = db.prepare(`
    SELECT display_name, position
    FROM staff
    WHERE LOWER(status) = 'active'
    ORDER BY position, display_name
  `).all();

  const sections = [
    {
      id: "superintendency",
      name: "I. SUPERINTENDENCY"
    },
    {
      id: "directorate",
      name: "II. DIRECTORATE"
    },
    {
      id: "administration",
      name: "III. ADMINISTRATION"
    }
  ];

  const fields = [];

  for (const section of sections) {
    const members = staff.filter(
      person => categorizePosition(person.position) === section.id
    );

    if (!members.length) {
      fields.push({
        name: section.name,
        value: "No active personnel listed.",
        inline: false
      });
      continue;
    }

    const lines = members.map(person =>
      `**${person.position}**\n${person.display_name}`
    );

    let currentText = "";

    for (const line of lines) {
      if ((currentText + "\n\n" + line).length > 1024) {
        fields.push({
          name: section.name,
          value: currentText,
          inline: false
        });

        currentText = line;
      } else {
        currentText += currentText ? "\n\n" + line : line;
      }
    }

    if (currentText) {
      fields.push({
        name: section.name,
        value: currentText,
        inline: false
      });
    }
  }

  const embeds = [];
  let currentFields = [];

  for (const field of fields) {
    if (currentFields.length >= 25) {
      embeds.push(currentFields);
      currentFields = [];
    }

    currentFields.push(field);
  }

  if (currentFields.length) {
    embeds.push(currentFields);
  }

  return embeds.map((embedFields, index) =>
    new EmbedBuilder()
      .setColor("#8CCEF0")
      .setTitle("FLINT RIVER HIGH SCHOOL")
      .setDescription(
        index === 0
          ? "**OFFICIAL STAFF DIRECTORY**\nLeadership and Administration"
          : "**OFFICIAL STAFF DIRECTORY**\nContinued"
      )
      .addFields(embedFields)
      .setFooter({
        text: "Flint River High School • Administration"
      })
      .setTimestamp()
  );
}

async function refreshStaffDirectory(client) {
  if (!DIRECTORY_CHANNEL_ID) {
    console.error("Missing STAFF_DIRECTORY_CHANNEL_ID.");
    return;
  }

  try {
    const channel = await client.channels.fetch(
      DIRECTORY_CHANNEL_ID
    );

    if (!channel || !channel.isTextBased()) {
      console.error("Staff directory channel was not found.");
      return;
    }

    const embeds = buildDirectoryEmbeds();
    const savedMessageId = getSetting(
      "staff_directory_message_id"
    );

    if (savedMessageId) {
      try {
        const message = await channel.messages.fetch(
          savedMessageId
        );

        await message.edit({ embeds });

        console.log("Staff directory updated.");
        return;
      } catch (error) {
        console.log(
          "Previous directory message not found. Creating a new one."
        );
      }
    }

    const message = await channel.send({ embeds });

    setSetting(
      "staff_directory_message_id",
      message.id
    );

    console.log("Staff directory published.");
  } catch (error) {
    console.error("Staff directory error:", error);
  }
}

module.exports = {
  refreshStaffDirectory
};
