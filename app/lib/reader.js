// reader.js — shared reading mode: fetch any web page server-side and
// strip it to plain styled text for the 240x320 screen. News articles
// and surfer results both use this; the phone never renders modern
// websites, it renders their words.
import { unescapeEntities, htmlToText } from "./mime.js";

const BROWSER_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const MAX_HTML = 2 * 1024 * 1024;
const MAX_TEXT = 20000;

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

// remove the noise blocks a mail body never has but every webpage does,
// then reuse the mail html->text machinery for the actual stripping.
// for article pages, prefer paragraph extraction: real body text lives in
// <p> blocks while menus and chrome live in spans, links and divs.
export function extractReadable(html) {
  let s = String(html || "");
  s = s.replace(/<!--[\s\S]*?-->/g, " ");
  s = s.replace(/<(script|style|noscript|template)[^>]*>[\s\S]*?<\/\1>/gi, " ");
  s = s.replace(/<(header|footer|nav|aside|form|svg|iframe)[^>]*>[\s\S]*?<\/\1>/gi, " ");

  const article = s.match(/<article[^>]*>([\s\S]*?)<\/article>/i)?.[1];
  const region = article || s;
  const paras = [...region.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/gi)]
    .map((m) => htmlToText(m[1]).trim())
    .filter((t) => t.length > 40); // real paragraphs, not menu crumbs
  if (paras.length >= 3) {
    const text = paras.join("\n\n");
    return { text: text.slice(0, MAX_TEXT), trimmed: text.length > MAX_TEXT };
  }

  const text = htmlToText(s).slice(0, MAX_TEXT);
  return { text, trimmed: htmlToText(s).length > MAX_TEXT };
}

export async function fetchReadable(input) {
  const url = normalizeUrl(input);
  if (!url) throw new Error("not a valid url");
  // wikipedia scrapes trip its tls-fingerprint bot detection from
  // datacenter ips; the action api is the sanctioned path and returns
  // plain text directly
  let u;
  try { u = new URL(url); } catch { throw new Error("not a valid url"); }
  if (/(^|\.)wikipedia\.org$/.test(u.hostname)) return await fetchWikipedia(u);

  let r = await doFetch(url);
  // datacenter ips hit occasional 429 windows (wikipedia, ddg and friends
  // throttle cloud traffic by reputation) - one patient retry usually passes
  if (r.status === 429) {
    await new Promise((res) => setTimeout(res, 5000));
    r = await doFetch(url);
  }
  if (r.status === 429) {
    throw new Error("site is throttling this server - wait a minute and retry");
  }
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const ct = r.headers.get("content-type") || "";
  if (ct && !ct.includes("html") && !ct.includes("xml")) {
    throw new Error("not a web page");
  }
  const html = (await r.text()).slice(0, MAX_HTML);
  const title = unescapeEntities(
    String(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || url)
  ).trim();
  const { text, trimmed } = extractReadable(html);
  let host = "";
  try { host = new URL(r.url).hostname; } catch {}
  return { title, text: text || "(empty page)", trimmed, host, finalUrl: r.url };
}

function doFetch(url) {
  return fetch(url, {
    headers: { "user-agent": BROWSER_UA },
    redirect: "follow",
    signal: AbortSignal.timeout(15000),
  });
}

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
  return {
    title: page.title || title,
    text: full.slice(0, MAX_TEXT),
    trimmed: full.length > MAX_TEXT,
    host: u.hostname,
    finalUrl: u.toString(),
  };
}

// Google News RSS links are opaque ids wrapped in a JS shell page. The
// current (2026) decode: scrape data-n-a-sg + data-n-a-ts from the shell,
// then one batchexecute RPC returns the real publisher url.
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
