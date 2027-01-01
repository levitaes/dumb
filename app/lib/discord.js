// discord.js: the bot behind the discord app. Plain REST calls when a page is
// opened, plus one public route Discord posts button clicks to. Nothing stays
// connected. Which chat belongs to whom is written in the channel topic, so
// there is no local table to fall out of step.
import { createPublicKey, verify } from "node:crypto";
import { settings } from "./settings.js";

const API = process.env.DISCORD_API || "https://discord.com/api/v10";
const TOKEN = process.env.DISCORD_BOT_TOKEN || "";
const GUILD = process.env.DISCORD_GUILD_ID || "";
const PUBLIC_KEY = process.env.DISCORD_PUBLIC_KEY || "";
export const configured = Boolean(TOKEN && GUILD && PUBLIC_KEY);

const TOPIC = "dumb-chat:";
const BUTTON = "dumb_signup";
const PER_CATEGORY = 50;   // Discord's limit

const VIEW = 1n << 10n, SEND = 1n << 11n, HISTORY = 1n << 16n;
const READ_ONLY_DENY = SEND | (1n << 6n) | (1n << 35n) | (1n << 36n) | (1n << 38n);   // reactions and threads
const TALK = VIEW | SEND | HISTORY;
const overwrite = (id, type, allow, deny = 0n) => ({ id, type, allow: String(allow), deny: String(deny) });

async function api(method, path, body) {
  const r = await fetch(API + path, {
    method,
    headers: {
      Authorization: `Bot ${TOKEN}`,
      "User-Agent": "DiscordBot (dumb-website, 1.0)",
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(12000),
  });
  if (r.status === 204) return null;
  const data = await r.json().catch(() => ({}));
  if (r.status === 429) throw new Error(`discord says wait ${Math.ceil(data.retry_after || 60)}s`);
  if (!r.ok) throw Object.assign(new Error(`discord ${r.status}: ${data.message || "request failed"}`), { status: r.status });
  return data;
}

let me = null;
const botId = async () => (me ||= (await api("GET", "/users/@me")).id);

// Discord allows only a few channel list requests a minute, so the list is kept
// for a moment. when it still says wait, the last copy serves. maxAge 0 means
// it must be current
let cache = { at: 0, list: null };
async function channels(maxAge = 15000) {
  if (cache.list && Date.now() - cache.at < maxAge) return cache.list;
  try {
    cache = { at: Date.now(), list: await api("GET", `/guilds/${GUILD}/channels`) };
  } catch (e) {
    if (!cache.list || !maxAge) throw e;
    console.log("discord channel list kept:", String(e.message || e));
  }
  return cache.list;
}
// what this site creates or renames shows at once
const remember = (ch) => {
  if (cache.list) cache.list = [...cache.list.filter((x) => x.id !== ch.id), ch];
  return ch;
};
const isChat = (ch) => ch.type === 0 && String(ch.topic || "").startsWith(TOPIC);

export const snowflakeTime = (id) => Number(BigInt(id) >> 22n) + 1420070400000;

// newest first
export async function listChats(maxAge) {
  const at = (ch) => BigInt(ch.last_message_id || ch.id);
  return (await channels(maxAge)).filter(isChat).sort((a, b) => (at(a) < at(b) ? 1 : -1));
}

// unread messages by chat id, chats with none are left out
export async function unread(seen) {
  const [chats, self] = await Promise.all([listChats(5000), botId()]);
  const counts = {};
  for (const ch of chats) {
    const last = BigInt(seen[ch.id] || 0);
    if (!ch.last_message_id || BigInt(ch.last_message_id) <= last) continue;
    for (const m of await api("GET", `/channels/${ch.id}/messages?limit=15`)) {
      if (m.author?.id === self || BigInt(m.id) <= last) break;
      counts[ch.id] = (counts[ch.id] || 0) + 1;
    }
  }
  return counts;
}

// only chats of this server can be read or written through the site
export async function findChat(id) {
  const pick = (list) => list.find((ch) => ch.id === id);
  return pick(await listChats(Infinity)) || pick(await listChats(5000)) || null;
}

const nameOf = (u) => u?.global_name || u?.username || "someone";

// pictures the phone can show. Discord's own proxy shrinks and compresses them,
// so they never pass through this server
const PHOTO_WIDTH = 220, PHOTO_HEIGHT = 640;
const isPhoto = (a) => /^image\/(jpeg|png|gif|webp)/.test(a.content_type || "") && a.width && a.height && a.proxy_url;
function photo(a) {
  const scale = Math.min(1, PHOTO_WIDTH / a.width, PHOTO_HEIGHT / a.height);
  const width = Math.max(1, Math.round(a.width * scale)), height = Math.max(1, Math.round(a.height * scale));
  const url = new URL(a.proxy_url);
  for (const [k, v] of Object.entries({ format: "jpeg", quality: "low", width, height })) url.searchParams.set(k, v);
  return { id: a.id, url: url.href, width, height };
}

function textOfMessage(m, names) {
  const parts = [String(m.content || "")
    .replace(/<@!?(\d+)>/g, (all, id) => "@" + nameOf(m.mentions?.find((u) => u.id === id)))
    .replace(/<#(\d+)>/g, (all, id) => "#" + (names.get(id) || "channel"))
    .replace(/<a?(:\w+:)\d+>/g, "$1")];
  if (m.attachments?.some((a) => !isPhoto(a))) parts.push("(attachment)");
  if (m.sticker_items?.length) parts.push("(sticker)");
  return parts.filter(Boolean).join("\n");
}

// one page of a chat, oldest first and ready to print. before is the message id to
// go back from, older says whether there is more beyond this page
export async function readChat(id, limit = 8, before = "") {
  // one extra is asked for to know whether there is more. discord gives 100 at most
  const from = /^\d+$/.test(before) ? `&before=${before}` : "";
  const [raw, all, self] = await Promise.all([api("GET", `/channels/${id}/messages?limit=${limit + 1}${from}`), channels(Infinity), botId()]);
  const list = raw.slice(0, limit);
  const oldest = list.at(-1)?.id;
  const names = new Map(all.map((ch) => [ch.id, ch.name]));
  const messages = list.reverse()
    .map((m) => ({
      id: m.id,
      author: m.author?.id === self ? "you" : nameOf(m.author),
      at: snowflakeTime(m.id),
      text: textOfMessage(m, names),
      photos: (m.attachments || []).filter(isPhoto).map(photo),
    }))
    .filter((m) => m.text || m.photos.length);
  return { messages, older: raw.length > limit, oldest };
}

export const send = (id, content) =>
  api("POST", `/channels/${id}/messages`, { content: content.slice(0, 2000), allowed_mentions: { parse: [] } });

export const renameChat = async (id, name) => remember(await api("PATCH", `/channels/${id}`, { name: name.slice(0, 100) }));

const welcome = (cfg) => ({
  content: cfg.welcome.slice(0, 2000),
  allowed_mentions: { parse: [] },
  components: [{ type: 1, components: [{ type: 2, style: 1, custom_id: BUTTON, emoji: { name: "\u{1F4AC}" }, label: cfg.button.slice(0, 80) }] }],
});

async function postWelcome(cfg) {
  if (cfg.message_id) {
    try { return await api("PATCH", `/channels/${cfg.signup_id}/messages/${cfg.message_id}`, welcome(cfg)); }
    catch (e) { if (e.status !== 404) throw e; }
  }
  const msg = await api("POST", `/channels/${cfg.signup_id}/messages`, welcome(cfg));
  settings.set("discord", { message_id: msg.id });
}

// safe to run again: it only creates what is missing and deletes nothing
export async function setupServer() {
  const self = await botId();
  const everyone = (await api("GET", `/guilds/${GUILD}/roles`)).find((r) => r.id === GUILD);
  // newcomers see nothing by default, channels then allow them in one by one
  await api("PATCH", `/guilds/${GUILD}/roles/${GUILD}`, { permissions: String(BigInt(everyone.permissions) & ~VIEW) });
  await api("PATCH", `/guilds/${GUILD}`, { default_message_notifications: 0 });

  let cfg = settings.get("discord");
  const have = new Set((await channels(0)).map((ch) => ch.id));
  if (!have.has(cfg.signup_id)) {
    const ch = remember(await api("POST", `/guilds/${GUILD}/channels`, {
      name: cfg.signup_name, type: 0,
      permission_overwrites: [overwrite(GUILD, 0, VIEW | HISTORY, READ_ONLY_DENY), overwrite(self, 1, TALK)],
    }));
    cfg = settings.set("discord", { signup_id: ch.id, message_id: "" });
  }
  if (!have.has(cfg.category_id)) {
    const ch = remember(await api("POST", `/guilds/${GUILD}/channels`, {
      name: cfg.category_name, type: 4,
      permission_overwrites: [overwrite(GUILD, 0, 0n, VIEW), overwrite(self, 1, TALK)],
    }));
    cfg = settings.set("discord", { category_id: ch.id });
  }
  await postWelcome(cfg);
}

// saves the settings form and carries the changes over to the server.
// returns what did not work, a failed rename keeps the old name
export async function applySettings(next) {
  const old = settings.get("discord");
  const errors = [];
  const attempt = async (fn) => { try { await fn(); return true; } catch (e) { errors.push(String(e.message || e)); return false; } };

  settings.set("discord", { welcome: next.welcome, button: next.button, chat_name: next.chat_name, first_message: next.first_message });
  for (const [key, id] of [["signup_name", old.signup_id], ["category_name", old.category_id]]) {
    if (!next[key] || next[key] === old[key]) continue;
    if (!id || await attempt(() => renameChat(id, next[key]))) settings.set("discord", { [key]: next[key] });
  }
  if (old.message_id && (next.welcome !== old.welcome || next.button !== old.button)) await attempt(() => postWelcome(settings.get("discord")));
  if (next.nick !== old.nick || next.bio !== old.bio) {
    if (await attempt(() => api("PATCH", `/guilds/${GUILD}/members/@me`, { nick: next.nick || null, bio: next.bio || null })))
      settings.set("discord", { nick: next.nick, bio: next.bio });
  }
  return errors;
}

// ---- the button ----
const opening = new Set();   // users whose chat is being made right now

async function openChat(user, name) {
  const all = await channels(0);
  const mine = all.find((ch) => isChat(ch) && ch.topic === TOPIC + user);
  if (mine) return `you already have a chat: <#${mine.id}>`;

  const cfg = settings.get("discord");
  const self = await botId();
  const room = cfg.category_id && all.filter((ch) => ch.parent_id === cfg.category_id).length < PER_CATEGORY;
  const ch = remember(await api("POST", `/guilds/${GUILD}/channels`, {
    name: cfg.chat_name.replaceAll("{name}", name).slice(0, 100), type: 0, topic: TOPIC + user,
    ...(room ? { parent_id: cfg.category_id } : {}),
    // set on the channel itself, so it stays private outside the category too
    permission_overwrites: [overwrite(GUILD, 0, 0n, VIEW), overwrite(user, 1, TALK), overwrite(self, 1, TALK)],
  }));
  await api("POST", `/channels/${ch.id}/messages`, {
    content: `<@${user}> ${cfg.first_message}`.slice(0, 2000),
    allowed_mentions: { users: [user] },
  });
  return `your chat is ready: <#${ch.id}>`;
}

async function finish(it) {
  const user = it.member.user.id;
  let content = "your chat is being made";
  if (!opening.has(user)) {
    opening.add(user);
    try { content = await openChat(user, it.member.nick || nameOf(it.member.user)); }
    catch (e) { console.log("discord signup failed:", String(e.message || e)); content = "that did not work, please try again later"; }
    finally { opening.delete(user); }
  }
  // the interaction token is the credential here, no bot token needed
  await api("PATCH", `/webhooks/${it.application_id}/${it.token}/messages/@original`, { content });
}

const fromDiscord = (req, raw) => {
  try {
    const key = createPublicKey({
      key: Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), Buffer.from(PUBLIC_KEY, "hex")]),
      format: "der", type: "spki",
    });
    const signed = Buffer.concat([Buffer.from(req.headers.get("x-signature-timestamp") || ""), raw]);
    return verify(null, signed, key, Buffer.from(req.headers.get("x-signature-ed25519") || "", "hex"));
  } catch {
    return false;
  }
};

// the one route without a login: only requests signed by Discord get past
export async function interactions(req) {
  if (!configured || req.method !== "POST" || Number(req.headers.get("content-length") || 0) > 65536)
    return new Response("not found", { status: 404 });
  const raw = Buffer.from(await req.arrayBuffer());
  if (!fromDiscord(req, raw)) return new Response("bad signature", { status: 401 });
  const it = JSON.parse(raw.toString());
  if (it.type === 1) return Response.json({ type: 1 });   // Discord checking the address
  if (it.type !== 3 || it.data?.custom_id !== BUTTON || it.guild_id !== GUILD)
    return Response.json({ type: 4, data: { content: "this button no longer works", flags: 64 } });
  // answer within 3 seconds, make the channel afterwards. only the clicker sees either
  finish(it).catch((e) => console.log("discord reply failed:", String(e.message || e)));
  return Response.json({ type: 5, data: { flags: 64 } });
}
