// discord.js: the chats people opened on the discord server, as a messenger.
import { esc } from "../lib/page.js";
import { settings } from "../lib/settings.js";
import { fmtDate } from "../lib/web.js";
import { configured, listChats, findChat, readChat, send, snowflakeTime } from "../lib/discord.js";

if (!configured) throw new Error("DISCORD_BOT_TOKEN, DISCORD_GUILD_ID or DISCORD_PUBLIC_KEY missing");

export const path = "/discord";
export const meta = { desc: "chats" };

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
      let body = "";
      for (const m of list) {
        body += `<div class="msg"><div class="small">${esc(m.author)} | ${esc(when(m.at))}</div><div class="mtext">${esc(m.text)}</div></div>`;
      }
      body += `<form id="end" method="post" action="/discord/${esc(ch.id)}">
<textarea name="text" rows="3"></textarea>
<input type="submit" value="send">
</form>`;
      const line = settings.get("ui").line;
      // the address has to change, or the browser only jumps to #end without loading
      const again = c.q.get("r") === "1" ? "0" : "1";
      return c.send({
        title: ch.name,
        body,
        actions: [["chats", "/discord"], ["refresh", `/discord/${ch.id}?r=${again}#end`]],
        css: `.msg{padding:7px 10px;border-bottom:1px solid ${line};}.mtext{white-space:pre-wrap;word-break:break-word;}`,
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
      if (text) await send(ch.id, text);
      return c.redirect(`/discord/${ch.id}#end`);
    },
  },
];
