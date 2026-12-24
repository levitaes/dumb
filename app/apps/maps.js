// maps.js — directions for two places, tuned for a keypad.
// every place is either picked from the saved list or typed once — and
// once typed, it is saved and never typed again.
//   /maps          home: travel history (tap = summary) + new trip + places
//   /maps/new      pick two places: type a new one on top, list below
//   /maps/summary  from -> to, mode dropdown, go, swap/change/forget,
//                  expandable to the full gdir flag surface
//   /maps/go       records the trip and redirects to gdir
//   /maps/places   the saved-place list (add/remove)
// the area clarifier (settings -> maps) is appended to both places at go
// time: picking "Main Square" searches "Main Square Berlin".
// gdir (gdir.telae.net) does the routing and geocoding itself.
import { writeFileSync, existsSync } from "node:fs";
import { esc } from "../lib/page.js";
import { settings } from "../lib/settings.js";
import { qs, fmtDate, fetchBuf, fetchText } from "../lib/web.js";

export const path = "/maps";
export const meta = { desc: "directions" };

const MODES = ["transit", "driving", "bicycling", "walking"];
const FLAGS = ["rail", "train", "tram", "subway", "bus", "walking_substeps", "multiple_routes"];
const TRAIN_FLAGS = ["train", "bus", "tram", "rail", "subway", "multiple_routes"];
const IMAGE_FILE = "/data/maps_last.jpg";

// ---- state (lives in the "maps" settings section) ----
const state = () => settings.get("maps");
const saveState = (patch) => settings.set("maps", patch);

// seed + migrate: place names from the named train routes seed the
// saved-place list
(function ensureSeeds() {
  const m = state();
  if ((m.places || []).length) return;
  const places = [{ name: m.city || "Berlin" }];
  for (const r of m.routes || []) {
    for (const p of [r.from, r.to]) {
      if (p && !places.some((x) => x.name.toLowerCase() === String(p).toLowerCase())) {
        places.push({ name: String(p) });
      }
    }
  }
  saveState({ places });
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

// every run refreshes the trip (recency bump); a 20-trip cap lets junk
// fall off the end by itself. each trip carries its own area clarifier.
function recordTrip(from, to, mode, clar) {
  const m = state();
  const prev = (m.trips || []).find((t) => t.from === from && t.to === to && t.mode === mode);
  const trips = [
    { from, to, mode, clar, ts: Date.now(), uses: (prev?.uses || 0) + 1 },
    ...(m.trips || []).filter((t) => t !== prev),
  ].slice(0, 20);
  saveState({ trips, last_mode: mode });
}

// ---- gdir ----
function withClarifier(place, clar) {
  place = String(place || "").trim();
  clar = String(clar || "").trim();
  if (!clar || place.toLowerCase().includes(clar.toLowerCase())) return place;
  return `${place} ${clar}`;
}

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
    routes.push({ title: gdirText(m[1]), steps });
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

function renderGdir(html) {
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
  return body;
}

async function directionsPage(c, from, to, mode, clar, flags) {
  const url = gdirUrl(withClarifier(from, clar), withClarifier(to, clar), mode, state().country, flags);
  let body;
  try {
    body = renderGdir(await fetchText(url, { timeout: 15000 }));
  } catch (e) {
    body = `<div class="err">${esc(String(e?.message || e))}</div>`;
  }
  return c.send({
    title: "directions",
    body,
    actions: [["gdir", url]],
  });
}

// ---- pages ----
const modeSelect = (name, current) =>
  `<select name="${esc(name)}">${MODES.map((m) => `<option value="${m}"${m === current ? " selected" : ""}>${m}</option>`).join("")}</select>`;

function homePage(c) {
  const m = state();
  let body = ``;
  const trips = m.trips || [];
  if (!trips.length) body += `<div class="body small">no trips yet</div>`;
  for (const t of trips) {
    const clar = t.clar || m.city || "";
    body += `<a class="row" href="/maps/summary?from=${encodeURIComponent(t.from)}&to=${encodeURIComponent(t.to)}&mode=${esc(t.mode)}&clar=${encodeURIComponent(clar)}">
<b>${esc(t.from)} -> ${esc(t.to)}</b>
<span class="small">${esc(t.mode)} | ${esc(fmtDate(t.ts, "Europe/Berlin"))}${t.uses > 1 ? " | " + t.uses + "x" : ""}</span></a>`;
  }
  return c.send({
    title: "maps",
    body,
    actions: [
      ["trains", "/maps/trains"],
      ["new trip", "/maps/new"],
      ["places", "/maps/places"],
    ],
  });
}

// the named train routes, ported from the old transit app: one tap goes
// straight to gdir with the exact parameter set transit always used
function trainsPage(c) {
  const routes = state().routes || [];
  let body = "";
  if (!routes.length) {
    body += `<div class="body small">no trains - add some under settings > maps</div>`;
  }
  for (const r of routes) {
    if (!r.name || !r.from || !r.to) continue;
    const link = `/maps/go?${new URLSearchParams({
      from: r.from, to: r.to, mode: "transit", clar: "", trains: "1",
    })}`;
    body += `<a class="row" href="${esc(link)}">
<b>${esc(r.name)}</b>
<span class="small">${esc(r.from)} -> ${esc(r.to)}</span></a>`;
  }
  return c.send({ title: "trains", body });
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

  const places = [...(m.places || [])].reverse();
  if (!places.length) body += `<div class="body small">none yet</div>`;
  for (const p of places) {
    const link =
      step === "to"
        ? `/maps/new?from=${encodeURIComponent(from)}&to=${encodeURIComponent(p.name)}`
        : `/maps/new?from=${encodeURIComponent(p.name)}${to ? `&to=${encodeURIComponent(to)}` : ""}`;
    body += `<a class="row" href="${esc(link)}"><b>${esc(p.name)}</b></a>`;
  }
  return c.send({ title: step, body });
}

function summaryPage(c, adv) {
  const from = (c.q.get("from") || "").trim();
  const to = (c.q.get("to") || "").trim();
  if (!from || !to) return c.redirect("/maps");
  const m = state();
  // the trip's own clarifier: carried by history links, defaulted for
  // brand-new trips from the global setting
  const clar = c.q.has("clar") ? (c.q.get("clar") || "").trim() : (m.city || "");
  // default mode is always transit unless a history row says otherwise
  const mode = MODES.includes(c.q.get("mode")) ? c.q.get("mode") : "transit";

  let body = `
<div class="body"><b>${esc(from)}</b> -> <b>${esc(to)}</b></div>
<div class="body small">searched as ${esc(withClarifier(from, clar))} -> ${esc(withClarifier(to, clar))} | country ${esc(m.country || "-")}</div>`;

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
<div class="field"><label>area clarifier</label><input type="text" name="clar" value="${esc(clar)}"></div>
${FLAGS.map((f) => flagCheck(f, flags[f] === "on")).join("")}
<input type="submit" value="go">
</form>`;
  } else {
    body += `
<form class="ib" method="get" action="/maps/go">
<input type="hidden" name="from" value="${esc(from)}">
<input type="hidden" name="to" value="${esc(to)}">
<div class="field"><label>mode</label>${modeSelect("mode", mode)}</div>
<div class="field"><label>area clarifier</label><input type="text" name="clar" value="${esc(clar)}"></div>
<input type="submit" value="text">
</form>
<form class="ib" method="get" action="/maps/visual">
<input type="hidden" name="from" value="${esc(from)}">
<input type="hidden" name="to" value="${esc(to)}">
<input type="hidden" name="clar" value="${esc(clar)}">
<input type="submit" value="visual">
</form>`;
  }

  const swapUrl = `/maps/summary?from=${encodeURIComponent(to)}&to=${encodeURIComponent(from)}&mode=${esc(mode)}&clar=${encodeURIComponent(clar)}`;
  const advUrl = `/maps/summary?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&mode=${esc(mode)}&clar=${encodeURIComponent(clar)}&adv=${adv ? "0" : "1"}`;
  // rare actions stay at the bottom, same dim style as the top line
  body += `
<div class="aline"><a href="/maps/new?from=${encodeURIComponent(from)}">change to</a> | <a href="/maps/forget?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}">forget</a> | <a href="${esc(advUrl)}">advanced</a></div>`;
  return c.send({
    title: "trip",
    body,
    actions: [
      ["swap", swapUrl],
      ["change from", `/maps/new?to=${encodeURIComponent(to)}`],
    ],
    // text and visual buttons sit next to each other, tightly
    css: ".ib{display:inline-block;padding:2px;vertical-align:bottom;}",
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

  { method: "GET", pattern: "/maps/trains", fn: (c) => trainsPage(c) },
  { method: "GET", pattern: "/maps/transit", fn: (c) => trainsPage(c) },

  { method: "GET", pattern: "/maps/new", fn: (c) => pickerPage(c) },

  {
    method: "GET",
    pattern: "/maps/summary",
    fn: (c) => summaryPage(c, c.q.get("adv") === "1"),
  },

  {
    // visual: geocode both places and show a two-marker static map
    method: "GET",
    pattern: "/maps/visual",
    fn: async (c) => {
      const from = (c.q.get("from") || "").trim();
      const to = (c.q.get("to") || "").trim();
      if (!from || !to) return c.redirect("/maps");
      const m = state();
      const clar = c.q.has("clar") ? (c.q.get("clar") || "").trim() : (m.city || "");

      let body = `<div class="body"><b>${esc(from)}</b> -> <b>${esc(to)}</b></div>`;
      try {
        const a = await geoapifyGeocode(withClarifier(from, clar), "", m.country || "de");
        const b = await geoapifyGeocode(withClarifier(to, clar), "", m.country || "de");
        const buf = await fetchStaticMap({
          style: "osm-bright",
          width: 1000,
          height: 1000,
          format: "jpeg",
          marker: `lonlat:${a.lon},${a.lat}|lonlat:${b.lon},${b.lat}`,
        });
        writeFileSync(IMAGE_FILE, buf);
        body += `<img class="photo" src="/maps/image" alt="map">`;
      } catch (e) {
        body += `<div class="err">${esc(String(e?.message || e))}</div>`;
      }
      body += `<div class="body"><a href="/maps/summary?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&clar=${encodeURIComponent(clar)}">back to summary</a></div>`;
      return c.send({ title: "visual", body });
    },
  },

  {
    method: "GET",
    pattern: "/maps/image",
    fn: (c) => {
      if (!existsSync(IMAGE_FILE)) return new Response("not found", { status: 404 });
      return new Response(Bun.file(IMAGE_FILE), {
        headers: { "Content-Type": "image/jpeg", "Cache-Control": "no-cache" },
      });
    },
  },

  {
    // records the trip and renders the text directions on our own page
    method: "GET",
    pattern: "/maps/go",
    fn: async (c) => {
      const from = (c.q.get("from") || "").trim();
      const to = (c.q.get("to") || "").trim();
      if (!from || !to) return c.redirect("/maps");
      const mode = MODES.includes(c.q.get("mode")) ? c.q.get("mode") : "transit";
      const m = state();
      const clar = c.q.has("clar") ? (c.q.get("clar") || "").trim() : (m.city || "");
      const trains = c.q.get("trains") === "1";
      const adv = c.q.get("adv") === "1";
      const flags = adv
        ? (m.flags || {})
        : trains
          ? Object.fromEntries(TRAIN_FLAGS.map((f) => [f, "on"]))
          : {};
      if (!trains) {
        ensurePlace(from);
        ensurePlace(to);
        recordTrip(from, to, mode, clar);
      }
      return directionsPage(c, from, to, mode, clar, flags);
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
      const clar = String((await c.f("clar")) || "").trim();
      const flags = {};
      for (const f of FLAGS) flags[f] = (await c.f(f)) === "on" ? "on" : "no";
      saveState({ flags, last_mode: mode });
      const params = new URLSearchParams({ from, to, mode, clar, adv: "1" });
      return c.redirect(`/maps/go?${params.toString()}`);
    },
  },

  {
    method: "GET",
    pattern: "/maps/forget",
    fn: (c) => {
      const from = (c.q.get("from") || "").trim();
      const to = (c.q.get("to") || "").trim();
      if (from && to) {
        saveState({
          trips: (state().trips || []).filter((t) => !(t.from === from && t.to === to)),
        });
      }
      return c.redirect("/maps");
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

// ---- visual/ping map helpers (unrouted, kept for easy revival) ----
// bring them back with a route that calls geoapifyGeocode + fetchStaticMap
// and serves the saved image from /data/maps_last.jpg
const STATIC_KEY = () => process.env.GEOAPIFY_API_KEY || "";

async function geoapifyGeocode(place, city, country = "de") {
  const key = STATIC_KEY();
  if (!key) throw new Error("GEOAPIFY_API_KEY missing");
  let url =
    "https://api.geoapify.com/v1/geocode/search?" +
    qs({ name: place.trim(), city: city.trim(), country, format: "json", limit: 1, apiKey: key });
  let data = await (await fetch(url, { signal: AbortSignal.timeout(10000) })).json();
  if (data.results?.length) return { lon: data.results[0].lon, lat: data.results[0].lat };
  url =
    "https://api.geoapify.com/v1/geocode/search?" +
    qs({ text: `${place} ${city}`.trim(), filter: `countrycode:${country}`, limit: 5, format: "json", apiKey: key });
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
