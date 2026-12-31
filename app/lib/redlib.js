// redlib.js: reads the comments of a post from a Redlib post page. The page
// nests replies in html, and only the top few are kept for the small screen.
import { parseHtml, textOf } from "./domlite.js";

const MAX_CHARS = 400;   // longer comments get cut, t9 phones scroll slowly
const BLOCKS = new Set(["p", "li", "pre", "blockquote", "div", "br", "tr", "h1", "h2", "h3", "h4", "h5", "h6"]);

const hasClass = (n, c) => String(n.attrs?.class || "").split(/\s+/).includes(c);
const kids = (n) => (n?.children || []).filter((k) => typeof k !== "string");
const kid = (n, c) => kids(n).find((k) => hasClass(k, c));

function findAll(n, c, out = []) {
  for (const k of kids(n)) hasClass(k, c) ? out.push(k) : findAll(k, c, out);
  return out;
}

// the text of a comment body, one line per paragraph. spoilers stay hidden
function plain(n) {
  if (typeof n === "string") return n.replace(/\s+/g, " ");
  if (hasClass(n, "md-spoiler-text")) return "(spoiler)";
  const inner = (n.children || []).map(plain).join("");
  return BLOCKS.has(n.tag) ? `\n${inner}\n` : inner;
}

// null for what is not worth a slot: bot notices and removed comments
function readComment(c) {
  const right = kid(c, "comment_right");
  const author = textOf(findAll(c, "comment_author")[0] || {}).trim().replace(/^u\//, "");
  const score = textOf(findAll(c, "comment_score")[0] || {}).trim();
  const body = kid(right, "comment_body");
  if (!body || author === "AutoModerator") return null;
  let text = plain(body).replace(/ *\n\s*/g, "\n").trim();
  if (/^\[\s*(removed|deleted)\s*\]/i.test(text)) return null;
  if (!text) text = "(image)";
  if (text.length > MAX_CHARS) text = text.slice(0, MAX_CHARS).trimEnd() + "\u2026";
  return { author, score: /\d/.test(score) ? score : "", text, right };
}

// the first `count` comments, each with its first reply, in the page's order
export function parseComments(html, count = 5) {
  const root = parseHtml(html);
  // a block page or an error page must not read as "no comments"
  if (!findAll(root, "post").length) throw new Error("could not load comments (instance returned no post page)");
  const out = [];
  for (const thread of findAll(root, "thread")) {
    const top = kid(thread, "comment");
    const comment = top && readComment(top);
    if (!comment) continue;
    const replies = kid(comment.right, "replies");
    comment.reply = kids(replies).filter((k) => hasClass(k, "comment")).map(readComment).find(Boolean) || null;
    out.push(comment);
    if (out.length === count) break;
  }
  return out;
}
