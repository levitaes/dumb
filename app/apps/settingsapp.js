// settingsapp.js - phone-native configuration for everything above.
// Every section is a plain form (d-pad + type), saved to /data/settings.json.
import { esc } from "../lib/page.js";
import { settings } from "../lib/settings.js";

export const path = "/settings";
export const meta = { desc: "configure this site" };

const NAV = [["apps", "/"], ["settings", "/settings"]];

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

export const routes = [
  {
    method: "GET",
    pattern: "/settings",
    fn: (c) => {
      const sections = [
        ["weather"], ["maps"], ["mistral"], ["boards"], ["mail"],
        ["calendar"], ["apps"], ["ui"], ["about"],
      ];
      let body = "";
      for (const [name] of sections) {
        body += `<a class="row" href="/settings/${name}"><b>${esc(name)}</b></a>`;
      }
      return c.send({
        title: "settings",
        body,
        actions: [["logout", "/logout"]],
      });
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
      return c.send({ title: "weather", body, nav: NAV });
    },
  },
  {
    // one home for everything maps: area clarifier, country, and the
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
        const clarifier = ((await c.f("clarifier")) || "").trim();
        const country = ((await c.f("country")) || "").trim().slice(0, 2);
        settings.set("maps", { city: clarifier, country: country || m.country });
        return c.redirect("/settings/maps");
      }

      let body = `
<form method="post" action="/settings/maps">
${field("area clarifier", text("clarifier", m.city || ""))}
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
      return c.send({ title: "maps", body, nav: NAV });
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
      return c.send({ title: "mistral", body, nav: NAV });
    },
  },
  {
    method: ["GET", "POST"],
    pattern: "/settings/boards",
    fn: async (c) => {
      if (c.method === "POST") {
        const subs = (await c.f("subreddits"))
          .split(/\r?\n/)
          .map((s) => s.trim().replace(/^[\/r]+/, ""))
          .filter(Boolean);
        settings.set("boards", {
          subreddits: subs,
          default_sort: (await c.f("default_sort")) || "hot",
        });
        return c.redirect("/settings/boards");
      }
      const b = settings.get("boards");
      const body = `
<form method="post" action="/settings/boards">
${field("subreddits (one per line)", `<textarea name="subreddits" rows="8">${esc((b.subreddits || []).join("\n"))}</textarea>`)}
${field("default sort", select("default_sort", ["hot", "new", "top"], b.default_sort))}
<input type="submit" value="save">
</form>`;
      return c.send({ title: "boards", body, nav: NAV });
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
      return c.send({ title: "mail", body, nav: NAV });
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
      return c.send({ title: "calendar", body, nav: NAV });
    },
  },
  {
    method: ["GET", "POST"],
    pattern: "/settings/apps",
    fn: async (c) => {
      if (c.method === "POST") {
        const fd = await c.form();
        const order = String(fd.get("order") || "")
          .split(/\r?\n/)
          .map((s) => s.trim())
          .filter(Boolean);
        // no order field => the phone posted an empty/mangled form: ignore it
        if (!order.length) return c.redirect("/settings/apps");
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
      // checkboxes carry unique names — the phone's form serializer
      // mishandles repeated field names, not checkboxes themselves.
      // "Settings" is always on by code, so it gets no checkbox at all.
      const rows = order
        .filter((name) => name !== "Settings")
        .map((name) => {
          const on = !disabled.has(name) ? " checked" : "";
          return `<div class="field"><label>${esc(name)}</label>
<input type="checkbox" name="${esc("app_" + name)}" value="on"${on}></div>`;
        })
        .join("");
      const body = `
<form method="post" action="/settings/apps">
${rows || '<div class="body small">no apps</div>'}
${field("order (one per line)", `<textarea name="order" rows="9">${esc(order.join("\n"))}</textarea>`)}
<input type="submit" value="save">
</form>`;
      return c.send({ title: "apps", body, nav: NAV });
    },
  },
  {
    method: ["GET", "POST"],
    pattern: "/settings/ui",
    fn: async (c) => {
      if (c.method === "POST") {
        await saveFrom(c, "ui", {
          bg: "str", fg: "str", dim: "str", accent: "str", line: "str",
          font_size: "num", icon_size: "num", cell_height: "num",
        });
        settings.set("ui", {
          layout: (await c.f("grid")) === "1" ? "grid" : "list",
          show_icons: (await c.f("show_icons")) === "1",
        });
        return c.redirect("/settings/ui");
      }
      const ui = settings.get("ui");
      const chk = (name, on) =>
        `<input type="checkbox" name="${esc(name)}" value="1"${on ? " checked" : ""}>`;
      const body = `
<form method="post" action="/settings/ui">
${field("background", text("bg", ui.bg))}
${field("foreground", text("fg", ui.fg))}
${field("dim text", text("dim", ui.dim))}
${field("accent", text("accent", ui.accent))}
${field("lines", text("line", ui.line))}
${field("font size", text("font_size", ui.font_size, "number"))}
${field("grid home", chk("grid", ui.layout === "grid"))}
${field("grid icons", chk("show_icons", ui.show_icons !== false))}
${field("grid: icon size", text("icon_size", ui.icon_size, "number"))}
${field("grid: cell height", text("cell_height", ui.cell_height, "number"))}
<input type="submit" value="save">
</form>`;
      return c.send({ title: "ui", body, nav: NAV });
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
        nav: NAV,
      }),
  },
];
