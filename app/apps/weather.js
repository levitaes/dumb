// weather.js - Open-Meteo current conditions + next hours.
// No API key needed; cached 15 minutes in memory and on disk so the
// phone gets an instant (possibly stale) page when the API is down.
import { esc } from "../lib/page.js";
import { settings } from "../lib/settings.js";
import { readFileSync, writeFileSync, existsSync } from "node:fs";

export const path = "/weather";
export const meta = { desc: "open-meteo forecast" };

const URL_BASE = "https://api.open-meteo.com/v1/forecast";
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

function render(c, w) {
  const ui = settings.get("ui");
  const cur = w.current;
  let body = `
<div class="body"><span class="temp">${esc(cur.temp ?? "-")}</span>
<span class="desc">${esc(cur.condition ?? "-")}${w.stale ? " | stale" : ""}</span></div>`;
  const rows = [
    ["feels", cur.felt], ["humidity", cur.humidity], ["wind", cur.wind],
    ["dir", cur.dir], ["pressure", cur.pressure], ["rain", cur.precip],
    ["clouds", cur.clouds], ["time", cur.time],
  ];
  for (const [k, v] of rows) {
    if (v != null) body += `<div class="row"><span class="small">${esc(k)}</span><span class="v">${esc(v)}</span></div>`;
  }
  body += `<div class="body small">updated ${esc(w.meta?.updated || "-")}</div>`;
  body += "<div class='body small' style='margin-top:8px'>hourly</div>";
  for (const h of (w.hourly || []).slice(0, 8)) {
    const extra = [h.rain && `rain ${h.rain}`, h.wind && `wind ${h.wind}`].filter(Boolean).join(" | ");
    body += `<div class="row"><b>${esc(h.time || "-")}</b> ${esc(h.temp ?? "-")}
<span class="small">${esc(h.condition || "")}${extra ? " | " + esc(extra) : ""}</span></div>`;
  }
  body += `<div class="body small">open-meteo.com</div>`;

  return c.send({
    title: cur.location || "weather",
    body,
    actions: [["refresh", "/weather/refresh"]],
    css: ".temp{font-size:1.86em;font-weight:bold;}" +
      `.desc{color:${ui.dim};margin-left:8px;}` +
      ".row{display:flex;flex-direction:row;justify-content:space-between;align-items:center;}" +
      `.row .v{color:${ui.fg};}`,
  });
}

export const routes = [
  { method: "GET", pattern: "/weather", fn: async (c) => render(c, await getWeather(false)) },
  { method: "GET", pattern: "/weather/refresh", fn: async (c) => render(c, await getWeather(true)) },
];
