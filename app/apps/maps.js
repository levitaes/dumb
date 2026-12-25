// maps.js — directions for two places, tuned for a keypad.
// every place is either picked from the saved list or typed once — and
// once typed, it is saved and never typed again.
//   /maps          home: named train routes + new trip + places
//   /maps/new      pick two places: type a new one on top, list below
//   /maps/summary  from -> to, mode dropdown, go, swap/change,
//                  expandable to the full gdir flag surface
//   /maps/go       saves places and renders the directions
//   /maps/places   the saved-place list (add/remove)
// gdir (gdir.telae.net) does the routing and geocoding itself.
import { esc } from "../lib/page.js";
import { settings } from "../lib/settings.js";
import { qs, fetchBuf, fetchText } from "../lib/web.js";

export const path = "/maps";
export const meta = { desc: "directions" };

const MODES = ["transit", "driving", "bicycling", "walking"];
const FLAGS = ["rail", "train", "tram", "subway", "bus", "walking_substeps", "multiple_routes"];
const TRAIN_FLAGS = ["train", "bus", "tram", "rail", "subway", "multiple_routes"];
const MAP_CACHE = new Map();
const MAP_TTL = 10 * 60 * 1000;

// ---- state (lives in the "maps" settings section) ----
const state = () => settings.get("maps");
const saveState = (patch) => settings.set("maps", patch);

// seed + migrate: place names from the named train routes seed the
// saved-place list
(function ensureSeeds() {
  const m = state();
  if ((m.places || []).length) return;
  const places = [];
  for (const r of m.routes || []) {
    for (const p of [r.from, r.to]) {
      if (p && !places.some((x) => x.name.toLowerCase() === String(p).toLowerCase())) {
        places.push({ name: String(p) });
      }
    }
  }
  if (places.length) saveState({ places });
})();

function ensurePlace(name) {
  const clean = String(name || "").trim();
  if (!clean) return;
  const places = state().places || [];
  if (!places.some((p) => p.name.toLowerCase() === clean.toLowerCase())) {
    places.push({ name: clean });
    saveState({ places });
  }
}

// ---- gdir ----
function gdirUrl(origin, destination, mode, country, flags = {}) {
  const params = qs({
    country: country || state().country || "de",
    origin,
    destination,
    mode_of_travel: mode,
  });
  for (const f of FLAGS) if (flags[f] === "on") params.set(f, "on");
  return "https://gdir.telae.net/gdir/?" + params.toString();
}

// ---- gdir parsing ----
const NAMED_ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0" };
const decodeEnt = (s) =>
  String(s || "").replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === "#") {
      const code = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      try { return Number.isFinite(code) ? String.fromCodePoint(code) : m; } catch { return m; }
    }
    return NAMED_ENT[e.toLowerCase()] ?? m;
  });

const gdirText = (s) =>
  decodeEnt(String(s || "").replace(/<br\s*\/?>/gi, " ").replace(/<[^>]*>/g, ""))
    .replace(/\s+/g, " ").trim();

// pull the resolved origin/destination out of a gdir result heading
function parseEndpoints(title) {
  const s = String(title || "").trim();
  const i = s.indexOf(" -> ");
  if (i < 0) return null;
  const left = s.slice(0, i).trim();
  let to = s.slice(i + 4).trim().replace(/\s+[\d.,]+\s*(?:km|m)\s*$/i, "").trim();
  let from = left
    .replace(/^\d{1,2}:\d{2}(?::\d{2})?\s*(?:[ap]m)?\s*-\s*\d{1,2}:\d{2}(?::\d{2})?\s*(?:[ap]m)?\s*/i, "")
    .replace(/^(?:\d+\s*(?:days?|d|hours?|hrs?|h|minutes?|mins?|m)\s*)+/i, "")
    .replace(/^\([a-z]+\)\s*/i, "")
    .trim();
  if (!from || !to || from.length > 200 || to.length > 200) return null;
  return { from, to };
}

function parseGdir(html) {
  const routes = [];
  const re = /<h2[^>]*>([\s\S]*?)<\/h2>\s*<ul[^>]*>([\s\S]*?)<\/ul>/gi;
  let m;
  while ((m = re.exec(html))) {
    const steps = [];
    const liRe = /<li[^>]*>([\s\S]*?)<\/li>/gi;
    let li;
    while ((li = liRe.exec(m[2]))) {
      const raw = li[1].trim();
      const sm = raw.match(/^<strong[^>]*>([\s\S]*?)<\/strong>\s*([\s\S]*)$/i);
      steps.push(sm
        ? { head: gdirText(sm[1]), text: gdirText(sm[2]) }
        : { head: "", text: gdirText(raw) });
    }
    const title = gdirText(m[1]);
    routes.push({ title, steps, ends: parseEndpoints(title) });
  }
  let notices = "";
  const nm = html.match(/<h1[^>]*>\s*Transport and Copyright Notices\s*<\/h1>\s*<p[^>]*>([\s\S]*?)<\/p>/i);
  if (nm) {
    notices = decodeEnt(nm[1].replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]*>/g, ""))
      .split("\n").map((s) => s.trim()).filter(Boolean).join("\n");
  }
  let message = "";
  if (!routes.length) {
    const bm = html.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
    message = gdirText(bm ? bm[1] : html) || "no directions found";
  }
  return { routes, notices, message };
}

function renderGdir(html, country, map = null) {
  const { routes, notices, message } = parseGdir(html);
  if (!routes.length) return `<div class="body">${esc(message)}</div>`;
  let body = "";
  for (const r of routes) {
    body += `<div class="body"><b>${esc(r.title)}</b></div>`;
    for (const s of r.steps) {
      body += `<div class="row">${s.head ? `<b>${esc(s.head)}</b> ` : ""}${esc(s.text)}</div>`;
    }
  }
  if (notices) body += `<div class="body small">${esc(notices).replace(/\n/g, "<br>")}</div>`;
  const ends = routes.map((r) => r.ends).find(Boolean);
  if (ends) {
    if (map?.data) {
      body += `<img class="photo" src="data:image/jpeg;base64,${map.data}" alt="map">`;
    } else if (map?.href) {
      body += `<div class="body"><a class="btn" href="${esc(map.href)}">map</a></div>`;
    }
    if (map?.error) body += `<div class="err">${esc(map.error)}</div>`;
  }
  return body;
}

async function directionsPage(c, from, to, mode, flags) {
  const country = state().country;
  const url = gdirUrl(from, to, mode, country, flags);
  let body;
  try {
    const html = await fetchText(url, { timeout: 15000 });
    let map = null;
    if (c.q.get("map") === "1") {
      const ends = parseGdir(html).routes.map((r) => r.ends).find(Boolean);
      if (ends) {
        try {
          const buf = await getStaticMap(ends.from, ends.to, country);
          map = { data: buf.toString("base64") };
        } catch (e) {
          map = { error: `map unavailable: ${String(e?.message || e)}` };
        }
      }
    } else {
      const params = new URLSearchParams(c.q);
      params.set("map", "1");
      map = { href: `/maps/go?${params.toString()}` };
    }
    body = renderGdir(html, country, map);
  } catch (e) {
    body = `<div class="err">${esc(String(e?.message || e))}</div>`;
  }
  return c.send({
    title: "directions",
    body,
    actions: [["maps", "/maps"], ["gdir", url]],
  });
}

// ---- pages ----
const modeSelect = (name, current) =>
  `<select name="${esc(name)}">${MODES.map((m) => `<option value="${m}"${m === current ? " selected" : ""}>${m}</option>`).join("")}</select>`;

function homePage(c) {
  const routes = state().routes || [];
  let body = `<div class="body small">saved train connections - use new trip for normal trips</div>`;
  if (!routes.length) {
    body += `<div class="body small">no trains - add some under settings > maps</div>`;
  }
  // the named train routes, one tap opens its directions with the
  // exact parameter set transit always used
  for (const r of routes) {
    if (!r.name || !r.from || !r.to) continue;
    const link = `/maps/go?${new URLSearchParams({
      from: r.from, to: r.to, mode: "transit", trains: "1",
    })}`;
    body += `<a class="row" href="${esc(link)}">
<b>${esc(r.name)}</b>
<span class="small">${esc(r.from)} -> ${esc(r.to)}</span></a>`;
  }
  return c.send({
    title: "maps",
    body,
    actions: [
      ["new trip", "/maps/new"],
      ["places", "/maps/places"],
    ],
  });
}

// one step of the two-place picker: type a new place on top, the saved
// list below. both slots are plain query params, so a typed place and a
// picked place are the same thing to the next step.
function pickerPage(c) {
  const m = state();
  const from = (c.q.get("from") || "").trim();
  const to = (c.q.get("to") || "").trim();
  if (from && to) {
    return c.redirect(`/maps/summary?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`);
  }

  const step = from ? "to" : "from";
  let body = `
<form method="get" action="/maps/new">
${from ? `<input type="hidden" name="from" value="${esc(from)}">` : ""}
${to ? `<input type="hidden" name="to" value="${esc(to)}">` : ""}
<input type="text" name="${esc(step)}">
<input type="submit" value="add">
</form>
<div class="body small">known places</div>`;

  let places = [...(m.places || [])].reverse();
  const skip = step === "to" ? from : to;
  if (skip) {
    const cur = String(skip).trim().toLowerCase();
    places = places.filter((p) => String(p.name).trim().toLowerCase() !== cur);
  }
  if (!places.length) body += `<div class="body small">none yet</div>`;
  for (const p of places) {
    const link =
      step === "to"
        ? `/maps/new?from=${encodeURIComponent(from)}&to=${encodeURIComponent(p.name)}`
        : `/maps/new?from=${encodeURIComponent(p.name)}${to ? `&to=${encodeURIComponent(to)}` : ""}`;
    body += `<a class="row" href="${esc(link)}"><b>${esc(p.name)}</b></a>`;
  }
  return c.send({ title: step, body, actions: [["maps", "/maps"]] });
}

function summaryPage(c, adv) {
  const from = (c.q.get("from") || "").trim();
  const to = (c.q.get("to") || "").trim();
  if (!from || !to) return c.redirect("/maps");
  const m = state();
  // default mode is always transit
  const mode = MODES.includes(c.q.get("mode")) ? c.q.get("mode") : "transit";

  let body = `
<div class="body"><b>${esc(from)}</b> -> <b>${esc(to)}</b></div>
<div class="body small">searched as ${esc(from)} -> ${esc(to)} | country ${esc(m.country || "-")}</div>`;

  const flagCheck = (f, on) =>
    `<div class="field"><label>${esc(f.replace(/_/g, " "))}</label>
<input type="checkbox" name="${esc(f)}" value="on"${on ? " checked" : ""}></div>`;

  if (adv) {
    const flags = m.flags || {};
    body += `
<form method="post" action="/maps/advgo">
<input type="hidden" name="from" value="${esc(from)}">
<input type="hidden" name="to" value="${esc(to)}">
<div class="field"><label>mode</label>${modeSelect("mode", mode)}</div>
${FLAGS.map((f) => flagCheck(f, flags[f] === "on")).join("")}
<input type="submit" value="go">
</form>`;
  } else {
    body += `
<form method="get" action="/maps/go">
<input type="hidden" name="from" value="${esc(from)}">
<input type="hidden" name="to" value="${esc(to)}">
<div class="field"><label>mode</label>${modeSelect("mode", mode)}</div>
<input type="submit" value="go">
</form>`;
  }

  const swapUrl = `/maps/summary?from=${encodeURIComponent(to)}&to=${encodeURIComponent(from)}&mode=${esc(mode)}`;
  const advUrl = `/maps/summary?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&mode=${esc(mode)}&adv=${adv ? "0" : "1"}`;
  // rare actions stay at the bottom, same dim style as the top line
  body += `
<div class="aline"><a href="${esc(swapUrl)}">swap</a> | <a href="/maps/new?from=${encodeURIComponent(from)}">change to</a> | <a href="/maps/new?to=${encodeURIComponent(to)}">change from</a> | <a href="${esc(advUrl)}">advanced</a></div>`;
  return c.send({
    title: "trip",
    body,
    actions: [["maps", "/maps"]],
  });
}

function placesPage(c) {
  const places = state().places || [];
  let body = `
<form method="post" action="/maps/places">
<label>add place</label><input type="text" name="name">
<input type="submit" value="add">
</form>`;
  if (!places.length) body += `<div class="body small">no places yet</div>`;
  places.forEach((p, i) => {
    body += `<a class="row" href="/maps/places?del=${i}"><b>${esc(p.name)}</b>
<span class="small">tap to remove</span></a>`;
  });
  return c.send({ title: "places", body, actions: [["maps", "/maps"]] });
}

export const routes = [
  { method: "GET", pattern: "/maps", fn: (c) => homePage(c) },

  { method: "GET", pattern: "/maps/trains", fn: (c) => c.redirect("/maps") },
  { method: "GET", pattern: "/maps/transit", fn: (c) => c.redirect("/maps") },

  { method: "GET", pattern: "/maps/new", fn: (c) => pickerPage(c) },

  {
    method: "GET",
    pattern: "/maps/summary",
    fn: (c) => summaryPage(c, c.q.get("adv") === "1"),
  },

  {
    // saves the places and renders the text directions on our own page
    method: "GET",
    pattern: "/maps/go",
    fn: async (c) => {
      const from = (c.q.get("from") || "").trim();
      const to = (c.q.get("to") || "").trim();
      if (!from || !to) return c.redirect("/maps");
      const mode = MODES.includes(c.q.get("mode")) ? c.q.get("mode") : "transit";
      const m = state();
      const trains = c.q.get("trains") === "1";
      const adv = c.q.get("adv") === "1";
      const flags = adv
        ? (m.flags || {})
        : trains
          ? Object.fromEntries(TRAIN_FLAGS.map((f) => [f, "on"]))
          : {};
      ensurePlace(from);
      ensurePlace(to);
      return directionsPage(c, from, to, mode, flags);
    },
  },

  {
    // advanced go: save the remembered gdir flags, then reuse the go page
    method: "POST",
    pattern: "/maps/advgo",
    fn: async (c) => {
      const from = ((await c.f("from")) || "").trim();
      const to = ((await c.f("to")) || "").trim();
      if (!from || !to) return c.redirect("/maps");
      const mode = MODES.includes(await c.f("mode")) ? await c.f("mode") : "transit";
      const flags = {};
      for (const f of FLAGS) flags[f] = (await c.f(f)) === "on" ? "on" : "no";
      saveState({ flags, last_mode: mode });
      const params = new URLSearchParams({ from, to, mode, adv: "1" });
      return c.redirect(`/maps/go?${params.toString()}`);
    },
  },

  {
    method: ["GET", "POST"],
    pattern: "/maps/places",
    fn: async (c) => {
      const del = c.q.get("del");
      if (del !== null && del !== "" && Number(del) >= 0) {
        const places = state().places || [];
        if (Number(del) < places.length) {
          places.splice(Number(del), 1);
          saveState({ places });
        }
        return c.redirect("/maps/places");
      }
      if (c.method === "POST") {
        ensurePlace(await c.f("name"));
        return c.redirect("/maps/places");
      }
      return placesPage(c);
    },
  },
];

// ---- visual/ping map helpers ----
const STATIC_KEY = () => process.env.GEOAPIFY_API_KEY || "";

async function getStaticMap(from, to, country = "de") {
  const c = ((country || "de").trim().slice(0, 2) || "de").toLowerCase();
  const key = `${c}|${from.toLowerCase()}|${to.toLowerCase()}`;
  const hit = MAP_CACHE.get(key);
  if (hit && Date.now() - hit.ts < MAP_TTL) return hit.buf;
  const a = await geoapifyGeocode(from, c);
  const b = await geoapifyGeocode(to, c);
  const buf = await fetchStaticMap({
    style: "osm-bright",
    width: 1000,
    height: 1000,
    format: "jpeg",
    marker: `lonlat:${a.lon},${a.lat}|lonlat:${b.lon},${b.lat}`,
  });
  if (MAP_CACHE.size >= 20) MAP_CACHE.delete(MAP_CACHE.keys().next().value);
  MAP_CACHE.set(key, { ts: Date.now(), buf });
  return buf;
}

async function geoapifyGeocode(place, country = "de") {
  const key = STATIC_KEY();
  if (!key) throw new Error("GEOAPIFY_API_KEY missing");
  let url =
    "https://api.geoapify.com/v1/geocode/search?" +
    qs({ name: place.trim(), country, format: "json", limit: 1, apiKey: key });
  let data = await (await fetch(url, { signal: AbortSignal.timeout(10000) })).json();
  if (data.results?.length) return { lon: data.results[0].lon, lat: data.results[0].lat };
  url =
    "https://api.geoapify.com/v1/geocode/search?" +
    qs({ text: place.trim(), filter: `countrycode:${country}`, limit: 5, format: "json", apiKey: key });
  data = await (await fetch(url, { signal: AbortSignal.timeout(10000) })).json();
  const match = (data.results || [])[0];
  if (!match) throw new Error(`could not find '${place}'`);
  return { lon: match.lon, lat: match.lat };
}

async function fetchStaticMap(params) {
  const url = "https://maps.geoapify.com/v1/staticmap?" + qs({ ...params, apiKey: STATIC_KEY() });
  return fetchBuf(url, { timeout: 15000 });
}

export { fetchStaticMap, geoapifyGeocode };
