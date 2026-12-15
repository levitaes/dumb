// server.js — dumb-website entry point.
// A d-pad-native dashboard for the Opera Mini 4 feature phone:
// every page is server-rendered plain HTML, no client-side JS at all.
// One login (session cookie) unlocks every app — no per-app locks.
// Apps are self-contained modules: add a file in apps/, one line here.

import { readFileSync, existsSync } from "node:fs";
import { page, esc, redirect, homeScreen } from "./lib/page.js";
import { settings } from "./lib/settings.js";
import * as auth from "./lib/auth.js";
import * as pairpin from "./lib/pairpin.js";
import { toRe } from "./lib/web.js";

const APPS = [
  { name: "Weather", icon: "weather.png", module: "./apps/weather.js" },
  { name: "Notes", icon: "notes.png", module: "./apps/notes.js" },
  { name: "Maps", icon: "maps.png", module: "./apps/maps.js" },
  { name: "Mail", icon: "gmail.png", module: "./apps/mail.js" },
  { name: "Calendar", icon: "calendar.png", module: "./apps/calendar.js" },
  { name: "Boards", icon: "boards.png", module: "./apps/boards.js" },
  { name: "Mistral", icon: "ai.png", module: "./apps/mistral.js" },
  { name: "News", icon: "news.png", module: "./apps/news.js" },
  { name: "Surfer", icon: "surfer.png", module: "./apps/surfer.js" },
  { name: "Settings", icon: "settings.png", module: "./apps/settingsapp.js" },
];

// load apps; a module that throws (e.g. notes without the dashboard mount)
// degrades to "unavailable" instead of killing the site
const loaded = [];
for (const a of APPS) {
  try {
    const mod = await import(a.module);
    for (const r of mod.routes) if (!r.re) r.re = toRe(r.pattern);
    loaded.push({ ...a, mod });
  } catch (e) {
    console.log(`app "${a.name}" unavailable: ${String(e?.message || e)}`);
    loaded.push({ ...a, mod: null, error: String(e?.message || e) });
  }
}

function enabledApps() {
  const cfg = settings.get("apps");
  const disabled = new Set(cfg.disabled || []);
  let list = loaded.filter((a) => !disabled.has(a.name) && a.mod);
  const order = cfg.order || [];
  if (order.length) {
    const rank = new Map(order.map((n, i) => [n, i]));
    list.sort((a, b) => (rank.get(a.name) ?? 99) - (rank.get(b.name) ?? 99));
  }
  return list;
}

// ---- login ----
// username + password, unchanged from the main dashboard's scheme.
function loginFormHtml(err) {
  return `<form method="post" action="/login" autocomplete="on">
<label for="l-user">username</label><input type="text" id="l-user" name="username" autocomplete="username">
<label for="l-pass">password</label><input type="password" id="l-pass" name="password" autocomplete="current-password">
<input type="submit" value="login">
${err ? `<div class="err">${esc(err)}</div>` : ""}
<div class="small" style="margin-top:10px"><a href="/pin">pair this device with a pin</a></div>
</form>`;
}

async function loginPage(req, method) {
  let err = "";
  if (method === "POST") {
    let fd;
    try { fd = await req.formData(); } catch { fd = new FormData(); }
    const username = String(fd.get("username") || "").trim();
    const password = String(fd.get("password") || "");
    if (auth.loginLocked(username)) {
      err = "too many attempts — wait 5 minutes";
    } else if (auth.verifyLogin(username, password)) {
      auth.clearFails(username);
      const { token, days } = auth.createSession(username);
      return new Response(null, {
        status: 302,
        headers: { Location: "/", "Set-Cookie": auth.cookieHeader(token, days), Connection: "close" },
      });
    }
    auth.recordLoginFail(username);
    err = "invalid username or password";
  }
  return page(null, { title: "login", body: loginFormHtml(err), noTop: true });
}

// ---- pairing pin: 4 digits generated on the server (newpin.sh) —
// the next device that enters it gets a session; then it is consumed.
function pinFormHtml(err) {
  return `<form method="post" action="/pin">
<label>4-digit pairing pin</label><input type="text" name="pin" autocomplete="off">
<input type="submit" value="pair">
${err ? `<div class="err">${esc(err)}</div>` : ""}
<div class="small" style="margin-top:10px"><a href="/login">back to login</a></div>
</form>`;
}

async function pinPage(req, method) {
  let err = "";
  if (method === "POST") {
    let fd;
    try { fd = await req.formData(); } catch { fd = new FormData(); }
    const pin = String(fd.get("pin") || "").replace(/\D/g, "");
    if (auth.loginLocked("pin")) {
      err = "too many attempts — wait 10 minutes";
    } else if (pin.length === 4 && pairpin.check(pin)) {
      auth.clearFails("pin");
      pairpin.consume();
      const { token, days } = auth.createSession(auth.ownerUsername());
      return new Response(null, {
        status: 302,
        headers: { Location: "/", "Set-Cookie": auth.cookieHeader(token, days), Connection: "close" },
      });
    }
    // wrong or expired: same message, no hints
    auth.recordLoginFail("pin", 5, 10);
    err = "pin invalid, used or expired";
  }
  return page(null, { title: "pair", body: pinFormHtml(err), noTop: true });
}

// ---- icons (only used by the optional grid layout) ----
const BLANK_ICON = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=",
  "base64"
);
function serveIcon(path) {
  const name = path.split("/").pop() || "";
  if (!name.includes("..")) {
    const f = `/app/icons/${name}`;
    if (existsSync(f)) {
      return new Response(Bun.file(f), {
        headers: { "Content-Type": "image/png", "Cache-Control": "public, max-age=86400" },
      });
    }
  }
  return new Response(BLANK_ICON, { headers: { "Content-Type": "image/png" } });
}

// ---- context handed to every route handler ----
function makeCtx(req, url, method, user) {
  const c = { req, url, method, user, q: url.searchParams, params: [], _form: null };
  c.form = async () => {
    if (c._form) return c._form;
    try { c._form = await req.formData(); } catch { c._form = new FormData(); }
    return c._form;
  };
  // string field ("" when missing); pass a File-capable getter for uploads
  c.f = async (name) => {
    const fd = await c.form();
    const v = fd.get(name);
    return typeof v === "string" ? v : v == null ? "" : "";
  };
  c.file = async (name) => {
    const fd = await c.form();
    const v = fd.get(name);
    return v && typeof v !== "string" ? Buffer.from(await v.arrayBuffer()) : null;
  };
  c.send = (opts) => page(c, opts);
  c.redirect = redirect;
  return c;
}

function errorPage(c, e) {
  console.log("route error:", e);
  return page(c, {
    title: "error",
    body: `<div class="err">${esc(String(e?.message || e))}</div>`,
    nav: [["apps", "/"]],
  });
}

function notFound(c) {
  return new Response(
    page(c, { title: "404", body: `<div class="body small">page not found</div>`, nav: [["apps", "/"]] }),
    { status: 404 }
  );
}

function homePage(c) {
  const apps = enabledApps().map((a) => ({
    name: a.name,
    desc: a.mod.meta?.desc || "",
    url: a.mod.path || "/",
    icon: a.icon,
  }));
  const { body, css } = homeScreen(c, apps);
  return page(c, { title: "apps", body, css, noTop: true });
}

// ---- dispatch ----
async function handle(req) {
  const url = new URL(req.url);
  const path = url.pathname;
  const method = req.method === "HEAD" ? "GET" : req.method;

  if (path === "/login") return loginPage(req, method);
  if (path === "/pin") return pinPage(req, method);
  if (path === "/logout") {
    auth.destroySession(req);
    return new Response(null, {
      status: 302,
      headers: { Location: "/login", "Set-Cookie": "sid=; Path=/; Secure; HttpOnly; Max-Age=0" },
    });
  }
  if (path.startsWith("/icon/")) return serveIcon(path);

  const user = auth.currentUser(req);
  if (!user) return redirect("/login");

  const c = makeCtx(req, url, method, user);

  if (path === "/" && method === "GET") return homePage(c);

  for (const app of enabledApps()) {
    for (const r of app.mod.routes) {
      const methods = Array.isArray(r.method) ? r.method : [r.method];
      if (!methods.includes(method)) continue;
      const m = path.match(r.re);
      if (!m) continue;
      c.params = m.slice(1);
      try {
        return await r.fn(c);
      } catch (e) {
        return errorPage(c, e);
      }
    }
  }
  return notFound(c);
}

Bun.serve({ port: 3000, fetch: handle });
console.log(`dumb-website on :3000 — apps: ${enabledApps().map((a) => a.name).join(", ")}`);
