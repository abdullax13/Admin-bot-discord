const {
  Client,
  GatewayIntentBits,
  Partials,
  PermissionsBitField,
  ChannelType,
  REST,
  Routes,
  SlashCommandBuilder,
} = require("discord.js");

const TOKEN = process.env.DISCORD_TOKEN;
const CLIENT_ID = process.env.CLIENT_ID;
const GUILD_ID = process.env.GUILD_ID; // optional (recommended for fast dev)

if (!TOKEN || !CLIENT_ID) {
  console.error("Missing DISCORD_TOKEN or CLIENT_ID in environment variables.");
  process.exit(1);
}

const client = new Client({
  intents: [GatewayIntentBits.Guilds],
  partials: [Partials.GuildMember],
});

// ---------- CONFIG (عدلها على راحتك) ----------
const CONFIG = {
  roles: [
    { name: "Admin", color: 0xff3b30, perms: ["Administrator"] },
    { name: "Moderator", color: 0xff9500, perms: ["ManageMessages", "KickMembers", "BanMembers", "ManageChannels"] },
    { name: "Member", color: 0x34c759, perms: [] },
    { name: "Guest", color: 0x8e8e93, perms: [] },
  ],
  categories: [
    {
      name: "📌 INFORMATION",
      channels: [
        { name: "welcome", type: "text", mode: "read_only_everyone" },
        { name: "rules", type: "text", mode: "read_only_everyone" },
        { name: "announcements", type: "text", mode: "admin_only_write" },
      ],
    },
    {
      name: "💬 GENERAL",
      channels: [
        { name: "general", type: "text", mode: "everyone_chat" },
        { name: "support", type: "text", mode: "everyone_chat" },
      ],
    },
    {
      name: "🛡️ STAFF",
      channels: [
        { name: "staff-chat", type: "text", mode: "staff_only" },
        { name: "admin-room", type: "text", mode: "admin_only" },
      ],
    },
    {
      name: "🔊 VOICE",
      channels: [
        { name: "General Voice", type: "voice", mode: "everyone_voice" },
        { name: "Gaming Voice", type: "voice", mode: "everyone_voice" },
        { name: "Admin Voice", type: "voice", mode: "admin_only" },
      ],
    },
  ],
};

function toPermOverwrites(guild, mode, roleIds) {
  const everyone = guild.roles.everyone;

  const base = [];

  const allow = (id, perms) => base.push({ id, allow: perms, deny: [] });
  const deny = (id, perms) => base.push({ id, allow: [], deny: perms });

  const ADMIN = roleIds.Admin;
  const MOD = roleIds.Moderator;

  switch (mode) {
    case "read_only_everyone":
      // everyone can view, but cannot send messages
      allow(everyone.id, [PermissionsBitField.Flags.ViewChannel]);
      deny(everyone.id, [PermissionsBitField.Flags.SendMessages, PermissionsBitField.Flags.AddReactions]);
      // admins/mods can write
      if (ADMIN) allow(ADMIN, [PermissionsBitField.Flags.SendMessages, PermissionsBitField.Flags.AddReactions]);
      if (MOD) allow(MOD, [PermissionsBitField.Flags.SendMessages, PermissionsBitField.Flags.AddReactions]);
      break;

    case "admin_only_write":
      // everyone can view, only admin/mod can send
      allow(everyone.id, [PermissionsBitField.Flags.ViewChannel]);
      deny(everyone.id, [PermissionsBitField.Flags.SendMessages]);
      if (ADMIN) allow(ADMIN, [PermissionsBitField.Flags.SendMessages]);
      if (MOD) allow(MOD, [PermissionsBitField.Flags.SendMessages]);
      break;

    case "everyone_chat":
      allow(everyone.id, [PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages, PermissionsBitField.Flags.AddReactions]);
      break;

    case "staff_only":
      // hide from everyone, visible to mod/admin
      deny(everyone.id, [PermissionsBitField.Flags.ViewChannel]);
      if (MOD) allow(MOD, [PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages]);
      if (ADMIN) allow(ADMIN, [PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages]);
      break;

    case "admin_only":
      deny(everyone.id, [PermissionsBitField.Flags.ViewChannel]);
      if (ADMIN) allow(ADMIN, [PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages]);
      break;

    case "everyone_voice":
      allow(everyone.id, [PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.Connect, PermissionsBitField.Flags.Speak]);
      break;

    default:
      // fallback: open
      allow(everyone.id, [PermissionsBitField.Flags.ViewChannel]);
      break;
  }

  return base;
}

async function ensureRole(guild, roleSpec) {
  const existing = guild.roles.cache.find((r) => r.name === roleSpec.name);
  if (existing) return existing;

  const permissions = new PermissionsBitField();
  for (const p of roleSpec.perms || []) {
    permissions.add(PermissionsBitField.Flags[p] ?? PermissionsBitField.Flags.Administrator);
  }

  return guild.roles.create({
    name: roleSpec.name,
    color: roleSpec.color,
    permissions,
    reason: "Auto setup: creating role",
  });
}

async function ensureCategory(guild, name) {
  const existing = guild.channels.cache.find(
    (c) => c.type === ChannelType.GuildCategory && c.name === name
  );
  if (existing) return existing;

  return guild.channels.create({
    name,
    type: ChannelType.GuildCategory,
    reason: "Auto setup: creating category",
  });
}

async function ensureChannel(guild, parent, chSpec, overwrites) {
  const found = guild.channels.cache.find(
    (c) =>
      c.name === chSpec.name &&
      c.parentId === parent.id &&
      ((chSpec.type === "text" && c.type === ChannelType.GuildText) ||
        (chSpec.type === "voice" && c.type === ChannelType.GuildVoice))
  );
  if (found) return found;

  const type =
    chSpec.type === "voice" ? ChannelType.GuildVoice : ChannelType.GuildText;

  return guild.channels.create({
    name: chSpec.name,
    type,
    parent: parent.id,
    permissionOverwrites: overwrites,
    reason: "Auto setup: creating channel",
  });
}

async function runSetup(guild) {
  // roles
  const roleIds = {};
  for (const roleSpec of CONFIG.roles) {
    const role = await ensureRole(guild, roleSpec);
    roleIds[roleSpec.name] = role.id;
  }

  // categories + channels
  for (const cat of CONFIG.categories) {
    const category = await ensureCategory(guild, cat.name);

    for (const ch of cat.channels) {
      const overwrites = toPermOverwrites(guild, ch.mode, roleIds);
      await ensureChannel(guild, category, ch, overwrites);
    }
  }

  return roleIds;
}

// ---------- Slash Command Registration ----------
async function registerCommands() {
  const commands = [
    new SlashCommandBuilder()
      .setName("setup")
      .setDescription("Create a full server structure: roles, categories, channels, permissions.")
  ].map((c) => c.toJSON());

  const rest = new REST({ version: "10" }).setToken(TOKEN);

  if (GUILD_ID) {
    await rest.put(Routes.applicationGuildCommands(CLIENT_ID, GUILD_ID), { body: commands });
    console.log("Registered guild slash commands.");
  } else {
    await rest.put(Routes.applicationCommands(CLIENT_ID), { body: commands });
    console.log("Registered global slash commands (may take time to appear).");
  }
}

client.on("ready", async () => {
  console.log(`Logged in as ${client.user.tag}`);
  try {
    await registerCommands();
  } catch (e) {
    console.error("Command registration failed:", e);
  }
});

client.on("interactionCreate", async (interaction) => {
  if (!interaction.isChatInputCommand()) return;
  if (interaction.commandName !== "setup") return;

  // Only allow users with ManageGuild or Administrator to run setup
  const member = interaction.member;
  const hasPerm =
    member.permissions.has(PermissionsBitField.Flags.ManageGuild) ||
    member.permissions.has(PermissionsBitField.Flags.Administrator);

  if (!hasPerm) {
    await interaction.reply({ content: "ما عندك صلاحية تسوي setup. لازم Manage Server أو Administrator.", ephemeral: true });
    return;
  }

  await interaction.reply({ content: "قاعد أسوي إعداد السيرفر... شوي 🔧", ephemeral: true });

  try {
    await runSetup(interaction.guild);
    await interaction.followUp({ content: "تم ✅ سويت الرتب + الكاتيجوري + الرومات + الصلاحيات.", ephemeral: true });
  } catch (e) {
    console.error(e);
    await interaction.followUp({ content: "صار خطأ أثناء الإعداد. شيّك اللوقز في Railway.", ephemeral: true });
  }
});

client.login(TOKEN);
