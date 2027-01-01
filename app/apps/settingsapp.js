// settingsapp.js - phone-native configuration for everything above.
// Every section is a plain form (d-pad + type), saved to /data/settings.json.
import { esc } from "../lib/page.js";
import { settings } from "../lib/settings.js";
import * as discord from "../lib/discord.js";

export const path = "/settings";
export const meta = { desc: "configure this site" };

const ACTIONS = [["settings", "/settings"]];

const field = (label, control) => `<div class="field"><label>${esc(label)}</label>${control}</div>`;
const text = (name, value, type = "text") =>
  `<input type="${type}" name="${name}" value="${esc(value ?? "")}">`;
const select = (name, options, value) =>
  `<select name="${name}">${options.map((o) => `<option value="${esc(o)}"${o === value ? " selected" : ""}>${esc(o)}</option>`).join("")}</select>`;

async function saveFrom(c, section, fields) {
  const patch = {};
  for (const [key, kind] of Object.entries(fields)) {
    const raw = await c.f(key);
    if (kind === "num") patch[key] = Number(raw) || 0;
    else if (kind === "float") patch[key] = Number(raw.replace(",", ".")) || 0;
    else if (kind === "yesno") patch[key] = raw === "yes";
    else patch[key] = String(raw).trim();
  }
  settings.set(section, patch);
}

// a list of settings pages: [address, name, description]
function menu(c, title, entries, actions) {
  const body = entries.map(([path, name, desc]) =>
    `<a class="row" href="/settings/${path}"><b>${esc(name)}</b><span class="small">${esc(desc)}</span></a>`).join("");
  return c.send({ title, body, actions });
}

export const routes = [
  {
    method: "GET",
    pattern: "/settings",
    fn: (c) => {
      return menu(c, "settings", [
        ["app-settings", "app settings", "settings for individual apps"],
        ["apps", "layout", "show or hide apps and change their order"],
        ["ui", "ui", "colors, font size, row height and home layout"],
        ["about", "about", "what this site is and who made it"],
        ["logout", "logout", "sign this device out"],
      ]);
    },
  },
  {
    method: "GET",
    pattern: "/settings/logout",
    fn: (c) =>
      c.send({
        title: "logout",
        body: `
<div class="body small">do you really want to log out?</div>
<a class="row" href="/logout"><b>yes, log out</b></a>`,
        actions: ACTIONS,
      }),
  },
  {
    method: "GET",
    pattern: "/settings/app-settings",
    fn: (c) => {
      const sections = [
        ["weather", "location, units and timezone for the forecast"],
        ["news", "which topics and nation show up in news"],
        ["games", "which games show up on the games screen"],
        ["maps", "country and saved train routes"],
        ["mistral", "api key, model and system prompt for the ai chat"],
        ["boards", "subreddits and default sort for boards"],
        ["mail", "messages per account and cache time"],
        ["calendar", "how long calendar events stay cached"],
        ...(discord.configured ? [["discord", "server setup, names and the bot profile"]] : []),
      ];
      return menu(c, "app settings", sections.map(([name, desc]) => [name, name, desc]), ACTIONS);
    },
  },
  {
    method: ["GET", "POST"],
    pattern: "/settings/weather",
    fn: async (c) => {
      if (c.method === "POST") {
        await saveFrom(c, "weather", {
          location_name: "str", latitude: "float", longitude: "float",
          timezone: "str", temperature_unit: "str",
        });
        return c.redirect("/settings/weather");
      }
      const w = settings.get("weather");
      const body = `
<form method="post" action="/settings/weather">
${field("location name", text("location_name", w.location_name))}
${field("latitude", text("latitude", w.latitude))}
${field("longitude", text("longitude", w.longitude))}
${field("timezone (e.g. Europe/Berlin)", text("timezone", w.timezone))}
${field("unit", select("temperature_unit", ["celsius", "fahrenheit"], w.temperature_unit))}
<input type="submit" value="save">
</form>`;
      return c.send({ title: "weather", body, actions: ACTIONS });
    },
  },
  {
    // the eight google topics as checkboxes (unique field names, the
    // phone's serializer can not handle shared ones) plus the nation
    // select for the NATION topic
    method: ["GET", "POST"],
    pattern: "/settings/news",
    fn: async (c) => {
      const TOPICS = [
        "business", "entertainment", "health", "nation",
        "science", "sports", "technology", "world",
      ];
      const NATIONS = ["germany", "japan", "us"];

      if (c.method === "POST") {
        const fd = await c.form();
        const topics = {};
        let anyField = false;
        for (const t of TOPICS) {
          if (fd.has(`topic_${t}`)) anyField = true;
          topics[t] = fd.get(`topic_${t}`) === "on";
        }
        if (fd.has("nation")) anyField = true;
        // no fields at all => the phone posted a mangled form: ignore it
        if (!anyField) return c.redirect("/settings/news");
        const nation = NATIONS.includes(String(fd.get("nation"))) ? String(fd.get("nation")) : "germany";
        settings.set("news", { topics, nation });
        return c.redirect("/settings/news");
      }

      const m = settings.get("news");
      const rows = TOPICS.map((t) => {
        const on = (m.topics || {})[t] === true ? " checked" : "";
        return `<div class="field"><label>${esc(t)}</label>
<input type="checkbox" name="topic_${esc(t)}" value="on"${on}></div>`;
      }).join("");
      const body = `
<form method="post" action="/settings/news">
${rows}
${field("nation (what the NATION topic covers)",
  `<select name="nation">${NATIONS.map((n) => `<option value="${n}"${(m.nation || "germany") === n ? " selected" : ""}>${n}</option>`).join("")}</select>`)}
<input type="submit" value="save">
</form>
<div class="body small">the other topics always use the us english edition.</div>`;
      return c.send({ title: "news", body, actions: ACTIONS });
    },
  },
  {
    // which games show on /games, news-topics style: unique checkbox
    // names because the phone's serializer can not handle shared ones
    method: ["GET", "POST"],
    pattern: "/settings/games",
    fn: async (c) => {
      const GAMES = [
        ["trivia", "Trivia! - school knowledge"],
        ["mathmind", "MathMind - mental math"],
        ["blackjack", "Blackjack"],
        ["mines", "Minesweeper"],
      ];
      if (c.method === "POST") {
        const fd = await c.form();
        const games = {};
        let anyField = false;
        for (const [id] of GAMES) {
          if (fd.has(`game_${id}`)) anyField = true;
          games[id] = fd.get(`game_${id}`) === "on";
        }
        // no fields at all => the phone posted a mangled form: ignore it
        if (!anyField) return c.redirect("/settings/games");
        settings.set("games", games);
        return c.redirect("/settings/games");
      }
      const m = settings.get("games");
      const rows = GAMES.map(([id, label]) => {
        const on = m[id] !== false ? " checked" : "";
        return `<div class="field"><label>${esc(label)}</label>
<input type="checkbox" name="game_${esc(id)}" value="on"${on}></div>`;
      }).join("");
      const body = `
<form method="post" action="/settings/games">
${rows}
<input type="submit" value="save">
</form>`;
      return c.send({ title: "games", body, actions: ACTIONS });
    },
  },
  {
    // one home for everything maps: country, and the
    // named-route editor (ported from the old transit section)
    method: ["GET", "POST"],
    pattern: "/settings/maps",
    fn: async (c) => {
      const m = settings.get("maps");

      const del = c.q.get("del");
      if (del !== null && del !== "" && Number(del) >= 0) {
        const routes = m.routes || [];
        if (Number(del) < routes.length) {
          routes.splice(Number(del), 1);
          settings.set("maps", { routes });
        }
        return c.redirect("/settings/maps");
      }

      if (c.method === "POST") {
        const name = ((await c.f("name")) || "").trim();
        const from = ((await c.f("from")) || "").trim();
        const to = ((await c.f("to")) || "").trim();
        if (name && from && to) {
          settings.set("maps", { routes: [...(m.routes || []), { name, from, to }] });
          return c.redirect("/settings/maps");
        }
        const country = ((await c.f("country")) || "").trim().slice(0, 2);
        settings.set("maps", { country: country || m.country });
        return c.redirect("/settings/maps");
      }

      let body = `
<form method="post" action="/settings/maps">
${field("country (2 letters)", text("country", m.country || "de"))}
<input type="submit" value="save">
</form>
<div class="body">trains</div>`;
      const routes = m.routes || [];
      if (!routes.length) body += `<div class="body small">no trains yet</div>`;
      routes.forEach((r, i) => {
        body += `<a class="row" href="/settings/maps?del=${i}"><b>${esc(r.name)}</b>
<span class="small">${esc(r.from)} -> ${esc(r.to)} | tap to remove</span></a>`;
      });
      body += `
<form method="post" action="/settings/maps">
${field("name", text("name", ""))}
${field("from", text("from", ""))}
${field("to", text("to", ""))}
<input type="submit" value="add train">
</form>`;
      return c.send({ title: "maps", body, actions: ACTIONS });
    },
  },
  {
    // the ai's "pre-prompt": the system message describing the user's
    // situation, sent before every conversation turn
    method: ["GET", "POST"],
    pattern: "/settings/mistral",
    fn: async (c) => {
      if (c.method === "POST") {
        const fd = await c.form();
        settings.set("mistral", {
          api_key: String(fd.get("api_key") || "").trim(),
          model: String(fd.get("model") || "").trim() || "mistral-small-latest",
          system: String(fd.get("system") || "").trim(),
        });
        return c.redirect("/settings/mistral");
      }
      const m = settings.get("mistral");
      const body = `
<form method="post" action="/settings/mistral">
${field("api key", text("api_key", m.api_key || ""))}
${field("model", text("model", m.model || "mistral-small-latest"))}
${field("system prompt", `<textarea name="system" rows="8">${esc(m.system || "")}</textarea>`)}
<input type="submit" value="save">
</form>`;
      return c.send({ title: "mistral", body, actions: ACTIONS });
    },
  },
  {
    method: ["GET", "POST"],
    pattern: "/settings/boards",
    fn: async (c) => {
      const b = settings.get("boards");
      let subsRaw = (b.subreddits || []).join("\n");
      let defaultSort = b.default_sort || "hot";
      let instance = b.instance || "";
      let err = "";

      if (c.method === "POST") {
        subsRaw = await c.f("subreddits");
        const sortRaw = await c.f("default_sort");
        defaultSort = ["hot", "new", "top"].includes(sortRaw) ? sortRaw : "hot";
        const fd = await c.form();
        const rawInstance = fd.has("instance")
          ? String(fd.get("instance") || "").trim()
          : instance;
        if (!rawInstance) {
          instance = "";
        } else {
          try {
            const u = new URL(rawInstance);
            if (!/^https?:$/.test(u.protocol)) throw new Error("bad protocol");
            u.search = "";
            u.hash = "";
            instance = u.toString().replace(/\/+$/, "");
          } catch {
            err = "invalid instance url";
            instance = rawInstance;
          }
        }
        if (!err) {
          const subs = subsRaw
            .split(/\r?\n/)
            .map((s) => s.trim().replace(/^[\/r]+/, ""))
            .filter(Boolean);
          settings.set("boards", { subreddits: subs, default_sort: defaultSort, instance });
          return c.redirect("/settings/boards");
        }
      }

      const body = `
${err ? `<div class="err">${esc(err)}</div>` : ""}
<form method="post" action="/settings/boards">
${field("subreddits (one per line)", `<textarea name="subreddits" rows="8">${esc(subsRaw)}</textarea>`)}
${field("default sort", select("default_sort", ["hot", "new", "top"], defaultSort))}
${field("redlib instance (blank = default)", text("instance", instance))}
<input type="submit" value="save">
</form>`;
      return c.send({ title: "boards", body, actions: ACTIONS });
    },
  },
  {
    method: ["GET", "POST"],
    pattern: "/settings/mail",
    fn: async (c) => {
      if (c.method === "POST") {
        await saveFrom(c, "mail", { limit: "num", cache_ttl: "num" });
        return c.redirect("/settings/mail");
      }
      const m = settings.get("mail");
      const body = `
<form method="post" action="/settings/mail">
${field("messages per account", text("limit", m.limit, "number"))}
${field("cache ttl (seconds)", text("cache_ttl", m.cache_ttl, "number"))}
<input type="submit" value="save">
</form>`;
      return c.send({ title: "mail", body, actions: ACTIONS });
    },
  },
  {
    method: ["GET", "POST"],
    pattern: "/settings/calendar",
    fn: async (c) => {
      if (c.method === "POST") {
        await saveFrom(c, "calendar", { cache_ttl: "num" });
        return c.redirect("/settings/calendar");
      }
      const cal = settings.get("calendar");
      const body = `
<form method="post" action="/settings/calendar">
${field("cache ttl (seconds)", text("cache_ttl", cal.cache_ttl, "number"))}
<input type="submit" value="save">
</form>`;
      return c.send({ title: "calendar", body, actions: ACTIONS });
    },
  },
  {
    method: ["GET", "POST"],
    pattern: "/settings/discord",
    fn: async (c) => {
      if (!discord.configured) return c.redirect("/settings");
      let errors = [];
      let note = "";
      if (c.method === "POST") {
        const action = await c.f("action");
        try {
          if (action === "setup") {
            await discord.setupServer();
            note = "server is set up";
          } else if (action === "rename") {
            const ch = await discord.findChat(await c.f("channel"));
            const name = (await c.f("name")).trim();
            if (ch && name && name !== ch.name) await discord.renameChat(ch.id, name);
            note = "renamed";
          } else if (action === "save") {
            const next = {};
            for (const k of ["welcome", "button", "signup_name", "category_name", "chat_name", "first_message", "nick", "bio"])
              next[k] = (await c.f(k)).trim().replace(/\r\n/g, "\n");
            for (const k of ["welcome", "button", "chat_name", "first_message"]) next[k] ||= settings.get("discord")[k];
            errors = await discord.applySettings(next);
            note = errors.length ? "" : "saved";
          }
        } catch (e) {
          errors = [String(e.message || e)];
        }
      }
      const d = settings.get("discord");
      const area = (name, value) => `<textarea name="${name}" rows="4">${esc(value)}</textarea>`;
      const action = (name) => `<input type="hidden" name="action" value="${name}">`;
      let chats = [];
      try { chats = await discord.listChats(); } catch (e) { errors.push(String(e.message || e)); }
      const body = `
${note ? `<div class="body small">${esc(note)}</div>` : ""}
${errors.map((e) => `<div class="err">${esc(e)}</div>`).join("")}
<form method="post" action="/settings/discord">
${action("setup")}
<input type="submit" value="set up server">
</form>
<form method="post" action="/settings/discord">
${action("save")}
${field("sign up channel name", text("signup_name", d.signup_name))}
${field("welcome message", area("welcome", d.welcome))}
${field("button text", text("button", d.button))}
${field("chat category name", text("category_name", d.category_name))}
${field("new chat name ({name} is the person)", text("chat_name", d.chat_name))}
${field("first message in a new chat", area("first_message", d.first_message))}
${field("bot name on this server", text("nick", d.nick))}
${field("bot bio", area("bio", d.bio))}
<input type="submit" value="save">
</form>
${chats.length ? `<div class="body">chats</div>` : ""}
${chats.map((ch) => `<form method="post" action="/settings/discord">
${action("rename")}<input type="hidden" name="channel" value="${esc(ch.id)}">
${text("name", ch.name)}
<input type="submit" value="rename">
</form>`).join("")}`;
      return c.send({ title: "discord", body, actions: ACTIONS });
    },
  },
  {
    method: ["GET", "POST"],
    pattern: "/settings/apps",
    fn: async (c) => {
      if (c.method === "POST") {
        const fd = await c.form();
        if (String(fd.get("appform") || "") !== "1") return c.redirect("/settings/apps");
        const order = [...(settings.get("apps").order || [])];
        const up = String(fd.get("up") || "").trim();
        const i = order.indexOf(up);
        if (i > 0) [order[i - 1], order[i]] = [order[i], order[i - 1]];
        const disabled = [];
        for (const name of order) {
          if (name === "Settings") continue; // escape hatch: always enabled
          if (String(fd.get(`app_${name}`) || "") !== "on") disabled.push(name);
        }
        settings.set("apps", { order, disabled });
        return c.redirect("/settings/apps");
      }
      const a = settings.get("apps");
      const order = a.order || [];
      const disabled = new Set(a.disabled || []);
      // clicking an app name submits the same form and moves it up one row;
      // the checkbox after it still hides/shows the app. one form so ticks
      // are saved along with a move click.
      const rows = order
        .filter((name) => name !== "Settings")
        .map((name) => {
          const on = !disabled.has(name) ? " checked" : "";
          return `<div class="row approw"><button class="appup" type="submit" name="up" value="${esc(name)}">${esc(name)}</button>
<input type="checkbox" name="${esc("app_" + name)}" value="on"${on}></div>`;
        })
        .join("");
      const body = `
<div class="body small">tap an app to move it up</div>
<form method="post" action="/settings/apps">
<input type="hidden" name="appform" value="1">
${rows || '<div class="body small">no apps</div>'}
<input type="submit" value="save">
</form>`;
      return c.send({
        title: "layout",
        body,
        actions: ACTIONS,
        css: ".appup{background:none;border:0;padding:0;margin:0;color:inherit;font:inherit;}.approw{flex-direction:row;justify-content:flex-start;}.approw input[type=checkbox]{margin-left:8px;}",
      });
    },
  },
  {
    method: ["GET", "POST"],
    pattern: "/settings/ui",
    fn: async (c) => {
      if (c.method === "POST") {
        await saveFrom(c, "ui", {
          bg: "str", fg: "str", dim: "str", accent: "str", line: "str",
          font_size: "num", row_height: "num", home: "str",
        });
        return c.redirect("/settings/ui");
      }
      const ui = settings.get("ui");
      const body = `
<form method="post" action="/settings/ui">
${field("background", text("bg", ui.bg))}
${field("foreground", text("fg", ui.fg))}
${field("dim text", text("dim", ui.dim))}
${field("accent", text("accent", ui.accent))}
${field("lines", text("line", ui.line))}
${field("font size", text("font_size", ui.font_size, "number"))}
${field("row height", text("row_height", ui.row_height, "number"))}
${field("home screen", select("home", ["list", "grid"], ui.home))}
<input type="submit" value="save">
</form>`;
      return c.send({ title: "ui", body, actions: ACTIONS });
    },
  },
  {
    method: "GET",
    pattern: "/settings/about",
    fn: (c) =>
      c.send({
        title: "about",
        body: `
<div class="row"><strong>Name:</strong><span class="small">dumb-website</span></div>
<div class="row"><strong>Made by:</strong><span class="small">levitaes feat. pure spite</span></div>
<div class="row"><strong>Platform:</strong><span class="small">Bun</span></div>
<div class="row"><strong>Relation:</strong><span class="small">vaguely related to the levitaes main-website</span></div>
<div class="row"><strong>Target:</strong><span class="small">Opera Mini native v4.4.34891 240x320px</span></div>`,
        actions: ACTIONS,
      }),
  },
];
