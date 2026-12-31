// discord.js: the chats people opened on the discord server, as a messenger.
import { readFileSync, writeFileSync } from "node:fs";
import { esc } from "../lib/page.js";
import { later } from "../lib/later.js";
import { settings } from "../lib/settings.js";
import { fmtDate } from "../lib/web.js";
import { t9Button, t9Open } from "../lib/t9/editor.js";
import { configured, listChats, findChat, readChat, send, snowflakeTime, unread } from "../lib/discord.js";

if (!configured) throw new Error("DISCORD_BOT_TOKEN, DISCORD_GUILD_ID or DISCORD_PUBLIC_KEY missing");

export const path = "/discord";
export const meta = { desc: "chats" };

// the newest message seen in each chat, only ids are kept
const SEEN_PATH = "/data/discord-seen.json";
let seen = {};
try { seen = JSON.parse(readFileSync(SEEN_PATH, "utf8")); } catch {}
const unreadCount = later(() => unread(seen));
// discord sends nothing on its own, so opening the home screen looks it up
export const count = () => unreadCount.fresh();

function markSeen(channel, message) {
  if (!message || seen[channel] === message) return;
  seen[channel] = message;
  try { writeFileSync(SEEN_PATH, JSON.stringify(seen)); } catch (e) { console.log("discord: save failed:", String(e)); }
  unreadCount.expire();
}

const when = (ms) => fmtDate(ms, settings.get("weather").timezone);
const gone = (c) => c.send({ title: "discord", body: `<div class="body small">no such chat</div>`, actions: [["chats", "/discord"]] });

export const routes = [
  {
    method: "GET",
    pattern: "/discord",
    fn: async (c) => {
      const list = await listChats();
      let body = "";
      if (!list.length) body = `<div class="body small">no chats yet</div>`;
      for (const ch of list) {
        body += `<a class="row" href="/discord/${esc(ch.id)}#end"><b>${esc(ch.name)}</b>
<span class="small">${esc(when(snowflakeTime(ch.last_message_id || ch.id)))}</span></a>`;
      }
      return c.send({ title: "discord", body, actions: [["refresh", "/discord"]] });
    },
  },
  {
    method: "GET",
    pattern: "/discord/:channel",
    fn: async (c) => {
      const ch = await findChat(c.params[0]);
      if (!ch) return gone(c);
      const list = await readChat(ch.id);
      markSeen(ch.id, list.at(-1)?.id);
      // one picture at a time is shown in its message, the others stay links
      const open = c.q.get("img");
      const picture = (m, p) => p.id === open
        ? `<a class="mimg" href="/discord/${esc(ch.id)}#m${esc(m.id)}"><img src="${esc(p.url)}" width="${p.width}" height="${p.height}" alt="image"></a>`
        : `<a class="mimg" href="/discord/${esc(ch.id)}?img=${esc(p.id)}#m${esc(m.id)}">image</a>`;
      let body = "";
      for (const m of list) {
        body += `<div class="msg" id="m${esc(m.id)}"><div class="small">${esc(m.author)} | ${esc(when(m.at))}</div><div class="mtext">${esc(m.text)}</div>${m.photos.map((p) => picture(m, p)).join("")}</div>`;
      }
      body += `<form id="end" method="post" action="/discord/${esc(ch.id)}">
<textarea name="text" rows="3"></textarea>
${t9Button()} <input type="submit" value="send">
</form>`;
      const line = settings.get("ui").line;
      // the address has to change, or the browser only jumps to #end without loading
      const again = c.q.get("r") === "1" ? "0" : "1";
      return c.send({
        title: ch.name,
        body,
        actions: [["chats", "/discord"], ["refresh", `/discord/${ch.id}?r=${again}#end`]],
        css: `.msg{padding:7px 10px;border-bottom:1px solid ${line};}.mtext{white-space:pre-wrap;word-break:break-word;}.mimg{display:block;padding:4px 0;color:${settings.get("ui").accent};}.mimg img{display:block;max-width:100%;height:auto;border:0;}`,
      });
    },
  },
  {
    method: "POST",
    pattern: "/discord/:channel",
    fn: async (c) => {
      const ch = await findChat(c.params[0]);
      if (!ch) return gone(c);
      const text = (await c.f("text")).trim();
      if (await c.f("tt9")) return t9Open(c, { to: `/discord/${ch.id}`, back: `/discord/${ch.id}#end`, draft: text });
      if (text) await send(ch.id, text);
      return c.redirect(`/discord/${ch.id}#end`);
    },
  },
];
