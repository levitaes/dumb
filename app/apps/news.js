// news.js — google news with the topics you pick in settings, english
// articles only, as minimal as the other apps: a headline and a source
// line, tap to read the article inside the app via reading mode.
// no descriptions, no images.
import { esc } from "../lib/page.js";
import { settings } from "../lib/settings.js";
import { fetchText } from "../lib/web.js";
import { resolveGoogleNews, fetchReadable } from "../lib/reader.js";
import { unescapeEntities } from "../lib/mime.js";

export const path = "/news";
export const meta = { desc: "topics you pick" };

const TTL = Number(process.env.NEWS_CACHE_TTL || 900);
const LIMIT = 15;

// the eight google topics, alphabetical
const TOPICS = [
  "business", "entertainment", "health", "nation",
  "science", "sports", "technology", "world",
];
const NATIONS = ["germany", "japan", "us"];
const US_EDITION = "hl=en-US&gl=US&ceid=US:en";

// google only serves the us edition on topic feeds, so NATION for other
// countries runs on the search feed under the hood. the other topics
// always use the us english edition.
function topicFeedUrl(topic, nation) {
  if (topic === "nation" && nation !== "us") {
    const q = nation === "japan" ? "Japan" : "Germany";
    return `https://news.google.com/rss/search?q=${q}&${US_EDITION}`;
  }
  return `https://news.google.com/rss/headlines/section/topic/${topic.toUpperCase()}?${US_EDITION}`;
}

function visibleTopics() {
  const cfg = settings.get("news");
  const ticked = TOPICS.filter((t) => (cfg.topics || {})[t] === true);
  return ticked.length ? ticked : TOPICS.filter((t) => t === "world");
}

const feeds = new Map(); // topic -> { ts, items: [{title, source, url, ts}] }

const relTime = (ts) => {
  if (!ts) return "";
  const d = Date.now() - ts;
  if (d < 60 * 1000) return "now";
  if (d < 3600 * 1000) return `${Math.floor(d / 60000)}m`;
  if (d < 86400 * 1000) return `${Math.floor(d / 3600000)}h`;
  return `${Math.floor(d / 86400000)}d`;
};

const stripTags = (s) => unescapeEntities(String(s || "").replace(/<[^>]+>/g, "")).trim();

function parseFeed(xml) {
  const items = [];
  for (const m of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const e = m[1];
    const rawTitle = stripTags(e.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || "");
    const link = (e.match(/<link[^>]*>([\s\S]*?)<\/link>/i)?.[1] || "").trim();
    const pub = Date.parse((e.match(/<pubDate[^>]*>([\s\S]*?)<\/pubDate>/i)?.[1] || "").trim());
    // google news titles end in " - Source"; split the source off
    let title = rawTitle;
    let source = "";
    const cut = rawTitle.lastIndexOf(" - ");
    if (cut > 0) {
      title = rawTitle.slice(0, cut).trim();
      source = rawTitle.slice(cut + 3).trim();
    }
    if (title && link) items.push({ title, source, url: link, ts: Number.isNaN(pub) ? 0 : pub });
  }
  return items.slice(0, LIMIT);
}

async function getFeed(topic, force = false) {
  if (!TOPICS.includes(topic)) return null;
  const nation = settings.get("news").nation || "germany";
  const url = topicFeedUrl(topic, nation);
  const cached = feeds.get(topic);
  if (!force && cached && Date.now() - cached.ts < TTL) return cached;
  const data = { ts: Date.now(), items: [], error: "" };
  try {
    data.items = parseFeed(await fetchText(url, { timeout: 15000 }));
  } catch (e) {
    data.error = String(e?.message || e);
    if (cached) { cached.error = data.error; return cached; }
  }
  feeds.set(topic, data);
  return feeds.get(topic);
}

function renderArticle(c, item, topic) {
  // headline + body in reading mode; errors stay on the topic page
  return c.send({
    title: "read",
    body: `
<div class="body"><b>${esc(item.title)}</b></div>
<div class="body small">${esc(item.source)} | ${esc(relTime(item.ts))}</div>
<div class="body"><pre>${esc(item.text)}</pre></div>
${item.trimmed ? `<div class="body small">(trimmed)</div>` : ""}`,
    actions: [["back", `/news/${topic}`]],
  });
}

export const routes = [
  {
    method: "GET",
    pattern: "/news",
    fn: (c) => {
      const list = visibleTopics();
      let body = "";
      if (!list.length) body += `<div class="body small">no topics ticked - pick some in settings</div>`;
      for (const t of list) {
        body += `<a class="row" href="/news/${t}"><b>${esc(t)}</b></a>`;
      }
      return c.send({ title: "news", body });
    },
  },
  {
    method: "GET",
    pattern: "/news/:topic",
    fn: async (c) => {
      const topic = String(c.params[0] || "").toLowerCase();
      if (!TOPICS.includes(topic)) return c.redirect("/news");
      const feed = await getFeed(topic, c.q.get("refresh") === "1");
      let body = ``;
      if (feed.error) body += `<div class="err">${esc(feed.error)}</div>`;
      if (!feed.items.length && !feed.error) body += `<div class="body small">no articles</div>`;
      feed.items.forEach((it, i) => {
        body += `<a class="row" href="/news/${esc(topic)}/read/${i}">
<b>${esc(it.title)}</b>
<span class="small">${esc(it.source)} | ${esc(relTime(it.ts))}</span></a>`;
      });
      return c.send({
        title: topic,
        body,
        actions: [["refresh", `/news/${topic}?refresh=1`]],
      });
    },
  },
  {
    // force=true when the user tapped refresh
    method: "GET",
    pattern: "/news/:topic/read/:i",
    fn: async (c) => {
      const topic = String(c.params[0] || "").toLowerCase();
      const feed = feeds.get(topic);
      const item = feed?.items?.[Number(c.params[1])];
      if (!item) return c.redirect(`/news/${esc(topic)}`);
      try {
        const articleUrl = await resolveGoogleNews(item.url);
        const page = await fetchReadable(articleUrl);
        item.text = page.text;
        item.trimmed = page.trimmed;
      } catch (e) {
        return c.send({
          title: "read",
          body: `<div class="err">${esc(String(e?.message || e))}</div>`,
          actions: [["back", `/news/${topic}`]],
        });
      }
      return renderArticle(c, item, topic);
    },
  },
];
