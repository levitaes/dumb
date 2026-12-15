// atom.js — parses the Atom feeds reddit serves for /r/<sub>/.rss,
// including the media thumbnails and the HTML blob reddit puts in
// <content>. Extracts the same signals the old boards app cared about:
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
  const c = m[1].match(/^<!\[CDATA\[([\s\S]*)\]\]>$/);
  return (c ? c[1] : unesc(m[1])).trim();
};

function parseContentHtml(html) {
  const text = htmlToText(html);
  let cleaned = text.split(/\s+submitted by\s+/i)[0].trim();
  if (/^submitted by /i.test(cleaned)) cleaned = "";
  cleaned = cleaned.replace(/\[link\]/g, "").replace(/\[comments\]/g, "").trim();

  const links = [...html.matchAll(/<a[^>]*href="([^"]*)"[^>]*>/gi)].map((m) => unesc(m[1]));
  const images = [...html.matchAll(/<img[^>]*src="([^"]*)"[^>]*>/gi)].map((m) => unesc(m[1]));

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

export function parseAtom(xml) {
  const entries = [];
  for (const m of xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)) {
    const e = m[1];
    const content = inner(e, "content");
    const { text, links, images } = parseContentHtml(content || "");
    const thumbs = [...e.matchAll(/<media:thumbnail[^>]*url="([^"]*)"/gi)].map((t) => unesc(t[1]));
    const allImages = [...images, ...thumbs];

    const photoLinks = [...links, ...allImages].filter(isPhotoUrl);
    const videoLinks = links.filter(isVideoUrl);
    const outbound = links.find((u) => !u.includes("reddit.com/r/")) || "";

    const authorRaw = pick(e, "author");
    const author = (pick(authorRaw, "name") || "").replace(/^\/?u\//, "").trim();

    const linkM = e.match(/<link[^>]*href="([^"]*)"/i);
    const id = pick(e, "id") || "";
    const title = inner(e, "title") || "Untitled";

    entries.push({
      id,
      title,
      link: linkM ? unesc(linkM[1]) : "",
      author,
      published: pick(e, "published"),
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
