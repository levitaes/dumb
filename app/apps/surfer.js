// surfer.js: search the web from a 2008 phone: duckduckgo's lite
// endpoint for results, reading mode for everything else. one input,
// two behaviors: a query searches, a link opens readable. tapping a
// result reads the page inside the app, the phone never renders modern
// websites, it renders their words.
// past queries are saved (last 20) so repeat searches are one tap.
import { t9Button, t9Open } from "../lib/t9/editor.js";
import { readFileSync, writeFileSync } from "node:fs";
import { esc } from "../lib/page.js";
import { fetchText } from "../lib/web.js";
import { fetchReadable, normalizeUrl } from "../lib/reader.js";
import { settings } from "../lib/settings.js";
import { unescapeEntities } from "../lib/mime.js";

export const path = "/surfer";
export const meta = { desc: "search and read the web" };

const TTL = 3600; // generous: fewer outbound hits, fewer throttle windows
const LIMIT = 12;
const HISTORY_FILE = "/data/surfer.json";
const HISTORY_CAP = 20;

const searches = new Map(); // query -> { ts, results: [{title, url, host}] }

function loadHistory() {
  try {
    return JSON.parse(readFileSync(HISTORY_FILE, "utf8")).queries || [];
  } catch {
    return [];
  }
}

function clearHistory() {
  try {
    writeFileSync(HISTORY_FILE, JSON.stringify({ queries: [] }));
  } catch {}
}

function saveQuery(q) {
  const list = loadHistory().filter((x) => x.toLowerCase() !== q.toLowerCase());
  list.unshift(q);
  try {
    writeFileSync(HISTORY_FILE, JSON.stringify({ queries: list.slice(0, HISTORY_CAP) }));
  } catch {}
}

// a link if it looks like one and has no spaces: "example.org", "x.de/a"
const looksLikeUrl = (s) =>
  !/\s/.test(s) &&
  (/^https?:\/\//i.test(s) || /^[\w-]+(\.[\w-]+)+(\/\S*)?$/i.test(s));

// duckduckgo result links are redirects: /l/?uddg=<encoded real url>
function realUrl(href) {
  try {
    const u = new URL(href, "https://duckduckgo.com");
    const uddg = u.searchParams.get("uddg");
    return uddg ? decodeURIComponent(uddg) : u.toString();
  } catch {
    return href;
  }
}

function parseLite(html) {
  const results = [];
  const seen = new Set();
  // ddg lite: anchors with class result-link; fall back to any anchor
  // whose href carries an uddg redirect
  const anchors = [
    ...html.matchAll(/<a[^>]*class="result-link"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi),
    ...html.matchAll(/<a[^>]*href="([^"]*uddg=[^"]+)"[^>]*>([\s\S]*?)<\/a>/gi),
  ];
  for (const m of anchors) {
    const url = realUrl(unescapeEntities(m[1]));
    const title = unescapeEntities(String(m[2]).replace(/<[^>]+>/g, "")).trim();
    if (!title || !/^https?:\/\//i.test(url)) continue;
    if (seen.has(url)) continue;
    seen.add(url);
    let host = "";
    try { host = new URL(url).hostname.replace(/^www\./, ""); } catch {}
    results.push({ title, url, host });
    if (results.length >= LIMIT) break;
  }
  return results;
}

async function search(query) {
  const cached = searches.get(query);
  if (cached && Date.now() - cached.ts < TTL) return cached;
  const data = { ts: Date.now(), results: [], error: "" };
  try {
    const html = await fetchText(
      `https://lite.duckduckgo.com/lite/?q=${encodeURIComponent(query)}`,
      { timeout: 15000, ua: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36" }
    );
    data.results = parseLite(html);
    // ddg answers throttling with an empty challenge page (202) or a 429
    if (!data.results.length) {
      data.error = "duckduckgo throttled this server - try again in a minute";
    }
  } catch (e) {
    const msg = String(e?.message || e);
    data.error = msg.includes("429")
      ? "duckduckgo rate limited this server - try again in a minute"
      : msg;
    if (cached) { cached.error = data.error; return cached; }
  }
  searches.set(query, data);
  return searches.get(query);
}

const searchForm = (value = "") => `
<form method="get" action="/surfer/go">
<input type="text" name="query" value="${esc(value)}">
${t9Button()} <input type="submit" value="search">
</form>`;

export const routes = [
  {
    method: "GET",
    pattern: "/surfer",
    fn: (c) => {
      let body = searchForm();
      const history = loadHistory();
      if (history.length) {
        body += `<div class="body small">past searches</div>`;
        for (const q of history) {
          body += `<a class="row" href="/surfer/go?query=${encodeURIComponent(q)}">
<b>${esc(q)}</b></a>`;
        }
        body += `<div class="aline"><a href="/surfer/clear">delete</a></div>`;
      } else {
        body += `<div class="body small">a query searches, a link opens readable</div>`;
      }
      return c.send({ title: "surfer", body });
    },
  },
  {
    // wipe the saved searches
    method: "GET",
    pattern: "/surfer/clear",
    fn: (c) => {
      clearHistory();
      return c.redirect("/surfer");
    },
  },
  {
    method: "GET",
    pattern: "/surfer/go",
    fn: async (c) => {
      const query = (c.q.get("query") || "").trim();
      if (c.q.has("tt9")) return t9Open(c, { to: "/surfer/go", field: "query", back: "/surfer", draft: query, method: "get", label: "search" });
      if (!query) return c.redirect("/surfer");
      if (looksLikeUrl(query)) return c.redirect(`/surfer/read?url=${encodeURIComponent(query)}`);
      saveQuery(query);
      const s = await search(query);
      let body = searchForm(query);
      if (s.error) body += `<div class="err">${esc(s.error)}</div>`;
      if (!s.results.length && !s.error) body += `<div class="body small">no results</div>`;
      s.results.forEach((r, i) => {
        body += `<a class="row" href="/surfer/read?url=${encodeURIComponent(r.url)}">
<b>${esc(r.title)}</b>
<span class="small">${esc(r.host)}</span></a>`;
      });
      return c.send({ title: "surfer", body });
    },
  },
  {
    // reading mode: structured article html on the site chrome,
    // headings, paragraphs, lists, quotes, links and images survive,
    // ads and cookie banners don't. plain phone styling, no client js.
    method: "GET",
    pattern: "/surfer/read",
    fn: async (c) => {
      const input = (c.q.get("url") || "").trim();
      const url = normalizeUrl(input);
      if (!url) return c.redirect("/surfer");
      let page;
      try {
        page = await fetchReadable(url);
      } catch (e) {
        return c.send({
          title: "read",
          body: `<div class="err">${esc(String(e?.message || e))}</div>`,
          // the phone's own browser may get a page this server is refused
          actions: [["surfer", "/surfer"], ["open raw", url]],
        });
      }
      const t = settings.get("ui");
      const css = `
.rdr{padding:0 10px;}
.rdr p{margin:7px 0;}
.rdr h3,.rdr h4,.rdr h5{margin:10px 0 2px;}
.rdr ul,.rdr ol{margin:7px 0;padding-left:20px;}
.rdr li{margin:2px 0;}
.rdr blockquote{margin:7px 0 0 10px;padding-left:8px;border-left:2px solid ${t.line};}
.rdr pre{margin:7px 0;}`;
      const body = `
<div class="body"><b>${esc(page.title)}</b></div>
<div class="body small">${esc(page.host)}${page.engine ? " | " + esc(page.engine) : ""}</div>
<div class="rdr">${page.html}</div>
${page.trimmed ? `<div class="body small">(trimmed)</div>` : ""}`;
      return c.send({
        title: "read",
        body,
        css,
        actions: [["open raw", page.finalUrl]],
      });
    },
  },
];
