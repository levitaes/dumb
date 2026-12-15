// web.js — small shared helpers: route patterns, fetching, date formats.

export const toRe = (p) =>
  new RegExp(
    "^" + p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/:([a-zA-Z]+)/g, "([^/]+)") + "/?$"
  );

export async function fetchText(url, opts = {}) {
  const r = await fetch(url, {
    headers: { "user-agent": opts.ua || "dumb-website/1.0 personal feature-phone reader" },
    signal: AbortSignal.timeout(opts.timeout || 12000),
    redirect: "follow",
    ...opts,
  });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.text();
}

export async function fetchBuf(url, opts = {}) {
  const r = await fetch(url, {
    headers: { "user-agent": opts.ua || "dumb-website/1.0 personal feature-phone reader" },
    signal: AbortSignal.timeout(opts.timeout || 15000),
    redirect: "follow",
    ...opts,
  });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return Buffer.from(await r.arrayBuffer());
}

export const qs = (obj) =>
  new URLSearchParams(Object.entries(obj).filter(([, v]) => v != null && v !== ""));

// epoch ms → "11.12, 14:23" in the configured timezone
export function fmtDate(ms, tz) {
  if (!ms) return "";
  try {
    return new Intl.DateTimeFormat("de-DE", {
      timeZone: tz || "Europe/Berlin",
      day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit",
    }).format(new Date(ms));
  } catch {
    return "";
  }
}

// RFC2822 date header → epoch ms (0 if unparseable)
export function parseMailDate(s) {
  if (!s) return 0;
  const t = Date.parse(s);
  return Number.isNaN(t) ? 0 : t;
}

export const cacheAge = (ts) => {
  if (!ts) return "none";
  const age = Math.max(0, Math.floor(Date.now() / 1000 - ts / 1000));
  return age < 60 ? `${age}s` : `${Math.floor(age / 60)}m`;
};
