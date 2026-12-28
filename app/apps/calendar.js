// calendar.js - Google Calendar events via the shared refresh
// token, with a memory cache. One site login covers this app (the old
// per-app password gate is gone by design).
import { esc } from "../lib/page.js";
import { settings } from "../lib/settings.js";
import { gcal, localMidnight } from "../lib/google.js";

export const path = "/calendar";
export const meta = { desc: "today's events" };

const cache = { ts: 0, ymd: "", tz: "", events: [], error: "" };

function localYmd(tz) {
  const parts = {};
  for (const p of new Intl.DateTimeFormat("en-CA", {
    timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(new Date())) parts[p.type] = p.value;
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function isYmd(s) {
  const m = String(s || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return false;
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

function addDays(ymd, n) {
  const [y, m, d] = ymd.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + n));
  return dt.toISOString().slice(0, 10);
}

function fmtDay(ymd, tz) {
  try {
    return new Intl.DateTimeFormat("de-DE", {
      timeZone: tz, weekday: "short", day: "2-digit", month: "2-digit", year: "numeric",
    }).format(localMidnight(ymd, tz));
  } catch {
    return ymd;
  }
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

async function fetchEvents(ymd, force) {
  const ttl = Number(settings.get("calendar").cache_ttl) || 600;
  const weather = settings.get("weather");
  const tz = weather.timezone || "Europe/Berlin";

  if (!force && cache.ymd === ymd && cache.tz === tz && cache.ts &&
      Date.now() - cache.ts < ttl) return cache;

  const data = { ts: Date.now(), ymd, tz, events: [], error: "" };
  try {
    const start = localMidnight(ymd, tz);
    const end = localMidnight(addDays(ymd, 1), tz);
    const result = await gcal("/events", {
      timeMin: start.toISOString(),
      timeMax: end.toISOString(),
      singleEvents: "true",
      orderBy: "startTime",
      maxResults: 50,
    });
    cache.ts = Date.now();
    cache.ymd = ymd;
    cache.tz = tz;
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
    return cache;
  } catch (e) {
    const error = String(e?.message || e);
    if (cache.ymd === ymd && cache.tz === tz) {
      cache.error = error;
      return cache;
    }
    data.error = error;
    return data;
  }
}

export const routes = [
  {
    method: "GET",
    pattern: "/calendar",
    fn: async (c) => {
      const force = c.q.get("refresh") === "1";
      const weather = settings.get("weather");
      const tz = weather.timezone || "Europe/Berlin";
      const today = localYmd(tz);
      const requested = c.q.get("date");
      const ymd = isYmd(requested) ? requested : today;
      const cal = await fetchEvents(ymd, force);

      const dayHref = (d) => (d === today ? "/calendar" : `/calendar?date=${d}`);
      const prevHref = dayHref(addDays(ymd, -1));
      const nextHref = dayHref(addDays(ymd, 1));
      const refreshHref = ymd === today ? "/calendar?refresh=1" : `/calendar?date=${ymd}&refresh=1`;

      let body = `<div class="daynav"><a class="btn" href="${esc(prevHref)}">&lt; prev</a> <a class="btn" href="${esc(nextHref)}">next &gt;</a></div>
<div class="body small">${esc(fmtDay(ymd, tz))}${ymd === today ? " (today)" : ""}</div>`;
      if (cal.error) body += `<div class="err">${esc(cal.error)}</div>`;
      if (!cal.events.length && !cal.error) body += `<div class="body small">no events</div>`;
      for (const e of cal.events) {
        const dateQs = ymd === today ? "" : `?date=${encodeURIComponent(ymd)}`;
        body += `<a class="row" href="/calendar/event/${encodeURIComponent(e.id)}${dateQs}">
<span><b>${esc(e.start)}</b> ${esc(e.title)}</span>
<span class="small">${esc(e.startRaw)}</span></a>`;
      }
      return c.send({
        title: "calendar",
        body,
        actions: [["refresh", refreshHref]],
        css: ".daynav{padding:6px 10px;}.daynav .btn{margin-right:6px;}",
      });
    },
  },
  {
    method: "GET",
    pattern: "/calendar/event/:id",
    fn: async (c) => {
      const id = c.params[0];
      const weather = settings.get("weather");
      const tz = weather.timezone || "Europe/Berlin";
      const today = localYmd(tz);
      const requested = c.q.get("date");
      const backDate = isYmd(requested) ? requested : today;
      const backHref = backDate === today ? "/calendar" : `/calendar?date=${backDate}`;

      let item;
      try {
        item = await gcal(`/events/${encodeURIComponent(id)}`, {});
      } catch (e) {
        return c.send({
          title: "calendar error",
          body: `<div class="err">${esc(String(e?.message || e))}</div>`,
          actions: [["calendar", backHref]],
        });
      }
      const body = `
<div class="body small">start ${esc(fmtEventTime(item, tz, "start"))} | end ${esc(fmtEventTime(item, tz, "end"))}</div>
<div class="body"><b>${esc(item.summary || "(no title)")}</b></div>
${item.location ? `<div class="panel">${esc(item.location)}</div>` : ""}
${item.description ? `<div class="panel"><pre>${esc(item.description)}</pre></div>` : ""}`;
      return c.send({ title: "calendar", body, actions: [["calendar", backHref]] });
    },
  },
];
