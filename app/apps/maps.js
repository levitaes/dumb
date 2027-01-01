// maps.js: daily trains and saved places, tuned for a keypad.
// A place is picked once from a list that shows where it is, and is then kept
// as a full address with its position, so nothing is guessed again later.
//   /maps         daily trains on top, saved places below
//   /maps/train   the next connections of one daily train
//   /maps/from    where a trip to a place starts
//   /maps/go      directions between two places
//   /maps/find    search for a new place
// gdir (gdir.telae.net) gives the train and bus connections. Geoapify finds
// places, draws the pictures and plans walking, cycling and driving.
import { esc } from "../lib/page.js";
import { settings } from "../lib/settings.js";
import { qs, fetchText } from "../lib/web.js";
import { connection, clock, gap, place as shortStop } from "../lib/transit.js";

export const path = "/maps";
export const meta = { desc: "directions" };

const MODES = { transit: "train and bus", walk: "walk", bicycle: "bike", drive: "car" };
const FLAGS = ["rail", "train", "tram", "subway", "bus", "multiple_routes"];
const W = 220, H = 230;
// the tests point these at local stand ins
const GDIR = process.env.GDIR_URL || "https://gdir.telae.net/gdir/";
const GEO = process.env.GEOAPIFY_URL || "https://api.geoapify.com";
const TILES = process.env.GEOAPIFY_URL || "https://maps.geoapify.com";
const KEY = () => process.env.GEOAPIFY_API_KEY || "";

// ---- a place travels in the address as lat;lon;name;address ----
const clean = (s) => String(s ?? "").replace(/[;\s]+/g, " ").trim().slice(0, 160);
const token = (p) => [p.lat ?? "", p.lon ?? "", clean(p.name), clean(p.address)].join(";");
function parse(t) {
  const [lat, lon, name, address] = String(t || "").split(";");
  if (!address) return null;
  const at = lat !== "" && lon !== "" && Number.isFinite(Number(lat)) && Number.isFinite(Number(lon));
  return { lat: at ? Number(lat) : null, lon: at ? Number(lon) : null, name: clean(name) || clean(address), address: clean(address) };
}
const url = (page, params) => `${path}${page}?${qs(params)}`;

// ---- state (lives in the "maps" settings section) ----
const state = () => settings.get("maps");
const saveState = (patch) => settings.set("maps", patch);
// a place saved as plain text has only a name until it is looked up
const filled = (p) => ({ ...p, address: p.address || p.name });
const saved = () => (state().places || []).map(filled);
const trains = () => (state().routes || []).filter((r) => r.name && r.from && r.to);

// ---- small bounded cache ----
function cache(max, ttl) {
  const map = new Map();
  return async (key, make) => {
    const hit = map.get(key);
    if (hit && Date.now() - hit.ts < ttl) return hit.value;
    const value = await make();
    map.delete(key);
    map.set(key, { ts: Date.now(), value });
    if (map.size > max) map.delete(map.keys().next().value);
    return value;
  };
}
const found = cache(30, 10 * 60000);
const directions = cache(10, 3 * 60000);
const planned = cache(10, 10 * 60000);
const pictures = cache(20, 10 * 60000);

// ---- geoapify ----
async function geo(link, options) {
  if (!KEY()) throw new Error("GEOAPIFY_API_KEY is missing");
  let r;
  // the link holds the key, so no error from here may show it
  try { r = await fetch(link, { ...options, signal: AbortSignal.timeout(15000) }); }
  catch { throw new Error("the map service did not answer"); }
  if (!r.ok) throw new Error(`the map service said ${r.status}`);
  return r;
}
const ask = async (what, params) => (await geo(`${GEO}/v1/${what}?${qs({ ...params, apiKey: KEY() })}`)).json();

// ---- finding places ----
const country = () => (state().country || "de").trim().slice(0, 2).toLowerCase();

// what "near" means: where the last trip started, or the town of the weather app
function near() {
  const last = parse(state().last);
  if (last?.lat != null) return last;
  const w = settings.get("weather");
  return { lat: Number(w.latitude), lon: Number(w.longitude) };
}

function km(a, b) {
  const r = Math.PI / 180, dy = (b.lat - a.lat) * r, dx = (b.lon - a.lon) * r * Math.cos(((a.lat + b.lat) / 2) * r);
  return Math.sqrt(dx * dx + dy * dy) * 6371;
}

const flat = (s) => String(s || "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

// looks nearby and in the whole country. Towns with exactly that name come
// first, then everything within 30 km, then the rest.
function search(text) {
  const from = near();
  return found(`${flat(text)}|${from.lat.toFixed(2)},${from.lon.toFixed(2)}`, async () => {
    const within = (filter) => ask("geocode/autocomplete", {
      text, filter, bias: `proximity:${from.lon},${from.lat}`, limit: 5, format: "json",
    });
    const [close, wide] = await Promise.all([
      within(`circle:${from.lon},${from.lat},30000`),
      within(`countrycode:${country()}`),
    ]);
    const seen = new Set();
    const all = [...(close.results || []), ...(wide.results || [])].map((x) => {
      const street = [x.street, x.housenumber].filter(Boolean).join(" ");
      const town = ["city", "suburb", "district"].includes(x.result_type);
      const name = clean(town ? x.address_line1.replace(/^\d{4,5} /, "") : x.name || street || x.address_line1);
      return {
        lat: Number(x.lat.toFixed(5)), lon: Number(x.lon.toFixed(5)), name, address: clean(x.formatted),
        where: clean([x.name && street, [x.postcode, x.city].filter(Boolean).join(" ")].filter(Boolean).join(", ")),
        away: km(from, x),
        exact: town && [x.name, x.city, x.suburb, name].some((n) => flat(n) === flat(text) || flat(n).startsWith(`${flat(text)} `)),
      };
    }).filter((p) => {
      const id = flat(p.address);
      return p.address && !seen.has(id) && seen.add(id);
    });
    const rank = (p) => (p.exact ? 0 : p.away <= 30 ? 1 : 2);
    return all.sort((a, b) => rank(a) - rank(b) || (rank(a) === 0 ? a.away - b.away : 0)).slice(0, 6);
  });
}

// places saved as plain text are looked up once and keep their name
async function lookUpSaved() {
  for (const p of (state().places || []).filter((x) => !x.address)) {
    let hit;
    // without an answer the place stays as it is and is tried again later
    try { hit = (await search(p.name))[0]; } catch { return; }
    const full = hit
      ? { name: clean(p.name).replace(/^\d{5} /, ""), address: hit.address, lat: hit.lat, lon: hit.lon }
      : { name: p.name, address: p.name };
    saveState({ places: (state().places || []).map((x) => (!x.address && x.name === p.name ? full : x)) });
  }
}

// a place without a position is looked up when a picture or way needs one
async function located(p) {
  if (p.lat != null) return p;
  const hit = (await search(p.address))[0];
  if (!hit) throw new Error(`could not find ${p.address}`);
  return { ...p, lat: hit.lat, lon: hit.lon };
}

// ---- pieces of a page ----
const row = (href, name, note = "") => `<a class="row" href="${esc(href)}"><b>${esc(name)}</b>${note ? `<span class="small">${esc(note)}</span>` : ""}</a>`;
const note = (t) => `<div class="body small">${esc(t)}</div>`;
const line = (links) => `<div class="aline">${links.map(([l, u]) => `<a href="${esc(u)}">${esc(l)}</a>`).join(" | ")}</div>`;
const heading = (text) => `<div class="head"><b>${esc(text)}</b></div>`;
const short = (p) => p.address.replace(/, Germany$/, "");
const searchForm = (label, to) => `<form method="get" action="${path}/find">
${to ? `<input type="hidden" name="to" value="${esc(to)}">` : ""}<label>${esc(label)}</label><input type="text" name="q">
<input type="submit" value="find"></form>`;

function css() {
  const ui = settings.get("ui");
  return `.hot{color:${ui.accent};font-weight:bold;}.head{padding:4px 10px;}
.t{display:flex;padding:3px 10px;}.t b{width:4em;flex:none;}
.leg{padding:1px 10px 1px calc(10px + 4em);}.walk{padding:3px 10px;}
.part{color:${ui.accent};font-size:0.79em;padding:6px 10px 2px;border-bottom:1px solid ${ui.line};}
.end{border-bottom:0;}`;
}
const send = (c, title, body, actions = [["maps", path]]) => c.send({ title, body, actions, css: css() });

// train names stand out wherever they appear
const TRAINS = /\b((?:ICE|IC|EC|RE|RB|Re|Rb|Ice)\s?\d+|[SU]\d+)\b/g;
const hot = (text) => esc(text).replace(TRAINS, (n) => `<span class="hot">${n.toUpperCase()}</span>`);
const lineName = (r) => (r.train ? `<span class="hot">${esc(r.name)}</span>` : esc(r.name));

// ---- front page ----
// the last row of a group has no line under it
const group = (rows) => rows.map((r, i) => (i < rows.length - 1 ? r : r.replace('class="row"', 'class="row end"'))).join("");

// the daily trains only lead to their connections, everything else starts
// from a saved place
async function home(c) {
  await lookUpSaved();
  const places = saved(), daily = trains();
  const part = (label) => `<div class="part">${label}</div>`;
  const body = (daily.length ? part("transit") + group(daily.map((r, n) => row(`${path}/train?n=${n}`, r.name))) : "") +
    part("where to?") +
    (places.length ? group(places.map((p) => row(url("/from", { to: token(p) }), p.name))) : note("no saved places yet")) +
    line([["new place", `${path}/new`], ...(places.length ? [["edit places", `${path}/edit`]] : [])]);
  return send(c, "maps", body, []);
}

// ---- saved places ----
// the start of the last trip goes first, so it is the first thing to select
const byLast = () => saved().sort((a, b) => (token(b) === state().last) - (token(a) === state().last));

function fromPage(c) {
  const to = parse(c.q.get("to"));
  if (!to) return c.redirect(path);
  const body = heading(`to ${to.name}`) + note("from where?") +
    byLast().filter((p) => p.address !== to.address)
      .map((p) => row(url("/go", { from: token(p), to: token(to) }), p.name, short(p))).join("") +
    searchForm("somewhere else", token(to));
  return send(c, "from", body);
}

const newPage = (c) => send(c, "new place", searchForm("street or place, with the town"));

function editPage(c) {
  return send(c, "edit", note("select one to rename or remove it") +
    saved().map((p) => row(url("/place", { p: token(p) }), p.name, short(p))).join(""));
}

async function findPage(c) {
  const q = clean(c.q.get("q")).slice(0, 120), to = parse(c.q.get("to"));
  if (!q) return c.redirect(path);
  const list = await search(q);
  const pick = (p) => (to ? url("/go", { from: token(p), to: token(to) }) : url("/place", { p: token(p) }));
  const body = (list.length
    ? list.map((p) => row(pick(p), p.name,
      [p.where === p.name ? "" : p.where, p.away < 10 ? `${p.away.toFixed(1)} km` : `${Math.round(p.away)} km`].filter(Boolean).join(", "))).join("")
    : note(`nothing found for ${q}. Try adding the town.`)) + searchForm("search again", to && token(to));
  return send(c, "pick", body);
}

function placePage(c) {
  const p = parse(c.q.get("p"));
  if (!p) return c.redirect(path);
  const t = token(p), isSaved = saved().some((x) => x.address === p.address);
  let body = heading(short(p)) +
    row(url("/from", { to: t }), "go there") +
    `<form method="get" action="${path}/save"><input type="hidden" name="p" value="${esc(t)}">
<label>name</label><input type="text" name="name" value="${esc(p.name)}"><input type="submit" value="${isSaved ? "rename" : "save"}"></form>`;
  if (p.lat != null) body += picture({ b: t });
  if (isSaved) body += line([["remove from saved", url("/remove", { p: t })]]);
  return send(c, "place", body);
}

function keep(c) {
  const p = parse(c.q.get("p"));
  if (p) {
    const full = { name: clean(c.q.get("name")) || p.name, address: p.address, ...(p.lat != null ? { lat: p.lat, lon: p.lon } : {}) };
    const places = [...(state().places || [])];
    // a renamed place stays where it was in the list
    const at = places.findIndex((x) => filled(x).address === p.address);
    if (at < 0) places.push(full);
    else places[at] = full;
    saveState({ places, ...(parse(state().last)?.address === p.address ? { last: token(full) } : {}) });
  }
  return c.redirect(path);
}

function remove(c) {
  const p = parse(c.q.get("p"));
  if (p) saveState({ places: (state().places || []).filter((x) => filled(x).address !== p.address) });
  return c.redirect(path);
}

// ---- gdir ----
const unEntity = (s) => s.replace(/&#(x?)([0-9a-f]+);/gi, (m, x, n) => {
  try { return String.fromCodePoint(parseInt(n, x ? 16 : 10)); } catch { return m; }
}).replace(/&(amp|lt|gt|quot|apos|nbsp);/g, (m, e) => ({ amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " })[e]);
const text = (s) => unEntity(String(s || "").replace(/<br\s*\/?>/gi, " ").replace(/<[^>]*>/g, "")).replace(/\s+/g, " ").trim();

function readGdir(html) {
  const routes = [...html.matchAll(/<h2[^>]*>([\s\S]*?)<\/h2>\s*<ul[^>]*>([\s\S]*?)<\/ul>/gi)].map((m) => ({
    title: text(m[1]),
    steps: [...m[2].matchAll(/<li[^>]*>([\s\S]*?)<\/li>/gi)].map((li) => {
      const s = li[1].trim().match(/^<strong[^>]*>([\s\S]*?)<\/strong>\s*([\s\S]*)$/i);
      return s ? { head: text(s[1]), text: text(s[2]) } : { head: "", text: text(li[1]) };
    }),
  }));
  const body = html.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
  return { routes, message: routes.length ? "" : text(body ? body[1] : "").slice(0, 300) || "no directions found" };
}

async function transit(from, to) {
  const params = qs({ country: country(), origin: from, destination: to, mode_of_travel: "transit" });
  for (const f of FLAGS) params.set(f, "on");
  return readGdir(await directions(String(params), () => fetchText(`${GDIR}?${params}`, { timeout: 15000 })));
}

// ---- connections ----
const spanText = (min) => (min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${min % 60} min`);

function nowMinutes() {
  const tz = settings.get("weather").timezone || "Europe/Berlin";
  const [h, m] = new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    .format(new Date()).split(":").map(Number);
  return h * 60 + m;
}

function connectionPage(one) {
  const at = (min, where) => `<div class="t"><b>${clock(min)}</b><span>${esc(where)}</span></div>`;
  let body = "", last = null, walked = 0;
  for (const p of one.parts) {
    if (p.walk !== undefined) {
      body += `<div class="walk small">walk ${p.walk} min</div>`;
      walked += p.walk;
      continue;
    }
    if (last) {
      const spare = gap(last.arr, p.dep) - walked;
      body += `<div class="walk ${spare < 5 ? "hot" : "small"}">change in ${esc(last.to)}, ${spare} min</div>`;
    }
    body += at(p.dep, p.from) + `<div class="leg">${lineName(p)} -> ${esc(p.to)}</div>` + at(p.arr, p.to);
    last = p;
    walked = 0;
  }
  return body;
}

function connectionList(routes, detail) {
  const now = nowMinutes();
  let counted = false;
  return routes.map((r) => {
    // a way on foot only needs one line
    if (r.steps.length && r.steps.every((s) => /^walk to /i.test(s.text))) {
      return note(`or walk all the way, ${r.steps[0].head.replace(/(\d)([a-z])/g, "$1 $2")}`);
    }
    const c = connection(r.steps);
    // anything the reader does not understand is shown as it came
    if (!c) return `<div class="body"><b>${esc(r.title)}</b></div>${r.steps.map((s) => `<div class="body">${esc(s.head)} ${hot(s.text)}</div>`).join("")}`;
    const wait = gap(now, c.leave);
    let soon = "";
    if (!counted && wait >= 0 && wait <= 120) {
      counted = true;
      soon = `, <span class="hot">${wait ? `leave in ${wait} min` : "leave now"}</span>`;
    }
    const changes = c.rides.length - 1;
    return `<a class="row" href="${esc(detail(c.key))}"><span><b>${clock(c.dep)} -> ${clock(c.arr)}</b> ${spanText((c.arr - c.dep + 1440) % 1440)}</span>
<span class="small">${c.rides.map(lineName).join(" + ")}, ${changes ? `${changes} change${changes > 1 ? "s" : ""}` : "direct"}${soon}</span></a>`;
  }).join("");
}

// the list of connections, or the one that was selected
async function connections(c, { from, to, head, here, title }) {
  const pick = c.q.get("pick");
  const { routes, message } = await transit(from, to);
  const chosen = pick && routes.map((r) => connection(r.steps)).find((x) => x?.key === pick);
  if (chosen) return { chosen: send(c, "connection", head + connectionPage(chosen), [["maps", path], ["back", here]]) };
  const gone = pick ? note("that connection is gone, here are the current ones") : "";
  const detail = (key) => `${here}&pick=${encodeURIComponent(key)}`;
  return { title, body: head + gone + (routes.length ? connectionList(routes, detail) : note(message)) };
}

async function trainPage(c) {
  const n = Number(c.q.get("n")), r = trains()[n];
  if (!r) return c.redirect(path);
  const head = heading(`${shortStop(r.from)} -> ${shortStop(r.to)}`);
  let body = head;
  try {
    const out = await connections(c, { from: r.from, to: r.to, head, here: `${path}/train?n=${n}`, title: "transit" });
    if (out.chosen) return out.chosen;
    body = out.body;
  } catch (e) {
    body += `<div class="err">${esc(String(e?.message || e))}</div>`;
  }
  return send(c, "transit", body);
}

// ---- walking, cycling and driving ----
async function road(from, to, mode) {
  const a = await located(from), b = await located(to);
  const waypoints = `${a.lat},${a.lon}|${b.lat},${b.lon}`;
  return planned(`${waypoints}|${mode}`, async () => {
    const f = (await ask("routing", { waypoints, mode })).features?.[0];
    if (!f) throw new Error("no way found");
    return {
      metres: f.properties.distance,
      seconds: f.properties.time,
      steps: (f.properties.legs || []).flatMap((l) => l.steps || []).map((s) => ({ metres: s.distance, text: s.instruction?.text || "" })),
      points: f.geometry.coordinates.flat(),
    };
  });
}
const far = (m) => (m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1)} km`);

// ---- directions between two places ----
function ends(c) {
  const from = parse(c.q.get("from"));
  const to = parse(c.q.get("to"));
  const mode = Object.hasOwn(MODES, c.q.get("mode")) ? c.q.get("mode") : "transit";
  return { from, to, mode };
}

async function goPage(c) {
  const { from, to, mode } = ends(c);
  if (!to) return c.redirect(path);
  if (!from) return c.redirect(url("/from", { to: token(to) }));
  // remembered only for a saved start, to offer it first next time
  if (state().last !== token(from) && saved().some((p) => token(p) === token(from))) saveState({ last: token(from) });
  const here = { from: token(from), to: token(to), mode };
  const head = heading(`${shortStop(from.name)} -> ${shortStop(to.name)}`);
  let body = head;
  try {
    if (mode === "transit") {
      const out = await connections(c, { from: from.address, to: to.address, head, here: url("/go", here), title: "go" });
      if (out.chosen) return out.chosen;
      body = out.body;
    } else {
      const r = await road(from, to, mode);
      body += `<div class="body"><b>${spanText(Math.max(1, Math.round(r.seconds / 60)))}</b>, ${far(r.metres)}</div>` +
        picture(here) +
        r.steps.map((s) => `<div class="body">${esc(s.text)}${s.metres >= 10 ? ` <span class="small">${far(s.metres)}</span>` : ""}</div>`).join("");
    }
  } catch (e) {
    body += `<div class="err">${esc(String(e?.message || e))}</div>`;
  }
  // everything else waits below the answer
  if (mode === "transit") body += row(url("/map", here), "show map");
  body += line(Object.entries(MODES).filter(([m]) => m !== mode).map(([m, label]) => [label, url("/go", { ...here, mode: m })]));
  body += line([["swap", url("/go", { from: here.to, to: here.from, mode })], ["save goal", url("/place", { p: here.to })]]);
  return send(c, "go", body);
}

// ---- the map ----
const picture = (params) => `<img class="photo" src="${esc(url("/img", params))}" width="${W}" height="${H}" style="width:${W}px" alt="map">
<div class="body small">Powered by Geoapify.${params.b ? "" : " A is the start, B the goal."}</div>`;

const zoomStep = (c) => Math.max(-4, Math.min(4, Number(c.q.get("z")) || 0));

function mapPage(c) {
  const { from, to, mode } = ends(c);
  if (!from || !to) return c.redirect(path);
  const view = ["a", "b"].includes(c.q.get("view")) ? c.q.get("view") : "";
  const zoom = zoomStep(c);
  const here = { from: token(from), to: token(to), mode };
  const at = (v, z) => url("/map", { ...here, view: v, z: z || "" });
  const links = [
    ["closer", at(view, zoom + 1)], ["wider", at(view, zoom - 1)],
    ...[["", "whole way"], ["a", "start"], ["b", "goal"]].filter(([v]) => v !== view).map(([v, l]) => [l, at(v, 0)]),
  ];
  return send(c, "map", line(links) + picture({ ...here, view, z: zoom || "" }), [["maps", path], ["back", url("/go", here)]]);
}

// where a position lands on the world map, 0 to 1 in both directions
const mx = (p) => (p.lon + 180) / 360;
const my = (p) => (1 - Math.asinh(Math.tan((p.lat * Math.PI) / 180)) / Math.PI) / 2;

// the centre and zoom that show all points, clear of the credit along the
// bottom. Map tiles are 512 wide.
function fit(points) {
  const xs = points.map(mx), ys = points.map(my);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const zoom = Math.min(16, Math.log2(Math.min((W - 40) / ((x1 - x0 || 1e-9) * 512), (H - 90) / ((y1 - y0 || 1e-9) * 512))));
  const y = (y0 + y1) / 2 + 10 / (512 * 2 ** zoom);
  return { zoom, center: { lon: ((x0 + x1) / 2) * 360 - 180, lat: (Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180) / Math.PI } };
}

function draw(a, b, points, view, offset) {
  const one = view === "a" ? a : view === "b" ? b : null;
  const frame = one || !a ? { zoom: 15, center: { lon: (one || b).lon, lat: (one || b).lat } } : fit([a, b, ...points]);
  const pin = (p, letter, color) => ({ lat: p.lat, lon: p.lon, color, text: letter, size: "small" });
  const request = {
    style: "osm-bright", width: W, height: H, format: "jpeg", attribution: "mandatory",
    center: frame.center, zoom: Math.max(3, Math.min(18, frame.zoom + offset)),
    markers: [...(a ? [pin(a, "A", "#007a00")] : []), pin(b, "B", "#c00000")],
  };
  if (points.length > 1) {
    // enough points for a small screen
    const step = Math.max(1, Math.ceil(points.length / 200));
    const few = points.filter((_, i) => i % step === 0 || i === points.length - 1);
    request.geometries = [{ type: "polyline", linecolor: "#0050d0", linewidth: 4, value: few.map(({ lon, lat }) => ({ lon, lat })) }];
  }
  return pictures(JSON.stringify(request), async () => {
    const r = await geo(`${TILES}/v1/staticmap?${qs({ apiKey: KEY() })}`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(request),
    });
    return Buffer.from(await r.arrayBuffer());
  });
}

// one picture: a single place (b), or a trip from A to B
async function image(c) {
  try {
    const { from, to, mode } = ends(c);
    const alone = !c.q.get("to");
    const goal = alone ? parse(c.q.get("b")) : to;
    if (!goal) return new Response("not found", { status: 404 });
    const b = await located(goal);
    const a = alone || !from ? null : await located(from);
    let points = [];
    if (a && mode !== "transit") points = (await road(a, b, mode)).points.map(([lon, lat]) => ({ lon, lat }));
    const body = await draw(a, b, points, c.q.get("view"), zoomStep(c));
    return new Response(body, { headers: { "Content-Type": "image/jpeg", Connection: "close" } });
  } catch (e) {
    console.log("maps picture:", String(e?.message || e));
    return new Response("no picture", { status: 502 });
  }
}

// ---- routes ----
const guard = (fn) => async (c) => {
  try { return await fn(c); } catch (e) { return send(c, "maps", `<div class="err">${esc(String(e?.message || e))}</div>`); }
};
const get = (page, fn) => ({ method: "GET", pattern: path + page, fn: guard(fn) });
const back = (page) => get(page, (c) => c.redirect(path));

export const routes = [
  get("", home), get("/train", trainPage), get("/from", fromPage), get("/new", newPage), get("/edit", editPage),
  get("/find", findPage), get("/place", placePage), get("/go", goPage), get("/map", mapPage),
  get("/save", keep), get("/remove", remove),
  { method: "GET", pattern: `${path}/img`, fn: image },
  // addresses of the earlier maps
  back("/places"), back("/summary"), back("/trains"), back("/transit"),
];
