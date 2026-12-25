// boards.js - subreddit reader on Redlib's RSS feeds.
// Cached per (sub, sort); posts open a plain detail page; the outbound
// link and reddit comments are one d-pad click away.
import { esc } from "../lib/page.js";
import { settings } from "../lib/settings.js";
import { parseRedditRss } from "../lib/atom.js";
import { fetchText } from "../lib/web.js";

export const path = "/boards";
export const meta = { desc: "subreddit reader" };

const SORTS = ["hot", "new", "top"];
const TTL = Number(process.env.BOARDS_CACHE_TTL || 600);
const REDLIB = (process.env.BOARDS_REDLIB_URL || "https://redlib.hbubli.cc").replace(/\/+$/, "");

const feeds = new Map(); // "sub:sort" -> { ts, sub, sort, entries, error }

const subs = () => (settings.get("boards").subreddits || []).map(String).filter(Boolean);
const lookup = () => new Map(subs().map((s) => [s.toLowerCase(), s]));
const defaultSort = () => {
  const s = settings.get("boards").default_sort;
  return SORTS.includes(s) ? s : "hot";
};

async function getFeed(sub, sort = defaultSort(), force = false) {
  sort = SORTS.includes(sort) ? sort : defaultSort();
  const key = `${sub.toLowerCase()}:${sort}`;
  const cached = feeds.get(key);
  if (cached && !force && Date.now() - cached.ts < TTL) return cached;

  const data = { ts: Date.now(), sub, sort, entries: [], error: "" };
  try {
    // reddit rate-limits its own rss feeds hard, so read via a redlib
    // instance; anything that is not its rss feed is an error
    const xml = await fetchText(`${REDLIB}/r/${encodeURIComponent(sub)}/${sort}/.rss`, {
      ua: "dumb/0.1 personal feature-phone RSS reader", timeout: 15000,
    });
    if (!/<rss[\s>]/i.test(xml)) throw new Error("could not load feed (instance returned no rss)");
    data.entries = parseRedditRss(xml, REDLIB);
  } catch (e) {
    data.error = String(e?.message || e);
    if (cached) { cached.error = data.error; return cached; }
  }
  feeds.set(key, data);
  return data;
}

// find a post across cached sorts first, then fetch missing sorts and
// force-refresh hot as a fallback
async function findPost(sub, postId) {
  for (const sort of SORTS) {
    const cached = feeds.get(`${sub.toLowerCase()}:${sort}`);
    const item = cached?.entries.find((e) => e.id === postId);
    if (item) return [cached, item];
  }
  for (const sort of SORTS) {
    const feed = await getFeed(sub, sort);
    const item = feed.entries.find((e) => e.id === postId);
    if (item) return [feed, item];
  }
  const feed = await getFeed(sub, "hot", true);
  return [feed, feed.entries.find((e) => e.id === postId)];
}

const fmtPublished = (iso) => {
  if (!iso) return "";
  try {
    return new Intl.DateTimeFormat("de-DE", {
      timeZone: "Europe/Berlin", day: "2-digit", month: "2-digit",
      hour: "2-digit", minute: "2-digit",
    }).format(new Date(iso));
  } catch {
    return iso.slice(0, 16);
  }
};

const kindOf = (e) =>
  e.is_video ? "video" : e.image_url ? "img" : e.text ? "text" : "link";

export const routes = [
  {
    method: "GET",
    pattern: "/boards",
    fn: (c) => {
      let body = "";
      for (const s of subs()) {
        body += `<a class="row" href="/boards/${encodeURIComponent(s)}"><b>r/${esc(s)}</b>
<span class="small">rss feed</span></a>`;
      }
      if (!body) body = `<div class="body small">no subreddits - add some under settings -> boards</div>`;
      return c.send({ title: "boards", body, nav: [["apps", "/"]] });
    },
  },
  {
    method: "GET",
    pattern: "/boards/:sub",
    fn: async (c) => {
      const canonical = lookup().get(c.params[0].toLowerCase());
      if (!canonical) return c.redirect("/boards");
      const sort = SORTS.includes(c.q.get("sort")) ? c.q.get("sort") : defaultSort();
      const force = c.q.get("refresh") === "1";
      const feed = await getFeed(canonical, sort, force);

      let body = `<div class="body small">${
        SORTS.map((s) => (s === sort ? `<b>${s}</b>` : `<a href="/boards/${encodeURIComponent(canonical)}?sort=${s}">${s}</a>`)).join(" | ")
      } | <a href="/boards/${encodeURIComponent(canonical)}?sort=${sort}&amp;refresh=1">refresh</a></div>`;
      if (feed.error) body += `<div class="err">${esc(feed.error)}</div>`;
      if (!feed.entries.length && !feed.error) body += `<div class="body small">no posts</div>`;

      for (const e of feed.entries.slice(0, 20)) {
        const thumb = e.thumb_url
          ? `<img class="thumb" src="${esc(e.thumb_url)}" alt="">`
          : "";
        body += `<a class="row" href="/boards/${encodeURIComponent(canonical)}/${encodeURIComponent(e.id)}">
${thumb}<b>${esc(e.title)}</b>
<span class="small">${esc(kindOf(e))} | ${esc(fmtPublished(e.published))}${e.author ? " | u/" + esc(e.author) : ""}</span></a>`;
      }
      return c.send({
        title: `r/${canonical}`,
        body,
        nav: [["apps", "/"], ["boards", "/boards"]],
        css: ".thumb{float:left;width:50px;height:50px;margin:0 6px 3px 0;border:0;}",
      });
    },
  },
  {
    method: "GET",
    pattern: "/boards/:sub/:post",
    fn: async (c) => {
      const canonical = lookup().get(c.params[0].toLowerCase());
      if (!canonical) return c.redirect("/boards");
      const [_feed, item] = await findPost(canonical, c.params[1]);
      if (!item) {
        return c.send({
          title: "missing",
          body: `<div class="body small">post not found in cached feed.</div>`,
          nav: [["apps", "/"], ["back", `/boards/${encodeURIComponent(canonical)}`]],
        });
      }
      let body = `<div class="body"><b>${esc(item.title)}</b></div>
<div class="body small">${esc(fmtPublished(item.published))}${item.author ? " | u/" + esc(item.author) : ""}</div>`;
      if (item.image_url) {
        body += `<img class="photo" src="${esc(item.image_url)}" alt="">`;
      } else if (item.thumb_url) {
        body += `<img class="photo" src="${esc(item.thumb_url)}" alt="">
<div class="body small">preview only - video or external media skipped.</div>`;
      }
      if (item.text) body += `<div class="panel"><pre>${esc(item.text)}</pre></div>`;
      if (item.outbound && !item.image_url) {
        body += `<div class="body"><a href="${esc(item.outbound)}">open link</a></div>`;
      }
      if (item.link) {
        body += `<div class="body"><a href="${esc(item.link)}">reddit comments</a></div>`;
      }
      return c.send({
        title: `r/${canonical}`,
        body,
        nav: [["apps", "/"], ["back", `/boards/${encodeURIComponent(canonical)}`]],
      });
    },
  },
];
