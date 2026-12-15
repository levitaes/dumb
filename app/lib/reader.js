// reader.js — shared reading mode, now with MiniOS's approach
// (github.com/codefl0w/MiniOS): fetch any page server-side, extract the
// article with readability scoring, fall back to r.jina.ai for
// js-rendered or challenge-protected pages (html flavor first, then
// markdown), and hand the apps a sanitized structured html plus a
// plain text version. Wikipedia keeps its sanctioned api path, google
// news links keep their decoder. Articles are cached in memory.
import { extractFromHtml, extractFromMarkdown } from "./readability.js";
import { esc } from "./page.js";

const BROWSER_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const MAX_HTML = 2 * 1024 * 1024;
const TTL = Number(process.env.READER_CACHE_TTL || 1800) * 1000;
const CACHE_CAP = 50;
const MIN_TEXT = 100; // a real article has at least this much text
const JINA_KEY = process.env.JINA_API_KEY || "";

const cache = new Map(); // url -> { ts, result }
const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
const hostOf = (u) => { try { return new URL(u).hostname; } catch { return ""; } };
const textLen = (t) => String(t || "").replace(/\s+/g, " ").trim().length;

export function normalizeUrl(input) {
  let s = String(input || "").trim();
  if (!s) return null;
  if (!/^https?:\/\//i.test(s)) s = `https://${s}`;
  try {
    const u = new URL(s);
    if (!/^https?:$/.test(u.protocol)) return null;
    return u.toString();
  } catch {
    return null;
  }
}

function doFetch(url) {
  return fetch(url, {
    headers: { "user-agent": BROWSER_UA },
    redirect: "follow",
    signal: AbortSignal.timeout(15000),
  });
}

// direct fetch + readability; throws the same friendly errors as before
async function fetchDirect(url) {
  let r = await doFetch(url);
  // datacenter ips hit occasional 429 windows — one patient retry passes
  if (r.status === 429) {
    await sleep(5000);
    r = await doFetch(url);
  }
  if (r.status === 429) throw new Error("site is throttling this server - wait a minute and retry");
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const ct = r.headers.get("content-type") || "";
  if (ct && !ct.includes("html") && !ct.includes("xml")) throw new Error("not a web page");
  const html = (await r.text()).slice(0, MAX_HTML);
  const out = extractFromHtml(html, r.url);
  return { ...out, finalUrl: r.url, host: hostOf(r.url) };
}

async function jina(url, asHtml) {
  const headers = { "user-agent": "Mozilla/5.0" };
  if (JINA_KEY) headers.Authorization = `Bearer ${JINA_KEY}`;
  if (asHtml) headers["X-Return-Format"] = "html";
  const r = await fetch(`https://r.jina.ai/${url}`, {
    headers,
    redirect: "follow",
    signal: AbortSignal.timeout(20000),
  });
  if (!r.ok) throw new Error(`jina HTTP ${r.status}`);
  return r.text();
}

// MiniOS's two-step jina fallback: html output through the same
// readability pipeline, markdown output through the markdown serializer
async function fetchViaJina(url) {
  try {
    const html = await jina(url, true);
    if (html && !/just a moment/i.test(html)) {
      const out = extractFromHtml(html, url);
      if (textLen(out.text) >= MIN_TEXT) {
        return { ...out, finalUrl: url, host: hostOf(url), engine: "jina html" };
      }
    }
  } catch {}

  const md = await jina(url, false);
  let title = "";
  const tm = /^Title:\s*(.+)$/m.exec(md);
  if (tm) title = tm[1].trim();
  const body = md.includes("Markdown Content:") ? md.split("Markdown Content:")[1] : md;
  const out = extractFromMarkdown(body, url);
  if (textLen(out.text) < 50) throw new Error("jina returned nothing readable");
  return { ...out, title: title || out.title || "", finalUrl: url, host: hostOf(url), engine: "jina" };
}

// wikipedia scrapes trip its tls-fingerprint bot detection from
// datacenter ips; the action api is the sanctioned path and returns
// plain text directly
async function fetchWikipedia(u) {
  const title = decodeURIComponent(u.pathname.split("/wiki/")[1] || "");
  if (!title) throw new Error("not a wikipedia article");
  const lang = u.hostname.split(".")[0];
  const api =
    `https://${lang}.wikipedia.org/w/api.php?action=query&format=json&prop=extracts` +
    `&explaintext&redirects=1&titles=${encodeURIComponent(title)}`;
  const r = await fetch(api, {
    headers: { "user-agent": "dumb-website/1.0 (personal reading mode)" },
    signal: AbortSignal.timeout(15000),
  });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const j = await r.json().catch(() => ({}));
  const page = Object.values(j.query?.pages || {})[0];
  const full = String(page?.extract || "");
  if (!full) throw new Error("no article text");
  const paras = full.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
  // same output cap as the serializer: a phone page stays a phone page
  let html = "";
  for (const p of paras) {
    const piece = `<p>${esc(p)}</p>`;
    if (html.length + piece.length > 15000) break;
    html += piece;
  }
  return {
    title: page.title || title,
    text: full.slice(0, 20000),
    html,
    trimmed: full.length > 20000,
    host: u.hostname,
    finalUrl: u.toString(),
    engine: "wikipedia",
  };
}

export async function fetchReadable(input) {
  const url = normalizeUrl(input);
  if (!url) throw new Error("not a valid url");
  let u;
  try { u = new URL(url); } catch { throw new Error("not a valid url"); }
  if (/(^|\.)wikipedia\.org$/.test(u.hostname)) return await fetchWikipedia(u);

  const hit = cache.get(url);
  if (hit && Date.now() - hit.ts < TTL) return hit.result;

  let result = null;
  let lastErr = "";
  try {
    result = await fetchDirect(url);
    result.engine = "readability";
  } catch (e) {
    lastErr = String(e?.message || e);
  }

  // thin or empty extraction usually means js-rendered or protected —
  // the same signal MiniOS uses to call jina
  if (!result || textLen(result.text) < MIN_TEXT) {
    try {
      result = await fetchViaJina(url);
    } catch (e) {
      const msg = String(e?.message || e);
      if (!result) lastErr = lastErr ? `${lastErr} | ${msg}` : msg;
    }
  }

  if (!result || (!result.text && !result.html)) {
    throw new Error(lastErr || "article fetch failed");
  }

  const wrapped = {
    title: result.title || u.hostname,
    text: result.text || "",
    html: result.html || "",
    trimmed: !!result.trimmed,
    host: result.host || u.hostname,
    finalUrl: result.finalUrl || url,
    engine: result.engine || "",
  };
  cache.set(url, { ts: Date.now(), result: wrapped });
  if (cache.size > CACHE_CAP) cache.delete(cache.keys().next().value);
  return wrapped;
}

// google news rss links are opaque ids wrapped in a JS shell page. the
// current (2026) decode: scrape data-n-a-sg + data-n-a-ts from the shell,
// then one batchexecute rpc returns the real publisher url.
export async function resolveGoogleNews(url) {
  if (!String(url).includes("news.google.com")) return url;
  try {
    const r = await fetch(url, {
      redirect: "follow",
      headers: { "user-agent": BROWSER_UA },
      signal: AbortSignal.timeout(10000),
    });
    if (r.ok && !r.url.includes("news.google.com")) return r.url;
  } catch {}
  return await decodeGoogleNews(url);
}

async function decodeGoogleNews(url) {
  const id = decodeURIComponent(String(url).split("/articles/")[1] || "").split(/[?&#]/)[0];
  if (!id) throw new Error("unreadable news link");

  // 1. the shell page carries the per-article signature + timestamp
  const shell = await fetch(url, {
    redirect: "follow",
    headers: { "user-agent": BROWSER_UA },
    signal: AbortSignal.timeout(10000),
  });
  const html = await shell.text();
  const sg = html.match(/data-n-a-sg="([^"]+)"/)?.[1];
  const ts = html.match(/data-n-a-ts="([^"]+)"/)?.[1];
  if (!sg || !ts) throw new Error("unreadable news link");

  // 2. one batchexecute rpc with id + ts + signature
  const ctx = [
    ["X", "X", ["X", "X"], null, null, 1, 1, "US:en", null, 1, null, null, null, null, null, 0, 1],
    "X", "X", 1, [1, 1, 1], 1, 1, null, 0, 0, null, 0,
  ];
  const inner = JSON.stringify(["garturlreq", ctx, id, Number(ts), sg]);
  const payload = "f.req=" + encodeURIComponent(
    JSON.stringify([[["Fbv4je", inner, null, "generic"]]])
  );
  const r = await fetch("https://news.google.com/_/DotsSplashUi/data/batchexecute", {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded;charset=UTF-8",
      "user-agent": BROWSER_UA,
    },
    body: payload,
    signal: AbortSignal.timeout(10000),
  });
  const body = await r.text();
  // the payload row embeds ["garturlres","https://..."] as escaped json
  const m = body.match(/garturlres[^h]*(https?:\/\/[^"\\ ]+)/);
  if (!m) throw new Error("unreadable news link");
  return m[1].replace(/\\u003d/g, "=").replace(/\\u0026/g, "&");
}
