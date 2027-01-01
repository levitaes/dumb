// boards.js - subreddit reader on Redlib's RSS feeds.
// Cached per (sub, sort); posts open a plain detail page; the outbound
// link, the top comments and the original post are one d-pad click away.
import { esc } from "../lib/page.js";
import { settings } from "../lib/settings.js";
import { parseRedditRss } from "../lib/atom.js";
import { parseComments } from "../lib/redlib.js";
import { fetchText, fetchBuf } from "../lib/web.js";
import { configured as discord, listChats, findChat, send } from "../lib/discord.js";

export const path = "/boards";
export const meta = { desc: "subreddit reader" };

const SORTS = ["hot", "new", "top"];
const TTL = Number(process.env.BOARDS_CACHE_TTL || 60);
const FEED_CACHE_MAX = 8;
const DEFAULT_REDLIB = "https://redlib.hbubli.cc";

const feeds = new Map(); // "sub:sort" -> { ts, sub, sort, entries, error }
let activeInstance = "";

function instance() {
  const configured = String(settings.get("boards").instance ?? "").trim();
  const env = String(process.env.BOARDS_REDLIB_URL || "").trim();
  let base = configured || env || DEFAULT_REDLIB;
  try {
    const u = new URL(base);
    if (!/^https?:$/.test(u.protocol)) base = DEFAULT_REDLIB;
  } catch {
    base = DEFAULT_REDLIB;
  }
  base = base.replace(/\/+$/, "");
  if (base !== activeInstance) {
    activeInstance = base;
    feeds.clear();
  }
  return base;
}

function hostOf(base) {
  try { return new URL(base).hostname.toLowerCase(); } catch { return ""; }
}

const subs = () => (settings.get("boards").subreddits || []).map(String).filter(Boolean);
const lookup = () => new Map(subs().map((s) => [s.toLowerCase(), s]));
const defaultSort = () => {
  const s = settings.get("boards").default_sort;
  return SORTS.includes(s) ? s : "hot";
};

async function getFeed(sub, sort = defaultSort(), force = false) {
  sort = SORTS.includes(sort) ? sort : defaultSort();
  const base = instance();
  const key = `${sub.toLowerCase()}:${sort}`;
  const cached = feeds.get(key);
  if (cached && !force && Date.now() - cached.ts < TTL) return cached;

  const data = { ts: Date.now(), sub, sort, entries: [], error: "" };
  try {
    // reddit rate-limits its own rss feeds hard, so read via a redlib
    // instance; anything that is not its rss feed is an error
    const xml = await fetchText(`${base}/r/${encodeURIComponent(sub)}/${sort}/.rss`, {
      ua: "dumb/0.1 personal feature-phone RSS reader", timeout: 15000,
    });
    if (!/<rss[\s>]/i.test(xml)) throw new Error("could not load feed (instance returned no rss)");
    data.entries = parseRedditRss(xml, base);
  } catch (e) {
    data.error = String(e?.message || e);
    if (cached) { cached.error = data.error; return cached; }
  }
  feeds.set(key, data);
  while (feeds.size > FEED_CACHE_MAX) feeds.delete(feeds.keys().next().value);
  return data;
}

// find a post across cached sorts first, then fetch missing sorts and
// force-refresh hot as a fallback
async function findPost(sub, postId) {
  instance(); // clear cached feeds when the instance changes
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

// reddit's own comment pages refuse servers, the redlib page has the same tree
async function getComments(link) {
  const html = await fetchText(`${instance()}${new URL(link).pathname}?sort=top`, {
    ua: "dumb/0.1 personal feature-phone RSS reader", timeout: 15000,
  });
  return parseComments(html);
}

const commentHtml = (m) =>
  `<div class="small">u/${esc(m.author)}${m.score ? " | " + esc(m.score) : ""}</div><div class="ctext">${esc(m.text)}</div>`;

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

function sniffMime(buf) {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (buf.length >= 4 && buf.subarray(0, 4).toString("latin1") === "RIFF" &&
      buf.length >= 12 && buf.subarray(8, 12).toString("latin1") === "WEBP") return "image/webp";
  if (buf.length >= 6 && buf.subarray(0, 6).toString("latin1").startsWith("GIF8")) return "image/gif";
  return "";
}

function imgFile(url) {
  try {
    const u = new URL(url);
    const host = u.hostname.toLowerCase();
    if (host === hostOf(instance()) && u.pathname.startsWith("/img/")) return u.pathname.slice(5);
    if (host === "i.redd.it" && /^\/[^/]+$/.test(u.pathname)) return u.pathname.slice(1);
  } catch {}
  return "";
}

// video and link previews have long addresses, they get a short name here so they
// are shrunk like the rest. only addresses on the redlib instance are taken
const previews = new Map();
function previewFile(url) {
  try {
    const u = new URL(url);
    if (u.hostname.toLowerCase() !== hostOf(instance()) || !u.pathname.startsWith("/preview/")) return "";
  } catch { return ""; }
  const name = `p${Bun.hash(url).toString(36)}.jpg`;
  previews.set(name, url);
  while (previews.size > 300) previews.delete(previews.keys().next().value);
  return name;
}

function proxyImg(url, size) {
  const file = imgFile(url) || previewFile(url);
  return file && /^[A-Za-z0-9_-]+\.(jpe?g|png|gif|webp)$/i.test(file)
    ? `/boards/img/${size}/${encodeURIComponent(file)}?w=220`
    : url;
}

async function fetchImage(file) {
  const base = instance();
  if (previews.has(file)) return fetchBuf(previews.get(file), { timeout: 12000 });
  let lastErr;
  for (const url of [`${base}/img/${encodeURIComponent(file)}`, `https://i.redd.it/${encodeURIComponent(file)}`]) {
    try { return await fetchBuf(url, { timeout: 12000 }); } catch (e) { lastErr = e; }
  }
  throw lastErr;
}

async function getImage(file, size) {
  const src = await fetchImage(file);
  if (src.length > 15 * 1024 * 1024) throw new Error("image too large");
  const mime = sniffMime(src);
  if (!mime) throw new Error("not an image");

  let buf;
  if (size === "thumb") {
    buf = Buffer.from(await new Bun.Image(src)
      .resize(64, 64, { fit: "fill" }).jpeg({ quality: 50 }).bytes());
  } else {
    const img = new Bun.Image(src);
    const meta = await img.metadata();
    // no wider than the phone, or the page needs the cursor to be read
    const enc = meta.width > 220 || meta.height > 640
      ? img.resize(220, 640, { fit: "inside" }).jpeg({ quality: 55 })
      : img.jpeg({ quality: 55 });
    buf = Buffer.from(await enc.bytes());
  }
  return { buf, mime: "image/jpeg" };
}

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
          ? `<img class="thumb" src="${esc(proxyImg(e.thumb_url, "thumb"))}" width="50" height="50" alt="">`
          : "";
        body += `<a class="row postrow" href="/boards/${encodeURIComponent(canonical)}/${encodeURIComponent(e.id)}">
${thumb}<span class="posttext"><b>${esc(e.title)}</b>
<span class="small">${esc(kindOf(e))} | ${esc(fmtPublished(e.published))}${e.author ? " | u/" + esc(e.author) : ""}</span></span></a>`;
      }
      return c.send({
        title: `r/${canonical}`,
        body,
        nav: [["apps", "/"], ["boards", "/boards"]],
        css: ".thumb{float:left;width:50px;height:50px;margin:0 6px 3px 0;border:0;}.postrow{flex-direction:row;justify-content:flex-start;}.posttext{display:block;flex:1;min-width:0;}",
      });
    },
  },
  {
    method: "GET",
    pattern: "/boards/img/:size/:file",
    fn: async (c) => {
      const size = c.params[0] === "thumb" ? "thumb" : "full";
      const file = c.params[1];
      if (!/^[A-Za-z0-9_-]+\.(jpe?g|png|gif|webp)$/i.test(file)) {
        return new Response("not found", { status: 404 });
      }
      let img;
      try {
        img = await getImage(file, size);
      } catch {
        return new Response("image unavailable", { status: 502 });
      }
      return new Response(img.buf, {
        headers: {
          "Content-Type": img.mime,
          "Content-Length": String(img.buf.length),
          "Cache-Control": "private, max-age=86400",
        },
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
        body += `<img class="photo" src="${esc(proxyImg(item.image_url, "full"))}" alt="">`;
      } else if (item.thumb_url) {
        body += `<img class="photo" src="${esc(proxyImg(item.thumb_url, "full"))}" alt="">
<div class="body small">preview only - video or external media skipped.</div>`;
      }
      // not a pre: opera mini does not wrap those. hard spaces would not wrap either
      if (item.text) body += `<div class="panel ptext">${esc(item.text.replace(/\u00a0/g, " "))}</div>`;
      if (item.outbound && !item.image_url) {
        body += `<div class="body"><a href="${esc(item.outbound)}">open link</a></div>`;
      }
      if (item.link) {
        const comments = `/boards/${encodeURIComponent(canonical)}/${encodeURIComponent(item.id)}/comments`;
        body += `<div class="body"><a class="btn" href="${esc(comments)}">show comments</a> <a class="btn" href="${esc(item.link)}">original post</a>${discord ? ` <a class="btn" href="/boards/${encodeURIComponent(canonical)}/${encodeURIComponent(item.id)}/share">share</a>` : ""}</div>`;
      }
      return c.send({
        title: `r/${canonical}`,
        body,
        nav: [["apps", "/"], ["back", `/boards/${encodeURIComponent(canonical)}`]],
        css: ".ptext{white-space:pre-wrap;word-wrap:break-word;}",
      });
    },
  },
  {
    method: ["GET", "POST"],
    pattern: "/boards/:sub/:post/share",
    fn: async (c) => {
      const canonical = lookup().get(c.params[0].toLowerCase());
      if (!canonical || !discord) return c.redirect("/boards");
      const [_feed, item] = await findPost(canonical, c.params[1]);
      if (!item?.link) return c.redirect(`/boards/${encodeURIComponent(canonical)}`);
      const post = `/boards/${encodeURIComponent(canonical)}/${encodeURIComponent(item.id)}`;
      if (c.method === "POST") {
        const ch = await findChat(await c.f("channel"));
        if (!ch) return c.redirect(`${post}/share`);
        await send(ch.id, item.link);
        // a redirect, so reloading the page does not send it twice
        return c.redirect(`${post}/share?sent=${ch.id}`);
      }
      const chats = await listChats();
      const sent = chats.find((ch) => ch.id === c.q.get("sent"));
      let body = `<div class="body"><b>${esc(item.title)}</b></div>`;
      if (sent) {
        body += `<div class="body small">sent to ${esc(sent.name)}</div>`;
      } else {
        if (!chats.length) body += `<div class="body small">no chats yet</div>`;
        for (const ch of chats) {
          body += `<form method="post" action="${esc(post)}/share"><input type="hidden" name="channel" value="${esc(ch.id)}"><input type="submit" value="${esc(ch.name)}"></form>`;
        }
      }
      return c.send({
        title: "share",
        body,
        actions: sent ? [["post", post], ["chat", `/discord/${sent.id}#end`]] : [["post", post]],
      });
    },
  },
  {
    method: "GET",
    pattern: "/boards/:sub/:post/comments",
    fn: async (c) => {
      const canonical = lookup().get(c.params[0].toLowerCase());
      if (!canonical) return c.redirect("/boards");
      const [_feed, item] = await findPost(canonical, c.params[1]);
      const back = `/boards/${encodeURIComponent(canonical)}${item ? "/" + encodeURIComponent(item.id) : ""}`;
      let body = "";
      if (!item?.link) {
        body = `<div class="body small">post not found in cached feed.</div>`;
      } else {
        body = `<div class="body"><b>${esc(item.title)}</b></div>`;
        try {
          const list = await getComments(item.link);
          if (!list.length) body += `<div class="body small">no comments</div>`;
          for (const m of list) {
            body += `<div class="comment">${commentHtml(m)}${m.reply ? `<div class="reply">${commentHtml(m.reply)}</div>` : ""}</div>`;
          }
        } catch (e) {
          body += `<div class="err">${esc(String(e?.message || e))}</div>`;
        }
      }
      const line = settings.get("ui").line;
      return c.send({
        title: `r/${canonical}`,
        body,
        actions: [["post", back]],
        css: `.comment{padding:7px 10px;border-top:1px solid ${line};}.ctext{white-space:pre-wrap;word-break:break-word;}.reply{margin:6px 0 0 4px;padding-left:8px;border-left:2px solid ${line};}`,
      });
    },
  },
];
