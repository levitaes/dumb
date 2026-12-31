// editor.js: write a text with T9 and hand it to any form of the site.
// a form joins in with t9Button next to its send button, and its handler calls
// t9Open when that button was the one pressed
import { esc } from "../page.js";
import { settings } from "../settings.js";
import { decode } from "./t9.js";

export const t9Path = "/tt9";
export const t9Button = () => `<input type="submit" name="tt9" value="TT9">`;

// only pages of this site can be the target
const local = (url) => (/^\/(?!\/)[\w\-\/#?=]*$/.test(url || "") ? url : "/");

// to: where the text goes, field: its name there, back: the page to return to,
// draft: what was already in the box. method and label match the form it came from
export const t9Open = (c, { to, field = "text", back = to, draft = "", method = "post", label = "send" }) =>
  c.redirect(`${t9Path}?${new URLSearchParams({ to, f: field, back, m: method, go: label, p: draft.slice(0, 1500) })}`);

export function t9Page(c) {
  const to = local(c.q.get("to")), back = local(c.q.get("back"));
  const field = c.q.get("f") || "text";
  const method = c.q.get("m") === "get" ? "get" : "post";
  const label = c.q.get("go") || "send";
  // clear starts over, including what came along from the box
  const clear = c.q.has("clear");
  const draft = (!clear && c.q.get("p")) || "";
  const typed = ((!clear && c.q.get("t")) || "").slice(0, 2000);
  // chosen readings travel in the address as place.choice, so nothing is stored
  const picks = new Map((c.q.get("c") || "").split("_").filter(Boolean).map((x) => x.split(".").map(Number)));
  const out = typed ? decode(typed, picks) : null;
  const words = out?.words || [];
  const open = c.q.has("w") ? Number(c.q.get("w")) : -1;
  const choosing = !!words[open];
  const link = (chosen, at) => {
    const q = new URLSearchParams({ to, f: field, back, m: method, go: label, p: draft, t: typed });
    const list = [...chosen].map(([i, n]) => `${i}.${n}`).join("_");
    if (list) q.set("c", list);
    if (at !== undefined) q.set("w", at);
    return esc(`${t9Path}?${q}`);
  };

  // while choosing, the sentence is plain text so tab goes straight to the readings
  const sentence = words.map((w, i) => (choosing
    ? `<span${i === open ? ' class="on"' : ""}>${esc(w.word + w.tail)}</span>`
    : `<a href="${link(picks, i)}">${esc(w.word + w.tail)}</a>`)).join(" ");
  let body = (draft ? `<div class="body small">${esc(draft)}</div>` : "") +
    (sentence ? `<div class="words">${sentence}</div>` : "");

  if (choosing) {
    body += words[open].options.map((o, n) =>
      `<a class="row" href="${link(new Map(picks).set(open, n))}"><b>${esc(o)}</b></a>`).join("");
  } else {
    const text = [draft, out?.text].filter(Boolean).join(" ");
    const hidden = (name, value) => `<input type="hidden" name="${name}" value="${esc(value)}">`;
    if (text) body += `<form method="${method}" action="${esc(to)}">${hidden(field, text)}<input type="submit" value="${esc(label)}"></form>`;
    body += `<form method="get" action="${t9Path}">${hidden("to", to)}${hidden("f", field)}${hidden("back", back)}${hidden("m", method)}${hidden("go", label)}${hidden("p", draft)}
<textarea name="t" rows="4">${esc(typed)}</textarea>
<input type="submit" name="clear" value="clear"> <input type="submit" value="show">
</form>`;
  }

  return c.send({
    title: "TT9",
    body,
    actions: choosing ? [] : [["back", back]],
    css: `.words{padding:6px 10px;line-height:2;}.words a,.words span{display:inline-block;margin-right:8px;}.words .on{color:${settings.get("ui").accent};}`,
  });
}
