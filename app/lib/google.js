// google.js: OAuth2 refresh-token flow + Google Calendar REST calls,
// hand-rolled (the python version used google-api-python-client; the
// REST endpoints behind it are simple enough to call directly).

let cached = { token: "", expires: 0 };

// the tests point this at a local stand in
const FAKE = process.env.GOOGLE_API;

export async function accessToken() {
  if (cached.token && Date.now() < cached.expires - 60000) return cached.token;
  const body = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID || "",
    client_secret: process.env.GOOGLE_CLIENT_SECRET || "",
    refresh_token: process.env.GOOGLE_REFRESH_TOKEN || "",
    grant_type: "refresh_token",
  });
  const r = await fetch(FAKE ? `${FAKE}/token` : "https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body,
    signal: AbortSignal.timeout(10000),
  });
  const j = await r.json().catch(() => ({}));
  if (!j.access_token) {
    throw new Error("token refresh failed: " + (j.error_description || j.error || `HTTP ${r.status}`));
  }
  cached = { token: j.access_token, expires: Date.now() + (j.expires_in || 3600) * 1000 };
  return cached.token;
}

export function calendarId() {
  return process.env.GOOGLE_CALENDAR_ID || "primary";
}

export async function gcal(path, params) {
  const at = await accessToken();
  const url = new URL(
    `${FAKE || "https://www.googleapis.com"}/calendar/v3/calendars/${encodeURIComponent(calendarId())}${path}`
  );
  for (const [k, v] of Object.entries(params || {})) url.searchParams.set(k, v);
  const r = await fetch(url, {
    headers: { authorization: `Bearer ${at}` },
    signal: AbortSignal.timeout(10000),
  });
  if (!r.ok) throw new Error(`calendar api: HTTP ${r.status}`);
  return r.json();
}

// UTC instant of local midnight for a YYYY-MM-DD in a given IANA timezone
// (containers run UTC; this keeps "today" correct for Europe/Berlin etc.)
export function localMidnight(ymd, tz) {
  for (let off = -14; off <= 14; off++) {
    const sign = off < 0 ? "-" : "+";
    const abs = String(Math.abs(off)).padStart(2, "0");
    let d;
    try {
      d = new Date(`${ymd}T00:00:00${sign}${abs}:00`);
    } catch {
      continue;
    }
    const fmt = new Intl.DateTimeFormat("en-GB", {
      timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", hour12: false,
    });
    const parts = {};
    for (const p of fmt.formatToParts(d)) parts[p.type] = p.value;
    if (parts.year === ymd.slice(0, 4) && parts.month === ymd.slice(5, 7) &&
        parts.day === ymd.slice(8, 10) && parts.hour === "00" && parts.minute === "00") {
      return d;
    }
  }
  return new Date(`${ymd}T00:00:00Z`);
}
