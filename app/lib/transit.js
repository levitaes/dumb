// transit.js: turns gdir's transit sentences into times, lines and stops.
// Anything it does not recognise gives null, so the page can show the
// original text in its place.

// minutes since midnight from "3:07 PM" or "15:07"
function minutes(s) {
  const m = String(s).trim().match(/^(\d{1,2}):(\d{2})(?::\d{2})?\s*([ap]\.?m\.?)?$/i);
  if (!m) return null;
  let h = Number(m[1]);
  if (m[3]) h = (h % 12) + (m[3][0].toLowerCase() === "p" ? 12 : 0);
  return h < 24 ? h * 60 + Number(m[2]) : null;
}

export const clock = (min) => {
  const t = ((min % 1440) + 1440) % 1440;
  return `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`;
};

// signed difference b - a, safe across midnight
export const gap = (a, b) => ((((b - a) % 1440) + 2160) % 1440) - 720;

const titleCase = (s) =>
  s === s.toUpperCase() ? s.toLowerCase().replace(/(^|[\s(\/.-])(\p{L})/gu, (_, a, b) => a + b.toUpperCase()) : s;

// a station or address without postcode and country
export const place = (s) =>
  titleCase(String(s).split(",")[0].trim()).replace(/Hauptbahnhof|Central Station/g, "Hbf");

function line(raw) {
  const m = raw.match(/^(.+?)\s+(high speed train|long distance train|commuter train|train|subway|light rail|tram|bus|ferry)$/i);
  if (!m) return { name: raw, train: false };
  const type = m[2].toLowerCase();
  const train = !["tram", "bus", "ferry"].includes(type);
  if (train) return { name: m[1].replace(/^(ice|ic|ec|re|rb|s|u)(?=[\s\d]|$)/i, (p) => p.toUpperCase()), train };
  return { name: `${type} ${m[1]}`, train };
}

function duration(s) {
  const m = String(s).match(/^(?:(\d+)\s*(?:hours?|hrs?|h)\s*)?(?:(\d+)\s*(?:mins?|minutes?))?$/i);
  return m && (m[1] || m[2]) ? (Number(m[1]) || 0) * 60 + (Number(m[2]) || 0) : null;
}

// one connection: walks and rides in order, or null
export function connection(steps) {
  const parts = [];
  for (const s of steps) {
    const walk = duration(s.head);
    if (walk !== null && /^walk to /i.test(s.text)) {
      parts.push({ walk });
      continue;
    }
    const times = s.head.split("-").map(minutes);
    const ride = s.text.match(/^(.+?) board (.+?) towards .+? alight at (.+)$/);
    if (times.length !== 2 || times.includes(null) || !ride) return null;
    parts.push({ dep: times[0], arr: times[1], from: place(ride[1]), to: place(ride[3]), ...line(ride[2]) });
  }
  const rides = parts.filter((p) => p.line !== null && p.dep !== undefined);
  if (!rides.length) return null;
  const first = parts.indexOf(rides[0]);
  const dep = rides[0].dep;
  const arr = rides[rides.length - 1].arr;
  return {
    parts,
    rides,
    dep,
    arr,
    // when to set off: the first departure less the walk before it
    leave: dep - parts.slice(0, first).reduce((sum, p) => sum + (p.walk || 0), 0),
    key: `${clock(dep)}-${clock(arr)}-${rides.map((r) => r.name).join("+")}`,
  };
}
