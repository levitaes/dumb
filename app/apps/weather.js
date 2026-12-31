// weather.js - Open-Meteo current conditions + next hours.
// No API key needed; cached 15 minutes in memory and on disk so the
// phone gets an instant (possibly stale) page when the API is down.
import { esc } from "../lib/page.js";
import { settings } from "../lib/settings.js";
import { readFileSync, writeFileSync, existsSync } from "node:fs";

export const path = "/weather";
export const meta = { desc: "open-meteo forecast" };

// the tests point this at a local stand in
const URL_BASE = process.env.WEATHER_API || "https://api.open-meteo.com/v1/forecast";
const TTL = Number(process.env.WEATHER_CACHE_TTL || 900);
const DISK = "/data/weather.json";

const CURRENT_FIELDS = [
  "temperature_2m", "relative_humidity_2m", "apparent_temperature", "precipitation",
  "weather_code", "cloud_cover", "pressure_msl", "wind_speed_10m", "wind_direction_10m",
];
const HOURLY_FIELDS = [
  "temperature_2m", "relative_humidity_2m", "apparent_temperature",
  "precipitation_probability", "precipitation", "weather_code",
  "cloud_cover", "wind_speed_10m",
];

const CODES = {
  0: "Clear", 1: "Mostly clear", 2: "Partly cloudy", 3: "Overcast",
  45: "Fog", 48: "Rime fog", 51: "Light drizzle", 53: "Drizzle", 55: "Heavy drizzle",
  56: "Freezing drizzle", 57: "Freezing drizzle", 61: "Light rain", 63: "Rain",
  65: "Heavy rain", 66: "Freezing rain", 67: "Freezing rain", 71: "Light snow",
  73: "Snow", 75: "Heavy snow", 77: "Snow grains", 80: "Light showers", 81: "Showers",
  82: "Heavy showers", 85: "Snow showers", 86: "Heavy snow showers",
  95: "Thunderstorm", 96: "Thunder hail", 99: "Thunder hail",
};

const cache = { data: null, ts: 0 };

const shortTime = (iso) => (iso ? String(iso).slice(11, 16) : "");
const wx = (code) => CODES[Number(code)] ?? `Code ${code}`;

function cfg() {
  const w = settings.get("weather");
  return {
    location_name: w.location_name || "-",
    latitude: Number(w.latitude),
    longitude: Number(w.longitude),
    timezone: w.timezone || "auto",
    temperature_unit: w.temperature_unit === "fahrenheit" ? "fahrenheit" : "celsius",
  };
}

async function fetchWeather(c) {
  const params = new URLSearchParams({
    latitude: String(c.latitude), longitude: String(c.longitude),
    timezone: c.timezone,
    current: CURRENT_FIELDS.join(","),
    hourly: HOURLY_FIELDS.join(","),
    forecast_hours: "24",
    wind_speed_unit: "kmh",
  });
  if (c.temperature_unit === "fahrenheit") params.set("temperature_unit", "fahrenheit");
  const r = await fetch(`${URL_BASE}?${params}`, {
    signal: AbortSignal.timeout(12000),
    headers: { "user-agent": "dumb-website/1.0" },
  });
  if (!r.ok) throw new Error(`open-meteo: HTTP ${r.status}`);
  return normalize(await r.json(), c);
}

function normalize(raw, c) {
  const cur = raw.current || {};
  const cu = raw.current_units || {};
  const hr = raw.hourly || {};
  const hu = raw.hourly_units || {};
  const v = (val, units, key) => (val == null ? null : `${val}${units?.[key] ?? ""}`);

  const hourly = [];
  const times = hr.time || [];
  for (let i = 0; i < Math.min(12, times.length); i++) {
    const at = (key) => (hr[key] || [])[i];
    hourly.push({
      time: shortTime(times[i]),
      temp: v(at("temperature_2m"), hu, "temperature_2m"),
      felt: v(at("apparent_temperature"), hu, "apparent_temperature"),
      rain: v(at("precipitation_probability"), hu, "precipitation_probability"),
      wind: v(at("wind_speed_10m"), hu, "wind_speed_10m"),
      mm: v(at("precipitation"), hu, "precipitation"),
      humidity: v(at("relative_humidity_2m"), hu, "relative_humidity_2m"),
      clouds: v(at("cloud_cover"), hu, "cloud_cover"),
      code: at("weather_code") ?? null,
      condition: wx(at("weather_code")),
    });
  }

  return {
    current: {
      location: c.location_name,
      time: shortTime(cur.time),
      temp: v(cur.temperature_2m, cu, "temperature_2m"),
      felt: v(cur.apparent_temperature, cu, "apparent_temperature"),
      humidity: v(cur.relative_humidity_2m, cu, "relative_humidity_2m"),
      wind: v(cur.wind_speed_10m, cu, "wind_speed_10m"),
      dir: v(cur.wind_direction_10m, cu, "wind_direction_10m"),
      pressure: v(cur.pressure_msl, cu, "pressure_msl"),
      precip: v(cur.precipitation, cu, "precipitation"),
      clouds: v(cur.cloud_cover, cu, "cloud_cover"),
      code: cur.weather_code ?? null,
      condition: wx(cur.weather_code),
    },
    hourly,
    meta: {
      updated: new Intl.DateTimeFormat("de-DE", {
        timeZone: c.timezone === "auto" ? "Europe/Berlin" : c.timezone,
        day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit",
      }).format(new Date()),
    },
  };
}

async function getWeather(force = false) {
  const c = cfg();
  if (!force && cache.data && Date.now() - cache.ts < TTL) return { ...cache.data, stale: false };
  try {
    const data = await fetchWeather(c);
    cache.data = data;
    cache.ts = Date.now();
    try { writeFileSync(DISK, JSON.stringify(data)); } catch {}
    return { ...data, stale: false };
  } catch (e) {
    if (cache.data) return { ...cache.data, stale: true };
    try {
      if (existsSync(DISK)) {
        const data = JSON.parse(readFileSync(DISK, "utf8"));
        return { ...data, stale: true };
      }
    } catch {}
    throw e;
  }
}

// ---- what is worth orange ----
const SNOW = [71, 73, 75, 77, 85, 86];
const num = (v) => parseFloat(v) || 0;
// likely by chance, or enough water forecast to matter
const wet = (h) => num(h.rain) >= 50 || num(h.mm) >= 0.5;
const kind = (h) => (SNOW.includes(h.code) ? "snow" : "rain");

function outlook(cur, hours) {
  if (num(cur.precip) > 0) return { hot: true, text: `${kind(cur)}ing now, ${cur.precip}` };
  const i = hours.findIndex(wet);
  if (i >= 0) {
    const h = hours[i];
    const chance = h.rain ? ` (${h.rain})` : "";
    return { hot: true, text: `${kind(h)} likely ${i ? `from ${h.time}` : "this hour"}${chance}` };
  }
  const peak = hours.reduce((best, h) => (num(h.rain) > num(best?.rain) ? h : best), null);
  if (num(peak?.rain) >= 20) return { hot: false, text: `slight chance of rain, ${peak.rain} at ${peak.time}` };
  return { hot: false, text: `no rain expected for ${hours.length}h` };
}

function alerts(cur, hours) {
  const out = [];
  const first = (codes, label) => {
    if (codes.includes(cur.code)) return out.push(`${label} now`);
    const h = hours.find((x) => codes.includes(x.code));
    if (h) out.push(`${label} at ${h.time}`);
  };
  first([95, 96, 99], "thunderstorm");
  first([56, 57, 66, 67], "freezing rain");
  first(SNOW, "snow");
  const all = [cur, ...hours].filter((h) => h.temp != null);
  const celsius = all.map((h) => (String(h.temp).includes("F") ? (num(h.temp) - 32) / 1.8 : num(h.temp)));
  if (celsius.some((t) => t <= 0)) out.push("frost");
  if (celsius.some((t) => t >= 30)) out.push("heat");
  if ([cur, ...hours].some((h) => num(h.wind) >= 40)) out.push("strong wind");
  return out;
}

const round = (v) => (v == null ? "-" : `${Math.round(parseFloat(v))}\u00b0`);

function css() {
  const ui = settings.get("ui");
  return `.temp{font-size:1.86em;font-weight:bold;}
.dim{color:${ui.dim};}
.hot{color:${ui.accent};font-weight:bold;}
.line{padding:2px 10px;}
.panel.hot{margin:4px 10px;padding:5px 8px;border-color:${ui.accent};}
table.hours{width:100%;border-collapse:collapse;margin-top:4px;}
.hours td{padding:3px 4px;border-top:1px solid ${ui.line};}
.hours td:first-child{padding-left:10px;}
.hours td:last-child{padding-right:10px;text-align:right;}`;
}

function render(c, w) {
  const cur = w.current;
  const hours = w.hourly || [];
  const rain = outlook(cur, hours);
  const special = alerts(cur, hours);
  const rows = hours.map((h) => {
    const tone = wet(h) ? "hot" : num(h.rain) < 20 ? "dim" : "";
    return `<tr><td>${esc(String(h.time || "-").slice(0, 2))}</td><td><b>${esc(round(h.temp))}</b></td>
<td class="dim small">${esc(h.condition || "")}</td><td class="${tone}">${wet(h) && num(h.mm) ? `<span class="small">${esc(h.mm)}</span> ` : ""}${esc(h.rain ?? "-")}</td></tr>`;
  }).join("");

  const body = `
<div class="line"><span class="temp">${esc(cur.temp ?? "-")}</span> <span class="dim">${esc(cur.condition ?? "-")}${w.stale ? " | stale" : ""}</span></div>
<div class="line small">feels ${esc(cur.felt ?? "-")} | wind ${esc(cur.wind ?? "-")}</div>
<div class="${rain.hot ? "panel hot" : "line dim"}">${esc(rain.text)}</div>
${special.length ? `<div class="panel hot">${esc(special.join(" | "))}</div>` : ""}
<table class="hours">${rows}</table>
<a class="row" href="/weather/nerd"><span class="small">nerd stats</span></a>`;

  return c.send({ title: cur.location || "weather", body, actions: [["refresh", "/weather/refresh"]], css: css() });
}

function renderNerd(c, w) {
  const cur = w.current;
  const now = [
    ["humidity", cur.humidity], ["wind direction", cur.dir], ["pressure", cur.pressure],
    ["precipitation", cur.precip], ["clouds", cur.clouds], ["measured", cur.time], ["updated", w.meta?.updated],
  ].filter(([, v]) => v != null)
    .map(([k, v]) => `<tr><td class="dim">${k}</td><td>${esc(v)}</td></tr>`).join("");
  const hours = (w.hourly || []).map((h) => {
    const more = [
      h.felt && `feels ${h.felt}`, h.mm && `water ${h.mm}`, h.wind && `wind ${h.wind}`,
      h.humidity && `humidity ${h.humidity}`, h.clouds && `clouds ${h.clouds}`,
    ].filter(Boolean).join(" | ");
    return `<div class="line small"><b>${esc(h.time)}</b> ${esc(more)}</div>`;
  }).join("");
  const body = `<table class="hours">${now}</table>
<div class="line">hourly</div>${hours}
<div class="line small">open-meteo.com</div>`;
  return c.send({ title: "nerd stats", body, actions: [["weather", "/weather"]], css: css() });
}

export const routes = [
  { method: "GET", pattern: "/weather", fn: async (c) => render(c, await getWeather(false)) },
  { method: "GET", pattern: "/weather/refresh", fn: async (c) => render(c, await getWeather(true)) },
  { method: "GET", pattern: "/weather/nerd", fn: async (c) => renderNerd(c, await getWeather(false)) },
];
