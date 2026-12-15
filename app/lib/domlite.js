// domlite.js — a small forgiving html parser for messy real-world pages.
// Builds a dom-ish tree ({ tag, attrs, children, parent }) that the
// readability scorer and the sanitizer walk. Not spec compliant on
// purpose: it has to survive tag soup, not pass a conformance suite.
// Text nodes are plain strings inside children.
import { unescapeEntities } from "./mime.js";

const VOID = new Set([
  "area", "base", "br", "col", "embed", "hr", "img", "input",
  "link", "meta", "param", "source", "track", "wbr",
]);

// raw-text elements: everything until their close tag is opaque content
// and is dropped whole (scripts, styles — never article text)
const RAWTEXT = new Set(["script", "style", "textarea", "template"]);

// opening one of these implicitly closes the still-open tags listed
const AUTO_CLOSE = {
  p: ["p"],
  li: ["li"],
  dt: ["dt", "dd"],
  dd: ["dt", "dd"],
  tr: ["tr", "td", "th"],
  td: ["td", "th"],
  th: ["td", "th"],
  option: ["option"],
  thead: ["thead", "tbody", "tfoot"],
  tbody: ["thead", "tbody", "tfoot"],
  tfoot: ["thead", "tbody", "tfoot"],
};

// entities beyond mime's basic set that real articles are full of
const NAMED = {
  mdash: "\u2014", ndash: "\u2013", hellip: "\u2026", rsquo: "\u2019",
  lsquo: "\u2018", rdquo: "\u201d", ldquo: "\u201c", euro: "\u20ac",
  copy: "\u00a9", reg: "\u00ae", trade: "\u2122", deg: "\u00b0",
  times: "\u00d7", divide: "\u00f7", middot: "\u00b7", bull: "\u2022",
  dagger: "\u2020", sect: "\u00a7", para: "\u00b6", laquo: "\u00ab",
  raquo: "\u00bb", plusmn: "\u00b1", frac12: "\u00bd", frac14: "\u00bc",
  frac34: "\u00be", sup2: "\u00b2", sup3: "\u00b3", micro: "\u00b5",
  larr: "\u2190", rarr: "\u2192", uarr: "\u2191", darr: "\u2193",
  harr: "\u2194", ne: "\u2260", le: "\u2264", ge: "\u2265",
  aacute: "\u00e1", eacute: "\u00e9", iacute: "\u00ed", oacute: "\u00f3",
  uacute: "\u00fa", agrave: "\u00e0", egrave: "\u00e8", igrave: "\u00ec",
  ograve: "\u00f2", ugrave: "\u00f9", acirc: "\u00e2", ecirc: "\u00ea",
  icirc: "\u00ee", ocirc: "\u00f4", ucirc: "\u00fb", ccedil: "\u00e7",
  ntilde: "\u00f1", szlig: "\u00df", auml: "\u00e4", ouml: "\u00f6",
  uuml: "\u00fc", Auml: "\u00c4", Ouml: "\u00d6", Uuml: "\u00dc",
  Eacute: "\u00c9", Agrave: "\u00c0", yacute: "\u00fd", aring: "\u00e5",
  aelig: "\u00e6", oelig: "\u0153", OElig: "\u0152", scaron: "\u0161",
  Scaron: "\u0160", sbquo: "\u201a", bdquo: "\u201e", prime: "\u2032",
  Prime: "\u2033", oline: "\u203e", frasl: "\u2044", euro: "\u20ac",
};

export function decodeEntities(s) {
  return String(s)
    .replace(/&#x([0-9a-fA-F]+);/g, (m, h) => {
      try { return String.fromCodePoint(parseInt(h, 16)); } catch { return m; }
    })
    .replace(/&#(\d+);/g, (m, d) => {
      try { return String.fromCodePoint(Number(d)); } catch { return m; }
    })
    .replace(/&([a-zA-Z][a-zA-Z0-9]*);/g, (m, name) =>
      NAMED[name] != null ? NAMED[name] : m
    )
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function parseAttrs(tagText) {
  const attrs = {};
  const body = tagText.replace(/^<\/?[a-zA-Z][a-zA-Z0-9:_-]*/, "");
  const re = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let m;
  while ((m = re.exec(body))) {
    const name = m[1].toLowerCase();
    const value = m[2] ?? m[3] ?? m[4] ?? "";
    if (name && !(name in attrs)) attrs[name] = decodeEntities(value);
  }
  return attrs;
}

export function parseHtml(html) {
  const root = { tag: "#root", attrs: {}, children: [], parent: null };
  const stack = [root];
  const s = String(html || "");
  const len = s.length;
  let i = 0;

  const top = () => stack[stack.length - 1];

  while (i < len) {
    const lt = s.indexOf("<", i);
    if (lt === -1) {
      const t = s.slice(i);
      if (t) top().children.push(decodeEntities(t));
      break;
    }
    if (lt > i) top().children.push(decodeEntities(s.slice(i, lt)));

    if (s.startsWith("<!--", lt)) {
      const end = s.indexOf("-->", lt + 4);
      i = end === -1 ? len : end + 3;
      continue;
    }
    if (s.startsWith("<!", lt) || s.startsWith("<?", lt)) {
      const end = s.indexOf(">", lt);
      i = end === -1 ? len : end + 1;
      continue;
    }

    const m = /^<(\/?)([a-zA-Z][a-zA-Z0-9:_-]*)/.exec(s.slice(lt, lt + 80));
    if (!m) {
      top().children.push("<");
      i = lt + 1;
      continue;
    }
    const closing = m[1] === "/";
    const tag = m[2].toLowerCase();

    // find the tag's closing `>` — quotes may legally contain one
    let j = lt + m[0].length;
    let q = null;
    while (j < len) {
      const ch = s[j];
      if (q) { if (ch === q) q = null; }
      else if (ch === '"' || ch === "'") q = ch;
      else if (ch === ">") break;
      j++;
    }
    const tagText = s.slice(lt, j);
    i = j + 1;

    if (tag === "title") {
      const cm = new RegExp(`</${tag}\\s*>`, "i").exec(s.slice(i));
      const raw = cm ? s.slice(i, i + cm.index) : s.slice(i);
      if (!root.attrs.title) root.attrs.title = decodeEntities(raw).trim();
      i = cm ? i + cm.index + cm[0].length : len;
      continue;
    }
    if (RAWTEXT.has(tag)) {
      const cm = new RegExp(`</${tag}\\s*>`, "i").exec(s.slice(i));
      i = cm ? i + cm.index + cm[0].length : len;
      continue;
    }

    if (closing) {
      // pop until the matching open tag; stray closers are ignored
      for (let k = stack.length - 1; k > 0; k--) {
        if (stack[k].tag === tag) { stack.length = k; break; }
      }
      continue;
    }

    const node = { tag, attrs: parseAttrs(tagText), children: [], parent: top() };

    if (VOID.has(tag) || /\/>$/.test(tagText)) {
      top().children.push(node);
      continue;
    }

    const ac = AUTO_CLOSE[tag];
    if (ac) {
      let k = stack.length - 1;
      while (k > 0 && ac.includes(stack[k].tag)) k--;
      stack.length = k + 1;
    }
    top().children.push(node);
    stack.push(node);
  }
  return root;
}

// concatenated text of a subtree (like textContent)
export function textOf(n) {
  let out = "";
  for (const c of n.children || []) {
    if (typeof c === "string") out += c;
    else out += textOf(c);
  }
  return out;
}
