// calendar.js: a month view of your own events plus google and apple calendars.
// Own events are stored in dumb's database and can be added, edited and
// deleted here. Google and apple events are read only and cached in memory.
import { Database } from "bun:sqlite";
import { esc } from "../lib/page.js";
import { settings } from "../lib/settings.js";
import { gcal, calendarId, localMidnight } from "../lib/google.js";
import { icalEvents } from "../lib/ical.js";
import { later } from "../lib/later.js";

export const path = "/calendar";
export const meta = { desc: "month view and events" };

const db = new Database("/data/dumb.db", { create: true });
db.exec(`CREATE TABLE IF NOT EXISTS events(
  id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
  date TEXT NOT NULL, time TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL)`);
db.exec("CREATE INDEX IF NOT EXISTS events_date ON events(date)");

const useGoogle = !!process.env.GOOGLE_REFRESH_TOKEN;
// public calendar links, comma separated. they are secrets, never show them.
const feeds = (process.env.APPLE_CALENDAR_URLS || "").split(",")
  .map((u) => u.trim().replace(/^webcal:/i, "https:")).filter(Boolean);
const cache = new Map();
const CACHE_MAX = 12;

const zone = () => settings.get("weather").timezone || "Europe/Berlin";

function localYmd(date, tz) {
  const parts = {};
  for (const p of new Intl.DateTimeFormat("en-CA", {
    timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(date)) parts[p.type] = p.value;
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function isYmd(s) {
  const m = String(s || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return false;
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  if (y < 1970 || y > 2100) return false;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

function addDays(ymd, n) {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

// first day of the month n months away
function addMonths(ymd, n) {
  const [y, m] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 10);
}

const utcFormat = (ymd, opts) =>
  new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", ...opts }).format(new Date(`${ymd}T00:00:00Z`));
const fmtDay = (ymd) => utcFormat(ymd, { weekday: "short", day: "2-digit", month: "short", year: "numeric" });
const fmtMonth = (ymd) => utcFormat(ymd, { month: "long", year: "numeric" });

function fmtClock(value, tz) {
  return new Intl.DateTimeFormat("de-DE", { timeZone: tz, hour: "2-digit", minute: "2-digit" }).format(new Date(value));
}

// ---- google and apple ----
// one entry per day an event touches, limited to [from, to)
function toDays(item, source, calendar, tz, from, to) {
  const allDay = !item.start?.dateTime;
  let first, last, start = "all day", end = "all day";
  if (allDay) {
    if (!item.start?.date) return [];
    first = item.start.date;
    last = addDays(item.end?.date || addDays(first, 1), -1);
    if (last < first) last = first;
  } else {
    const a = new Date(item.start.dateTime);
    const b = new Date(item.end?.dateTime || item.start.dateTime);
    first = localYmd(a, tz);
    last = localYmd(new Date(Math.max(a.getTime(), b.getTime() - 1)), tz);
    start = fmtClock(a, tz);
    end = fmtClock(b, tz);
  }
  const key = Bun.hash(`${source} ${item.id} ${item.start.dateTime || item.start.date}`).toString(36);
  const out = [];
  for (let d = first < from ? from : first; d <= last && d < to; d = addDays(d, 1)) {
    out.push({
      key,
      calendar,
      date: d,
      time: !allDay && d === first ? start : "",
      start,
      end,
      title: item.summary || "(no title)",
      description: item.description || "",
      location: item.location || "",
      href: `/calendar/event/${key}?date=${d}`,
    });
  }
  return out;
}

// a cached request. a failed one keeps the last good copy and reports why.
async function cached(key, load) {
  const hit = cache.get(key);
  const ttl = (Number(settings.get("calendar").cache_ttl) || 600) * 1000;
  if (hit && Date.now() - hit.ts < ttl) return { value: hit.value, error: "" };
  try {
    const value = await load();
    cache.delete(key);
    cache.set(key, { ts: Date.now(), value });
    if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
    return { value, error: "" };
  } catch (e) {
    return { value: hit?.value, error: String(e?.message || e) };
  }
}

// the main google calendar is named after the mail address, the part before the @ is
// enough. a subscribed one without a name is called by its link, which can hold a
// secret, so only the host shows
const googleName = (x) => {
  const name = String(x.summaryOverride || x.summary || "");
  return /^(https?|webcal):/i.test(name) ? name.split("/")[2]?.split(":")[0] || "" : name.split("@")[0];
};
// apple feeds carry their name in a header line, long ones are folded
const feedName = (text) => (text.replace(/\r?\n[ \t]/g, "").match(/^X-WR-CALNAME:(.*)$/m)?.[1] || "")
  .replace(/\\([,;\\])/g, "$1").trim();

// every calendar ticked in google, including subscribed ones
async function googleEvents(from, to, tz) {
  const list = await cached("list", async () =>
    ((await gcal("/users/me/calendarList", {})).items || []).filter((x) => x.selected).map((x) => ({ id: x.id, name: googleName(x) })));
  const calendars = list.value?.length ? list.value : [{ id: calendarId(), name: "" }];
  const results = await Promise.all(calendars.map(async ({ id, name }) => {
    const r = await cached(`${id} ${from} ${to} ${tz}`, async () => (await gcal(`/calendars/${encodeURIComponent(id)}/events`, {
      timeMin: localMidnight(from, tz).toISOString(),
      timeMax: localMidnight(to, tz).toISOString(),
      singleEvents: "true",
      orderBy: "startTime",
      maxResults: 250,
    })).items || []);
    return { events: (r.value || []).flatMap((item) => toDays(item, id, name, tz, from, to)), error: r.error };
  }));
  return { events: results.flatMap((r) => r.events), error: list.error || results.find((r) => r.error)?.error || "" };
}

async function appleEvents(url, n, from, to, tz) {
  const r = await cached(`apple ${n}`, async () => {
    let res;
    try { res = await fetch(url, { signal: AbortSignal.timeout(10000) }); }
    catch { throw new Error("apple calendar: not reachable"); }
    if (!res.ok) throw new Error(`apple calendar: HTTP ${res.status}`);
    const text = await res.text();
    if (text.length > 2_000_000 || !text.includes("BEGIN:VCALENDAR")) throw new Error("apple calendar: unusable feed");
    return text;
  });
  const items = r.value ? icalEvents(r.value, tz, from, to) : [];
  const name = feedName(r.value || "");
  return { events: items.flatMap((item) => toDays(item, `apple ${n}`, name, tz, from, to)), error: r.error };
}

// events from other calendars between two local days
async function external(from, to) {
  const tz = zone();
  const results = await Promise.all([
    ...(useGoogle ? [googleEvents(from, to, tz)] : []),
    ...feeds.map((url, n) => appleEvents(url, n, from, to, tz)),
  ]);
  // the same event can arrive through two calendars, it shows once with both names
  const unique = new Map();
  for (const e of results.flatMap((r) => r.events)) {
    const id = `${e.date} ${e.time} ${e.title}`;
    const names = [unique.get(id)?.calendar, e.calendar].filter(Boolean);
    unique.set(id, { ...e, calendar: [...new Set(names.join(", ").split(", "))].join(", ") });
  }
  return { events: [...unique.values()], error: results.map((r) => r.error).filter(Boolean).join(", ") };
}

// today's events for the home screen
const todayYmd = () => localYmd(new Date(), zone());
const outsideToday = later(async () => {
  const today = todayYmd();
  const { events, error } = await external(today, addDays(today, 1));
  if (error && !events.length) throw new Error(error);
  return events.length;
}, { key: todayYmd });
export const count = () => {
  const today = todayYmd();
  return localEvents(today, addDays(today, 1)).length + (outsideToday() || 0);
};

// ---- own events ----
const localEvents = (from, to) =>
  db.query("SELECT * FROM events WHERE date>=? AND date<? ORDER BY date, time, id LIMIT 500")
    .all(from, to)
    .map((e) => ({ ...e, href: `/calendar/local/${e.id}` }));

const getLocal = (id) => db.query("SELECT * FROM events WHERE id=?").get(id);

// all day events first, then by time
const byTime = (a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time);

const dayHref = (d) => `/calendar?date=${d}`;

const eventRow = (e) => `<a class="row" href="${esc(e.href)}">
<span><b>${esc(e.time || "all day")}</b> ${esc(e.title)}</span>
${e.calendar ? `<span class="small">${esc(e.calendar)}</span>` : ""}
${e.description ? `<span class="small">${esc(e.description.slice(0, 80))}</span>` : ""}</a>`;

function gridCss() {
  const ui = settings.get("ui");
  return `.month{display:flex;justify-content:space-between;padding:4px 10px;}
.month a{color:${ui.dim};}
table.cal{width:100%;table-layout:fixed;border-collapse:collapse;text-align:center;border-bottom:1px solid ${ui.line};}
.cal th{color:${ui.dim};font-size:0.79em;font-weight:normal;padding:2px 0;}
.cal td{padding:0;border-top:1px solid ${ui.line};}
.cal td a,.cal td span{display:block;padding:2px 0;line-height:1.2;}
.cal td i{font-style:normal;font-size:0.79em;color:${ui.accent};}
.cal td.today a,.cal td.today span{color:${ui.accent};font-weight:bold;}
.cal td.sel{background:${ui.fg};}
.cal td.sel a,.cal td.sel span,.cal td.sel i{color:${ui.bg};}
.gridlink{display:block;}
.stretch{width:110%;height:1px;overflow:hidden;font-size:1px;line-height:1px;}`;
}

// as one link the month is a single step to move past. opening it shows the days as
// links, with an unseen strip a bit wider than the screen, which makes opera mini give a cursor
function grid(selected, today, marked, picking) {
  const first = addMonths(selected, 0);
  const next = addMonths(selected, 1);
  const lead = (new Date(`${first}T00:00:00Z`).getUTCDay() + 6) % 7; // monday first
  const cells = Array(lead).fill("<td></td>");
  for (let d = first; d < next; d = addDays(d, 1)) {
    const cls = [d === today ? "today" : "", d === selected ? "sel" : ""].filter(Boolean).join(" ");
    const label = `${Number(d.slice(8))}${marked.has(d) ? "<i>•</i>" : ""}`;
    cells.push(`<td${cls ? ` class="${cls}"` : ""}>${picking ? `<a href="${dayHref(d)}">${label}</a>` : `<span>${label}</span>`}</td>`);
  }
  while (cells.length % 7) cells.push("<td></td>");
  let rows = "";
  for (let i = 0; i < cells.length; i += 7) rows += `<tr>${cells.slice(i, i + 7).join("")}</tr>`;
  const head = ["mo", "tu", "we", "th", "fr", "sa", "su"].map((n) => `<th>${n}</th>`).join("");
  const table = `<table class="cal"><tr>${head}</tr>${rows}</table>`;
  return picking ? `${table}<div class="stretch">&nbsp;</div>` : `<a class="gridlink" href="${dayHref(selected)}&amp;pick=1">${table}</a>`;
}

// ---- forms ----
function eventForm(action, values, error) {
  return `${error ? `<div class="err">${esc(error)}</div>` : ""}
<form method="post" action="${esc(action)}">
<label>title</label><input type="text" name="title" value="${esc(values.title)}">
<label>date (yyyy-mm-dd)</label><input type="text" name="date" value="${esc(values.date)}">
<label>time (hh:mm, empty for all day)</label><input type="text" name="time" value="${esc(values.time)}">
<label>description</label><textarea name="description" rows="3">${esc(values.description)}</textarea>
<input type="submit" value="save">
</form>`;
}

async function readForm(c) {
  const values = {
    title: (await c.f("title")).trim().slice(0, 200),
    date: (await c.f("date")).trim(),
    time: (await c.f("time")).trim(),
    description: (await c.f("description")).trim().slice(0, 2000),
  };
  // t9 friendly: 930 and 9.30 both mean 09:30
  const t = values.time.match(/^(\d{1,2})[:.]?(\d{2})$/);
  const clock = t && Number(t[1]) < 24 && Number(t[2]) < 60;
  if (clock) values.time = `${t[1].padStart(2, "0")}:${t[2]}`;
  let error = "";
  if (!values.title) error = "title is required";
  else if (!isYmd(values.date)) error = "date must be yyyy-mm-dd";
  else if (values.time && !clock) error = "time must be hh:mm";
  return { values, error };
}

const gone = (c) => c.redirect("/calendar");

export const routes = [
  {
    method: "GET",
    pattern: "/calendar",
    fn: async (c) => {
      const today = localYmd(new Date(), zone());
      const requested = c.q.get("date");
      const selected = isYmd(requested) ? requested : today;
      const from = addMonths(selected, 0);
      const to = addMonths(selected, 1);
      const remote = await external(from, to);
      const events = [...localEvents(from, to), ...remote.events].sort(byTime);
      const marked = new Set(events.map((e) => e.date));
      // moving to the current month lands on today, any other on its first day
      const monthHref = (d) => (d.slice(0, 7) === today.slice(0, 7) ? "/calendar" : dayHref(d));
      const day = events.filter((e) => e.date === selected);

      const body = `<div class="month"><a href="${monthHref(addMonths(selected, -1))}">&lt; prev</a><b>${esc(fmtMonth(selected))}</b><a href="${monthHref(addMonths(selected, 1))}">next &gt;</a></div>
${grid(selected, today, marked, c.q.has("pick"))}
<div class="body small">${esc(fmtDay(selected))}${selected === today ? " (today)" : ""}</div>
${remote.error ? `<div class="err">${esc(remote.error)}</div>` : ""}
${day.map(eventRow).join("") || `<div class="body small">no events</div>`}
<div class="body"><a class="btn" href="/calendar/new?date=${selected}">+ new event</a></div>`;

      return c.send({
        title: "calendar",
        body,
        actions: [
          ["agenda", "/calendar/agenda"],
          ["today", "/calendar"],
        ],
        css: gridCss(),
      });
    },
  },
  {
    method: "GET",
    pattern: "/calendar/agenda",
    fn: async (c) => {
      const today = localYmd(new Date(), zone());
      const until = addDays(today, 90);
      const remote = await external(today, until);
      const events = [...localEvents(today, until), ...remote.events].sort(byTime).slice(0, 40);
      let body = remote.error ? `<div class="err">${esc(remote.error)}</div>` : "";
      let date = "";
      for (const e of events) {
        if (e.date !== date) {
          date = e.date;
          body += `<div class="body small">${esc(fmtDay(date))}</div>`;
        }
        body += eventRow(e);
      }
      if (!events.length) body += `<div class="body small">nothing in the next 90 days</div>`;
      return c.send({ title: "agenda", body, actions: [["calendar", "/calendar"]] });
    },
  },
  {
    method: ["GET", "POST"],
    pattern: "/calendar/new",
    fn: async (c) => {
      const requested = c.q.get("date");
      const date = isYmd(requested) ? requested : localYmd(new Date(), zone());
      let values = { title: "", date, time: "", description: "" };
      let error = "";
      if (c.method === "POST") {
        ({ values, error } = await readForm(c));
        if (!error) {
          db.query("INSERT INTO events(title,description,date,time,created_at) VALUES(?,?,?,?,?)")
            .run(values.title, values.description, values.date, values.time, Date.now());
          return c.redirect(dayHref(values.date));
        }
      }
      return c.send({
        title: "new event",
        body: eventForm(`/calendar/new?date=${date}`, values, error),
        actions: [["calendar", dayHref(date)]],
      });
    },
  },
  {
    method: ["GET", "POST"],
    pattern: "/calendar/local/:id",
    fn: async (c) => {
      const event = getLocal(c.params[0]);
      if (!event) return gone(c);
      let values = event;
      let error = "";
      if (c.method === "POST") {
        ({ values, error } = await readForm(c));
        if (!error) {
          db.query("UPDATE events SET title=?, description=?, date=?, time=? WHERE id=?")
            .run(values.title, values.description, values.date, values.time, event.id);
          return c.redirect(dayHref(values.date));
        }
      }
      return c.send({
        title: "edit event",
        body: eventForm(`/calendar/local/${event.id}`, values, error),
        actions: [["calendar", dayHref(event.date)], ["delete", `/calendar/local/${event.id}/delete`]],
      });
    },
  },
  {
    method: ["GET", "POST"],
    pattern: "/calendar/local/:id/delete",
    fn: (c) => {
      const event = getLocal(c.params[0]);
      if (!event) return gone(c);
      if (c.method === "POST") {
        db.query("DELETE FROM events WHERE id=?").run(event.id);
        return c.redirect(dayHref(event.date));
      }
      return c.send({
        title: "delete event",
        body: `<div class="body"><b>${esc(event.title)}</b></div>
<div class="body small">${esc(fmtDay(event.date))} ${esc(event.time || "all day")}</div>
<form method="post" action="/calendar/local/${event.id}/delete"><input type="submit" value="delete"></form>`,
        actions: [["keep", `/calendar/local/${event.id}`]],
      });
    },
  },
  {
    method: "GET",
    pattern: "/calendar/event/:id",
    fn: async (c) => {
      const requested = c.q.get("date");
      const date = isYmd(requested) ? requested : localYmd(new Date(), zone());
      const { events } = await external(addMonths(date, 0), addMonths(date, 1));
      const item = events.find((e) => e.key === c.params[0] && e.date === date);
      if (!item) return c.redirect(dayHref(date));
      const body = `
<div class="body small">${esc(fmtDay(date))} | start ${esc(item.start)} | end ${esc(item.end)}${item.calendar ? ` | ${esc(item.calendar)}` : ""}</div>
<div class="body"><b>${esc(item.title)}</b></div>
${item.location ? `<div class="panel">${esc(item.location)}</div>` : ""}
${item.description ? `<div class="panel"><pre>${esc(item.description)}</pre></div>` : ""}`;
      return c.send({ title: "calendar", body, actions: [["calendar", dayHref(date)]] });
    },
  },
];
