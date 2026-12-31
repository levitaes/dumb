// ical.js: reads an icalendar feed and returns the events inside a date range
// in the same shape google calendar uses. Handles all day events, time zones,
// daily to yearly repeats, skipped dates and moved single occurrences.
const DAY = 86400000;
const WEEKDAYS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];

const dayNumber = (ymd) => Date.UTC(+ymd.slice(0, 4), +ymd.slice(4, 6) - 1, +ymd.slice(6, 8)) / DAY;
const isoDay = (n) => new Date(n * DAY).toISOString().slice(0, 10);
const unescapeText = (s) => s.replace(/\\([\\;,nN])/g, (_, c) => (c === "n" || c === "N" ? "\n" : c));

// the instant at which clocks in a zone show the given wall time
function instant(wall, tz) {
  let offset;
  try {
    const fmt = new Intl.DateTimeFormat("en-US", {
      timeZone: tz, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric",
      hour: "numeric", minute: "numeric", second: "numeric",
    });
    offset = (at) => {
      const p = {};
      for (const x of fmt.formatToParts(at)) p[x.type] = Number(x.value);
      return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - at;
    };
  } catch {
    return null;
  }
  return wall - offset(wall - offset(wall));
}

// a DATE or DATE-TIME property
function time(prop, zone) {
  const m = prop?.value.match(/^(\d{8})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?/);
  if (!m) return null;
  const day = dayNumber(m[1]);
  if (m[2] === undefined) return { allDay: true, day, at: day * DAY };
  const clock = (+m[2] * 3600 + +m[3] * 60 + +m[4]) * 1000;
  const tz = m[5] ? "UTC" : prop.params.TZID || zone;
  const at = instant(day * DAY + clock, tz) ?? instant(day * DAY + clock, zone);
  return { allDay: false, day, clock, tz, at };
}

function duration(value) {
  const m = String(value || "").match(/^P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/);
  if (!m) return 0;
  const [w, d, h, min, s] = m.slice(1).map((v) => Number(v) || 0);
  return ((w * 7 + d) * 86400 + h * 3600 + min * 60 + s) * 1000;
}

function parse(text) {
  const events = [];
  let event = null, inner = 0;
  for (const line of text.replace(/\r?\n[ \t]/g, "").split(/\r?\n/)) {
    if (line === "BEGIN:VEVENT") { event = { exdates: [] }; inner = 0; continue; }
    if (!event) continue;
    if (line === "END:VEVENT") { events.push(event); event = null; continue; }
    // alarms have their own description, which must not replace the event's
    if (line.startsWith("BEGIN:")) { inner++; continue; }
    if (line.startsWith("END:")) { inner--; continue; }
    if (inner) continue;
    const m = line.match(/^([A-Z0-9-]+)((?:;[^=;:]+=(?:"[^"]*"|[^;:]*))*):(.*)$/);
    if (!m) continue;
    const params = {};
    for (const p of m[2].matchAll(/;([^=;:]+)=("[^"]*"|[^;:]*)/g)) params[p[1]] = p[2].replace(/"/g, "");
    const prop = { value: m[3], params };
    if (m[1] === "EXDATE") event.exdates.push(...m[3].split(",").map((value) => ({ value, params })));
    else event[m[1]] = prop;
  }
  return events;
}

// does the rule fall on this day. the start day sets whatever the rule leaves open.
function matcher(rule, start) {
  const first = new Date(start * DAY);
  const interval = Number(rule.INTERVAL) || 1;
  const list = (v) => (v ? v.split(",") : []);
  const months = list(rule.BYMONTH).map(Number);
  const monthDays = list(rule.BYMONTHDAY).map(Number);
  const weekdays = list(rule.BYDAY).map((v) => ({ nth: parseInt(v, 10) || 0, day: WEEKDAYS.indexOf(v.slice(-2)) }));
  const positions = list(rule.BYSETPOS).map(Number);
  const weekStart = Math.max(0, WEEKDAYS.indexOf(rule.WKST || "MO"));
  const weekOf = (n) => Math.floor((n + 4 - weekStart) / 7);
  const freq = rule.FREQ;

  const byFields = (n) => {
    const d = new Date(n * DAY);
    const month = d.getUTCMonth(), date = d.getUTCDate();
    const length = new Date(Date.UTC(d.getUTCFullYear(), month + 1, 0)).getUTCDate();
    if (months.length && !months.includes(month + 1)) return false;
    if (!months.length && freq === "YEARLY" && !weekdays.length && month !== first.getUTCMonth()) return false;
    if (monthDays.length && !monthDays.some((x) => (x > 0 ? x : length + x + 1) === date)) return false;
    if (weekdays.length) {
      return weekdays.some((w) => w.day === d.getUTCDay() &&
        (!w.nth || (w.nth > 0 ? Math.ceil(date / 7) === w.nth : Math.ceil((length - date + 1) / 7) === -w.nth)));
    }
    if (freq === "WEEKLY") return d.getUTCDay() === first.getUTCDay();
    if (freq === "MONTHLY" || freq === "YEARLY") return monthDays.length > 0 || date === first.getUTCDate();
    return true;
  };

  return (n) => {
    const d = new Date(n * DAY);
    const years = d.getUTCFullYear() - first.getUTCFullYear();
    const step = freq === "DAILY" ? n - start
      : freq === "WEEKLY" ? weekOf(n) - weekOf(start)
      : freq === "MONTHLY" ? years * 12 + d.getUTCMonth() - first.getUTCMonth()
      : years;
    if (step % interval || !byFields(n)) return false;
    if (!positions.length || freq !== "MONTHLY") return true;
    const set = [];
    for (let x = n - d.getUTCDate() + 1; new Date(x * DAY).getUTCMonth() === d.getUTCMonth(); x++) {
      if (byFields(x)) set.push(x);
    }
    return positions.some((p) => set.at(p > 0 ? p - 1 : p) === n);
  };
}

// every start of an event before the end of the range
function starts(event, start, to, zone) {
  if (!event.RRULE) return [start];
  const rule = Object.fromEntries(event.RRULE.value.split(";").map((p) => p.split("=")));
  // rarer rule kinds show their first date only
  if (!["DAILY", "WEEKLY", "MONTHLY", "YEARLY"].includes(rule.FREQ) || rule.BYWEEKNO || rule.BYYEARDAY) return [start];
  const until = rule.UNTIL ? time({ value: rule.UNTIL, params: {} }, start.tz || zone) : null;
  const matches = matcher(rule, start.day);
  const count = Number(rule.COUNT) || Infinity;
  const out = [];
  let seen = 0;
  for (let n = start.day; n <= to + 1 && seen < count && n - start.day < 40000; n++) {
    if (n !== start.day && !matches(n)) continue;
    const at = start.allDay ? n * DAY : instant(n * DAY + start.clock, start.tz) ?? instant(n * DAY + start.clock, zone);
    if (until && (until.allDay ? n > until.day : at > until.at)) break;
    seen++;
    out.push({ ...start, day: n, at });
  }
  return out;
}

// events touching [from, to), both as yyyy-mm-dd
export function icalEvents(text, zone, from, to) {
  const lo = dayNumber(from.replaceAll("-", "")), hi = dayNumber(to.replaceAll("-", ""));
  const events = parse(text);
  const moved = new Set(events.filter((e) => e["RECURRENCE-ID"])
    .map((e) => `${e.UID?.value} ${time(e["RECURRENCE-ID"], zone)?.at}`));
  const out = [];
  for (const e of events) {
    const start = time(e.DTSTART, zone);
    if (!start || e.STATUS?.value === "CANCELLED") continue;
    const end = time(e.DTEND, zone);
    const length = end ? end.at - start.at : e.DURATION ? duration(e.DURATION.value) : start.allDay ? DAY : 0;
    const skipped = new Set(e.exdates.map((x) => time(x, zone)?.at));
    const repeating = !e["RECURRENCE-ID"] && e.RRULE;
    for (const s of repeating ? starts(e, start, hi, zone) : [start]) {
      if (repeating && (skipped.has(s.at) || moved.has(`${e.UID?.value} ${s.at}`))) continue;
      // a day of slack on each side, the caller trims to exact local days
      if (s.at >= (hi + 1) * DAY || s.at + length < (lo - 1) * DAY) continue;
      const point = (at) => (s.allDay ? { date: isoDay(Math.floor(at / DAY)) } : { dateTime: new Date(at).toISOString() });
      out.push({
        id: e.UID?.value || "",
        summary: unescapeText(e.SUMMARY?.value || ""),
        description: unescapeText(e.DESCRIPTION?.value || ""),
        location: unescapeText(e.LOCATION?.value || ""),
        start: point(s.at),
        end: point(s.at + length),
      });
    }
  }
  return out;
}
