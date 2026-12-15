// readability.js — MiniOS-style reading mode without dependencies
// (github.com/codefl0w/MiniOS does this in python with lxml + readability-
// lxml; this is the same approach in plain js): parse the page, drop the
// noise, score the remaining nodes like Mozilla's reader view (class hints,
// comma counts, link density), then re-serialize the winning region as a
// small safe html subset that dumb's page chrome styles. Jina's markdown
// output goes through the same serializer so both engines look identical.
import { parseHtml, textOf } from "./domlite.js";
import { esc } from "./page.js";

const MAX_HTML = 15000; // like minios ARTICLE_MAX_LENGTH
const MAX_TEXT = 20000;

const POS = /(article|body|content|entry|main|page|post|story|text|blog)/i;
const NEG = /(ad-|advert|banner|button|comment|comic|cookie|foot|footer|meta|modal|newsletter|popup|promo|related|scroll|share|sharing|shoutbox|sidebar|social|sponsor|subscribe|tag|navigation|complementary|contentinfo|search)/i;

const JUNK_TAGS = new Set([
  "script", "style", "noscript", "template", "form", "iframe", "svg",
  "button", "input", "select", "textarea", "nav", "header", "footer",
  "aside", "label", "dialog", "canvas", "video", "audio", "object",
  "embed", "applet", "map", "noscript",
]);

// tags that never hold article text: dropped with their subtree
function isHidden(n) {
  const a = n.attrs || {};
  if (a.hidden != null) return true;
  if (a["aria-hidden"] === "true") return true;
  return /display\s*:\s*none|visibility\s*:\s*hidden|opacity\s*:\s*0/i.test(String(a.style || ""));
}

function sanitizeTree(node) {
  const out = [];
  for (const c of node.children) {
    if (typeof c === "string") { out.push(c); continue; }
    if (JUNK_TAGS.has(c.tag)) continue;
    const cls = `${c.attrs.class || ""} ${c.attrs.id || ""} ${c.attrs.role || ""}`;
    if (NEG.test(cls)) continue;
    if (isHidden(c)) continue;
    sanitizeTree(c);
    out.push(c);
  }
  node.children = out;
}

function linkDensity(n) {
  const total = textOf(n).trim().length;
  if (!total) return 0;
  let links = 0;
  const walk = (x) => {
    for (const c of x.children) {
      if (typeof c === "string") continue;
      if (c.tag === "a") links += textOf(c).trim().length;
      else walk(c);
    }
  };
  walk(n);
  return links / total;
}

// readability-lxml style scoring: paragraphs add points to their parent
// and grandparent; class/id names tilt the base score; link density
// scales the result down.
function scoreCandidates(root) {
  const scores = new Map();
  const base = (n) => {
    let s = 0;
    const cls = `${n.attrs.class || ""} ${n.attrs.id || ""}`;
    if (POS.test(cls)) s += 25;
    if (NEG.test(cls)) s -= 25;
    if (n.tag === "div" || n.tag === "article" || n.tag === "section") s += 5;
    else if (n.tag !== "span") s += 3;
    return s;
  };
  const get = (n) => {
    if (!scores.has(n)) scores.set(n, base(n));
    return scores.get(n);
  };

  const walk = (n) => {
    for (const c of n.children) {
      if (typeof c === "string") continue;
      if (["p", "li", "blockquote", "pre", "dd", "dt"].includes(c.tag)) {
        const txt = textOf(c).trim();
        if (txt.length >= 25 && c.parent && c.parent.parent) {
          const add = 1 + Math.min((txt.match(/,/g) || []).length, 3) + Math.floor(txt.length / 100);
          scores.set(c.parent, get(c.parent) + add);
          scores.set(c.parent.parent, get(c.parent.parent) + add / 2);
        }
      }
      walk(c);
    }
  };
  walk(root);

  for (const [n, s] of scores) scores.set(n, s * (1 - linkDensity(n)));
  return scores;
}

// the winner plus any sibling that also scored well (real articles are
// often split across sibling divs) — readability-lxml's trick
function contentNodes(scores) {
  let best = null;
  let bestScore = 0;
  for (const [n, s] of scores) {
    if (s <= bestScore) continue;
    if (["#root", "html", "body", "a", "p", "li", "pre", "blockquote", "ul", "ol", "dd", "dt", "span", "h1", "h2", "h3", "h4", "h5", "h6"].includes(n.tag)) continue;
    best = n;
    bestScore = s;
  }
  if (!best || bestScore < 10) return null;
  const picked = [];
  for (const c of best.parent?.children || [best]) {
    if (typeof c === "string") continue;
    if (c === best) { picked.push(c); continue; }
    const s = scores.get(c) || 0;
    if (s >= bestScore * 0.2 && ["div", "article", "section", "main", "p", "figure"].includes(c.tag)) {
      picked.push(c);
    }
  }
  return picked.length ? picked : [best];
}

function findTag(n, tag) {
  for (const c of n.children) {
    if (typeof c === "string") continue;
    if (c.tag === tag) return c;
    const hit = findTag(c, tag);
    if (hit) return hit;
  }
  return null;
}

// ---- serializer: tree -> { html, text, trimmed } ----
// everything passes esc(); the only tags emitted are the ones listed
// below, so the html is safe to drop straight into a page body.
function serializeBlocks(roots, baseUrl) {
  let html = "";
  let text = "";
  let trimmed = false;

  const push = (h, t) => {
    if (trimmed) return;
    if (html.length + h.length > MAX_HTML || text.length + (t || "").length > MAX_TEXT) {
      trimmed = true;
      return;
    }
    html += h;
    if (t) text += t;
  };

  const abs = (u) => {
    let s = String(u || "").trim();
    if (!s || s.startsWith("data:")) return null;
    if (s.startsWith("//")) s = "https:" + s;
    try {
      const x = new URL(s, baseUrl || undefined);
      return /^https?:$/.test(x.protocol) ? x.toString() : null;
    } catch { return null; }
  };

  const imgOk = (u) => !/spacer|1x1|pixel|track|\bblank\b|\.svg(\?|$)/i.test(u);

  const imgTag = (n) => {
    const src = abs(n.attrs.src || n.attrs["data-src"] || n.attrs["data-original"]);
    if (!src || !imgOk(src)) return "";
    const alt = esc(String(n.attrs.alt || "").slice(0, 120));
    return `<img class="photo" src="${esc(src)}" alt="${alt}">`;
  };

  const strip = (h) => String(h).replace(/<[^>]+>/g, "");

  const inline = (n) => {
    let out = "";
    for (const c of n.children) {
      if (typeof c === "string") { out += esc(c); continue; }
      if (c.tag === "#raw") { out += String(c.children[0] || ""); continue; }
      if (c.tag === "a") {
        const label = inline(c);
        if (!label.trim()) continue;
        const href = abs(c.attrs.href);
        out += href ? `<a href="${esc(href)}">${label}</a>` : label;
      } else if (c.tag === "b" || c.tag === "strong") {
        const inner = inline(c);
        if (inner.trim()) out += `<b>${inner}</b>`;
      } else if (c.tag === "i" || c.tag === "em") {
        const inner = inline(c);
        if (inner.trim()) out += `<i>${inner}</i>`;
      } else if (c.tag === "br") out += "<br>";
      else if (c.tag === "img") out += imgTag(c);
      else out += inline(c); // spans and the like flatten
    }
    return out;
  };

  const listHtml = (n) => {
    const items = [];
    for (const c of n.children) {
      if (typeof c === "string") continue;
      if (c.tag === "li") {
        const li = inline(c);
        if (li.trim()) items.push(`<li>${li}</li>`);
      } else if (c.tag === "ul" || c.tag === "ol") {
        const sub = listHtml(c);
        if (sub) items.push(`<li>${sub}</li>`);
      }
    }
    return items.length ? `<${n.tag}>${items.join("")}</${n.tag}>` : "";
  };

  const rowsOf = (tbl) => {
    const rows = [];
    const collect = (x, depth) => {
      for (const c of x.children) {
        if (typeof c === "string") continue;
        if (c.tag === "tr") rows.push(textOf(c));
        else if (depth < 3 && ["thead", "tbody", "tfoot", "table"].includes(c.tag)) collect(c, depth + 1);
      }
    };
    collect(tbl, 0);
    return rows;
  };

  const emitBlock = (n) => {
    if (n.tag === "ul" || n.tag === "ol") {
      const h = listHtml(n);
      if (h) push(h, "");
      return;
    }
    if (/^h[1-6]$/.test(n.tag)) {
      const inner = inline(n);
      if (!inner.trim()) return;
      const lvl = ["h1", "h2"].includes(n.tag) ? "h3" : ["h3", "h4"].includes(n.tag) ? "h4" : "h5";
      push(`<${lvl}>${inner}</${lvl}>`, strip(inner).trim() + "\n\n");
      return;
    }
    if (["p", "figcaption", "dt", "dd", "summary"].includes(n.tag)) {
      const inner = inline(n);
      if (!inner.trim()) return;
      const plain = strip(inner).trim();
      if (!/<img/.test(inner)) {
        if (!plain) return;
        const ld = linkDensity(n);
        if (plain.length < 40 && ld > 0.5) return; // link crumbs
        if (ld > 0.85 && plain.length < 120) return; // "continue reading" farms
      }
      push(`<p>${inner}</p>`, plain ? plain + "\n\n" : "");
      return;
    }
    if (n.tag === "pre") {
      const t = textOf(n).trim();
      if (t) push(`<pre>${esc(t)}</pre>`, t + "\n\n");
      return;
    }
    if (n.tag === "img") { const im = imgTag(n); if (im) push(`<p>${im}</p>`, ""); return; }
    if (n.tag === "hr") { push("<p>* * *</p>", "* * *\n\n"); return; }
    if (n.tag === "table") {
      for (const row of rowsOf(n)) {
        const t = esc(row.replace(/\s+/g, " ").trim());
        if (t.length > 40) push(`<p>${t}</p>`, "");
      }
      return;
    }
    if (n.tag === "figure") {
      for (const c of n.children) if (typeof c !== "string") emitBlock(c);
      return;
    }
    walk(n); // transparent containers: div, section, article, blockquote...
  };

  // walks children; loose inline fragments become implicit paragraphs
  // when they are long enough to be body text (>= 40 chars, like the
  // old heuristic — short fragments are menu crumbs)
  const walk = (n) => {
    let acc = "";
    const flush = () => {
      if (!acc.trim()) { acc = ""; return; }
      const plain = strip(acc).trim();
      if (plain.length >= 40) push(`<p>${acc}</p>`, plain + "\n\n");
      acc = "";
    };
    for (const c of n.children) {
      if (typeof c === "string") { acc += esc(c); continue; }
      if (c.tag === "#raw") { acc += String(c.children[0] || ""); continue; }
      if (["a", "b", "strong", "i", "em", "span", "code", "small", "u", "s", "font", "time", "abbr", "sup", "sub", "mark", "cite", "q", "kbd", "var"].includes(c.tag)) {
        acc += inline(c);
        continue;
      }
      if (c.tag === "img") {
        const im = imgTag(c);
        if (im) { flush(); push(`<p>${im}</p>`, ""); }
        continue;
      }
      flush();
      emitBlock(c);
    }
    flush();
  };

  for (const r of roots) {
    if (typeof r === "string") continue;
    if (r.tag === "#root" || r.tag === "html" || r.tag === "body") walk(r);
    else emitBlock(r);
  }
  return { html, text: text.trim(), trimmed };
}

export function extractFromHtml(html, baseUrl) {
  const root = parseHtml(html);
  const title = String(root.attrs.title || "").trim();
  sanitizeTree(root);
  const scores = scoreCandidates(root);
  let nodes = contentNodes(scores);
  if (!nodes) {
    const art = findTag(root, "article") || findTag(root, "main");
    if (art) nodes = [art];
  }
  if (!nodes) nodes = [root];
  return { title, ...serializeBlocks(nodes, baseUrl) };
}

// ---- jina markdown flavor → the same serializer ----
const MD_CUT = [
  /\n#{1,4}\s*(Comments|Responses|Discussion)\b/i,
  /\n\*\s*TAGS\b/i,
  /\n#{1,4}\s*\[?RELATED ARTICLES\b/i,
  /\n#{1,4}\s*\[?MORE FROM AUTHOR\b/i,
  /\nWe use cookies on our website/i,
  /\nPrivacy Overview\b/i,
  /\n©\s*\d{4}\s+.*All rights reserved/i,
  /\nWas this article helpful\??/i,
  /\nShare this (article|post)\b/i,
];

const mdInline = (t) => {
  let s = esc(t);
  s = s.replace(/!\[([^\]]*)\]\((https?:\/\/[^\s)]+)[^)]*\)/g, '<img class="photo" src="$2" alt="$1">');
  s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)[^)]*\)/g, '<a href="$2">$1</a>');
  s = s.replace(/(\*\*|__)(.*?)\1/g, "<b>$2</b>");
  s = s.replace(/(^|[\s(])\*(?!\s)([^*\n]+?)\*(?=[\s.,;:!?)]|$)/g, "$1<i>$2</i>");
  s = s.replace(/`([^`]+)`/g, "<i>$1</i>");
  return s;
};

export function extractFromMarkdown(md, baseUrl) {
  let s = String(md || "");
  const h1 = /^#\s+[^\n]+/m.exec(s);
  if (h1) s = s.slice(h1.index); // drop nav crumbs before the headline
  for (const re of MD_CUT) {
    const m = re.exec(s);
    if (m) s = s.slice(0, m.index);
  }

  const root = { tag: "#root", attrs: {}, children: [], parent: null };
  const raw = (tag, htmlStr) =>
    root.children.push({ tag, attrs: {}, parent: null, children: [{ tag: "#raw", attrs: {}, parent: null, children: [htmlStr] }] });
  let list = null;
  let para = [];
  const flushPara = () => { if (para.length) { raw("p", para.join("<br>")); para = []; } };
  const flushList = () => { if (list && list.children.length) root.children.push(list); list = null; };

  for (const rawLine of s.split("\n")) {
    const stripped = rawLine.trim();
    if (!stripped) { flushPara(); flushList(); continue; }
    if (/^\[\s*\]\([^)]+\)$/.test(stripped)) continue; // empty checkbox links
    if (/^\[[^\]]+\]\(https?:\/\/[^)]+\)$/.test(stripped)) continue; // bare link-only lines
    if (/^\[(facebook|twitter|reddit|copy url|telegram|instagram|pinterest|linkedin|share|whatsapp|email)\]/i.test(stripped)) continue;
    if (/^(advertisement|discover more|sponsored|subscribe now|sign up|newsletter)$/i.test(stripped)) continue;

    const h = /^(#{1,6})\s+(.+)$/.exec(stripped);
    if (h) { flushPara(); flushList(); raw(`h${Math.min(h[1].length, 6)}`, mdInline(h[2])); continue; }

    const li = /^[-*]\s+(.+)$/.exec(stripped) || /^\d+[.)]\s+(.+)$/.exec(stripped);
    if (li) {
      flushPara();
      if (!list) list = { tag: "ul", attrs: {}, parent: null, children: [] };
      list.children.push({ tag: "li", attrs: {}, parent: null, children: [{ tag: "#raw", attrs: {}, parent: null, children: [mdInline(li[1])] }] });
      continue;
    }

    if (/^>\s?/.test(stripped)) { flushPara(); flushList(); raw("blockquote", mdInline(stripped.replace(/^>\s?/, ""))); continue; }
    if (/^\|[\s:|-]+\|$/.test(stripped)) continue; // table separators

    para.push(mdInline(stripped));
  }
  flushPara();
  flushList();
  return serializeBlocks([root], baseUrl);
}
