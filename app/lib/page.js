// page.js: the single place that renders page chrome and theme.
// Visual language copied from the main dashboard: OLED black, monospace,
// one orange accent. Every page is a full HTML document with zero JS,
// navigable purely with a d-pad (links + forms only).
import { settings } from "./settings.js";
import { iconUrl, ICON_SIZE } from "./icons.js";

export const esc = (v) =>
  String(v ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[c]);

export function redirect(to) {
  return new Response(null, {
    status: 302,
    headers: { Location: to, Connection: "close" },
  });
}

const label = (a) => esc(a.count ? `${a.name} (${a.count})` : a.name);

// the home screen as tiles, three to a row
function homeGrid(apps) {
  const { line, accent, row_height } = settings.get("ui");
  const pad = Math.round((Number(row_height) || 36) / 4);
  // every tile is an icon over one line: the phone tabs through uneven tiles out of order
  const cells = apps.map((a) => {
    const count = a.count ? ` <span class="n">${Number(a.count)}</span>` : "";
    const icon = `<img src="${esc(iconUrl(a.name.toLowerCase()))}" width="${ICON_SIZE}" height="${ICON_SIZE}" alt="">`;
    return `<td><a href="${esc(a.url)}">${icon}<br>${esc(a.name)}${count}</a></td>`;
  });
  while (cells.length % 3) cells.push("<td></td>");
  let rows = "";
  for (let i = 0; i < cells.length; i += 3) rows += `<tr>${cells.slice(i, i + 3).join("")}</tr>`;
  return {
    body: `<table class="apps-grid">${rows}</table>`,
    css: `.apps-grid{width:100%;table-layout:fixed;border-collapse:collapse;text-align:center;}
.apps-grid td{border-bottom:1px solid ${line};padding:0;}
.apps-grid tr:last-child td{border-bottom:0;}
.apps-grid a{display:block;font-size:0.8em;padding:${pad}px 0;}
.apps-grid img{border:0;}
.apps-grid .n{color:${accent};}`,
  };
}

// the home screen: a list of apps, or the grid chosen under settings > ui
export function homeScreen(apps) {
  if (settings.get("ui").home === "grid") return homeGrid(apps);
  const body = apps
    .map((a) => `<a class="row" href="${esc(a.url)}"><b>${label(a)}</b></a>`)
    .join("");
  return { body, css: "" };
}

export function page(c, { title, body, nav = [], css = "", noTop = false, actions = [] }) {
  const t = settings.get("ui");
  const rowHeight = Number(t.row_height) || 36;
  // OM4 renders unknown font stacks with broken metrics; feature phones map
  // Arial to their one clean system font. PC browsers keep the terminal look.
  const ua = String(c?.req?.headers?.get("user-agent") || "").toLowerCase();
  const fontFamily = ua.includes("opera mini")
    ? "Arial,sans-serif"
    : "ui-monospace,SFMono-Regular,Menlo,Consolas,monospace";
  // every app page has exactly one dim action line, apps first
  const actionLine = noTop
    ? ""
    : `<div class="aline"><a href="/">apps</a>${(actions || [])
        .map(([l, u]) => ` | <a href="${esc(u)}">${esc(l)}</a>`)
        .join("")}</div>`;
  const navHtml = ""; // nav bar removed, the phone's back button is the way back
  const html = `<!DOCTYPE html>
<html><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>DUMB${title ? " - " + esc(title) : ""}</title>
<style>
body{background:${t.bg};color:${t.fg};font-family:${fontFamily};font-size:${Number(t.font_size) || 14}px;margin:0;padding:0;line-height:1.3;word-wrap:break-word;overflow-wrap:break-word;}
a{color:${t.fg};text-decoration:none;}
.top{padding:8px 10px 2px;}
.logo{color:${t.accent};font-weight:bold;letter-spacing:2px;font-size:0.93em;}
.title{color:${t.dim};font-size:0.86em;margin-left:10px;}
.main{padding:4px 0 12px;}
.small{color:${t.dim};font-size:0.79em;}
.row{display:block;display:flex;flex-direction:column;justify-content:center;box-sizing:border-box;min-height:${rowHeight}px;padding:7px 10px;border-bottom:1px solid ${t.line};}
.row .small{display:block;margin-top:2px;}
.row b{color:${t.fg};}
.err{color:#d9534f;padding:6px 10px;}
form{padding:6px 10px;}
label{display:block;color:${t.dim};font-size:0.79em;margin:8px 0 2px;}
input[type=text],input[type=password],input[type=number],input[type=tel],select,textarea{width:100%;box-sizing:border-box;background:#111111;color:${t.fg};border:1px solid ${t.line};padding:6px;font:inherit;}
input[type=submit],.btn{background:${t.fg};color:${t.bg};border:0;padding:6px 10px;font:inherit;}
input[type=submit]{margin-top:8px;}
a.btn{display:inline-block;text-decoration:none;}
input[type=file]{width:150px;}
pre{white-space:pre-wrap;word-break:break-word;font:inherit;margin:0;padding:0;}
img.photo{display:block;max-width:100%;height:auto;margin:6px 0;border:0;}
.body{padding:6px 10px;}
.panel{border:1px solid ${t.line};padding:8px 10px;margin:6px 10px;}
.apps{padding:4px 10px;}
.apps a{color:${t.dim};font-size:0.79em;}
.aline{padding:4px 10px;}
.aline a{color:${t.dim};font-size:0.79em;}
${css}
</style></head><body>
<div class="top"><span class="logo">DUMB</span><span class="title">${esc(title || "")}</span></div>
${navHtml}
<div class="main">${actionLine}${body}</div>
</body></html>`;
  // header profile copied 1:1 from the old flask app, the phone's proxy
  // (OM4) is happier with plain responses than with cache directives
  return new Response(html, {
    headers: { "Content-Type": "text/html; charset=utf-8", "Connection": "close" },
  });
}
