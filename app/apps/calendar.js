// calendar.js - today's Google Calendar events via the shared refresh
// token, with a memory cache. One site login covers this app (the old
// per-app password gate is gone by design).
import { esc } from "../lib/page.js";
import { settings } from "../lib/settings.js";
import { gcal, localMidnight } from "../lib/google.js";
import { cacheAge } from "../lib/web.js";

export const path = "/calendar";
export const meta = { desc: "today's events" };

const cache = { ts: 0, events: [], error: "" };

function localYmd(tz) {
  const parts = {};
  for (const p of new Intl.DateTimeFormat("en-CA", {
    timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(new Date())) parts[p.type] = p.value;
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function fmtEventTime(item, tz, which) {
  const v = item[which]?.dateTime || item[which]?.date || "";
  if (!v) return "";
  if (item[which].date && !item[which].dateTime) return "all day";
  try {
    return new Intl.DateTimeFormat("de-DE", {
      timeZone: tz, hour: "2-digit", minute: "2-digit",
    }).format(new Date(v));
  } catch {
    return v;
  }
}

async function fetchEvents(force) {
  const ttl = Number(settings.get("calendar").cache_ttl) || 600;
  const weather = settings.get("weather");
  const tz = weather.timezone || "Europe/Berlin";

  if (!force && cache.events.length && Date.now() - cache.ts < ttl) return cache;

  try {
    const ymd = localYmd(tz);
    const start = localMidnight(ymd, tz);
    const end = new Date(start.getTime() + 86400000);
    const result = await gcal("/events", {
      timeMin: start.toISOString(),
      timeMax: end.toISOString(),
      singleEvents: "true",
      orderBy: "startTime",
      maxResults: 50,
    });
    cache.ts = Date.now();
    cache.events = (result.items || []).map((item) => ({
      id: item.id,
      title: item.summary || "(no title)",
      startRaw: item.start?.dateTime || item.start?.date || "",
      start: fmtEventTime(item, tz, "start"),
      end: fmtEventTime(item, tz, "end"),
      location: item.location || "",
      description: item.description || "",
    }));
    cache.error = "";
  } catch (e) {
    cache.error = String(e?.message || e);
  }
  return cache;
}

export const routes = [
  {
    method: "GET",
    pattern: "/calendar",
    fn: async (c) => {
      const force = c.q.get("refresh") === "1";
      const cal = await fetchEvents(force);
      let body = ``;
      if (cal.error) body += `<div class="err">${esc(cal.error)}</div>`;
      if (!cal.events.length && !cal.error) body += `<div class="body small">no events today</div>`;
      for (const e of cal.events) {
        body += `<a class="row" href="/calendar/event/${encodeURIComponent(e.id)}">
<b>${esc(e.start)}</b> ${esc(e.title)}
<span class="small">${esc(e.startRaw)}</span></a>`;
      }
      return c.send({
        title: "calendar",
        body,
        actions: [["refresh", "/calendar?refresh=1"]],
      });
    },
  },
  {
    method: "GET",
    pattern: "/calendar/event/:id",
    fn: async (c) => {
      const id = c.params[0];
      let item;
      try {
        item = await gcal(`/events/${encodeURIComponent(id)}`, {});
      } catch (e) {
        return c.send({
          title: "calendar error",
          body: `<div class="err">${esc(String(e?.message || e))}</div>`,
          actions: [["calendar", "/calendar"]],
        });
      }
      const weather = settings.get("weather");
      const tz = weather.timezone || "Europe/Berlin";
      const body = `
<div class="body small">start ${esc(fmtEventTime(item, tz, "start"))} | end ${esc(fmtEventTime(item, tz, "end"))}</div>
<div class="body"><b>${esc(item.summary || "(no title)")}</b></div>
${item.location ? `<div class="panel">${esc(item.location)}</div>` : ""}
${item.description ? `<div class="panel"><pre>${esc(item.description)}</pre></div>` : ""}`;
      return c.send({ title: "calendar", body, actions: [["calendar", "/calendar"]] });
    },
  },
];
