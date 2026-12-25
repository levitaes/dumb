// atom.js — parses the RSS feeds Redlib serves for /r/<sub>/<sort>/.rss,
// including the media enclosures and HTML content Redlib puts in
// <content:encoded>. Extracts the same signals the old boards app cared about:
// text, first photo, video flag, outbound link.
import { unescapeEntities, htmlToText } from "./mime.js";

const unesc = (s) => unescapeEntities(String(s ?? ""));

const pick = (xml, tag) => {
  const m = String(xml).match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, "i"));
  return m ? m[1].trim() : "";
};

const inner = (xml, tag) => {
  const m = String(xml).match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, "i"));
  if (!m) return "";
  const c = m[1].match(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/);
  return (c ? c[1] : unesc(m[1])).trim();
};

function parseContentHtml(html) {
  const text = htmlToText(html);
  let cleaned = text.split(/\s+submitted by\s+/i)[0].trim();
  if (/^submitted by /i.test(cleaned)) cleaned = "";
  cleaned = cleaned.replace(/\[link\]/g, "").replace(/\[comments\]/g, "").trim();

  const links = [...html.matchAll(/<a[^>]*href=["']([^"']*)["'][^>]*>/gi)].map((m) => unesc(m[1]));
  const images = [...html.matchAll(/<img[^>]*src=["']([^"']*)["'][^>]*>/gi)].map((m) => unesc(m[1]));

  return { text: cleaned, links, images };
}

function isPhotoUrl(url) {
  try {
    const u = new URL(url);
    const host = u.hostname.toLowerCase();
    const path = u.pathname.toLowerCase();
    if (host.includes("v.redd.it") || /\.(mp4|webm|m3u8|mov)$/.test(path)) return false;
    return /\.(jpg|jpeg|png|webp|gif)$/.test(path);
  } catch {
    return false;
  }
}

function isVideoUrl(url) {
  try {
    const u = new URL(url);
    return u.hostname.toLowerCase().includes("v.redd.it") || /\.(mp4|webm|m3u8|mov)$/.test(u.pathname.toLowerCase());
  } catch {
    return false;
  }
}

function isInternal(url, baseHost) {
  try {
    const u = new URL(url);
    const host = u.hostname.toLowerCase();
    if (host === baseHost) {
      return /^\/(r|u|user)\//i.test(u.pathname);
    }
    return host === "reddit.com" || host.endsWith(".reddit.com");
  } catch {
    return true;
  }
}

function redditCommentsUrl(url, baseHost) {
  try {
    const u = new URL(url);
    if (u.hostname.toLowerCase() === baseHost) {
      return "https://www.reddit.com" + u.pathname + u.search;
    }
  } catch {}
  return url;
}

export function parseRedditRss(xml, base = "https://redlib.hbubli.cc") {
  let baseHost = "";
  try { baseHost = new URL(base).hostname.toLowerCase(); } catch {}

  const entries = [];
  for (const m of String(xml).matchAll(/<item[\s>]([\s\S]*?)<\/item>/gi)) {
    const e = m[1];
    const content = inner(e, "content:encoded");
    const { text, links, images } = parseContentHtml(content || "");
    const enclosures = [...e.matchAll(/<enclosure[^>]*url=["']([^"']*)["'][^>]*>/gi)]
      .map((t) => unesc(t[1]));
    const thumbs = [...e.matchAll(/<media:thumbnail[^>]*url=["']([^"']*)["'][^>]*>/gi)]
      .map((t) => unesc(t[1]));
    const allImages = [...images, ...enclosures, ...thumbs];

    const photoLinks = allImages.filter(isPhotoUrl);
    const videoLinks = links.filter(isVideoUrl);
    const outbound = links.find((u) =>
      !isInternal(u, baseHost) && !isPhotoUrl(u) && !isVideoUrl(u)
    ) || "";

    const authorRaw = inner(e, "author") || inner(e, "dc:creator");
    const author = authorRaw.replace(/^\/?u\//i, "").trim();
    const rawLink = inner(e, "link") || inner(e, "guid");
    const guid = inner(e, "guid") || rawLink;
    const idMatch = rawLink.match(/\/comments\/([^/?#]+)/i) || guid.match(/\/comments\/([^/?#]+)/i);
    const id = idMatch ? idMatch[1] : guid;
    const title = inner(e, "title") || "Untitled";
    const pubDate = pick(e, "pubDate");
    const parsedDate = pubDate ? new Date(unesc(pubDate)) : null;
    const published = parsedDate && !Number.isNaN(parsedDate.getTime())
      ? parsedDate.toISOString()
      : "";

    entries.push({
      id,
      title,
      link: redditCommentsUrl(rawLink, baseHost),
      author,
      published,
      text,
      image_url: photoLinks[0] || "",
      thumb_url: allImages[0] || photoLinks[0] || "",
      outbound,
      is_video: videoLinks.length > 0 && !photoLinks.length,
    });
  }
  return entries;
}

export { isPhotoUrl, isVideoUrl };
