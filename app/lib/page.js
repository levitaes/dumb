// page.js — the single place that renders page chrome and theme.
// Visual language copied from the main dashboard: OLED black, monospace,
// one orange accent. Every page is a full HTML document with zero JS,
// navigable purely with a d-pad (links + forms only).
import { settings } from "./settings.js";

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

// the home screen: a plain list by default; the classic icon grid
// stays one config flip away (settings → ui → layout: grid)
export function homeScreen(c, apps) {
  const ui = settings.get("ui");

  if (ui.layout === "grid") {
    const t = ui;
    const iconSize = Number(ui.icon_size) || 40;
    const cellH = Number(ui.cell_height) || 76;
    const showIcons = ui.show_icons !== false;
    const css = `
.drawer{width:100%;overflow:hidden;padding:4px 0;}
.appcell{float:left;width:33%;height:${cellH}px;text-align:center;padding:6px 0;}
.appcell a{display:block;color:${t.fg};}
.appcell img{width:${iconSize}px;height:${iconSize}px;border:0;display:block;margin:0 auto 3px;}
.label{display:block;font-size:10px;line-height:10px;word-wrap:break-word;}
.clear{clear:both;}`;
    const cells = apps
      .map((a) => {
        const icon = showIcons ? `<img src="/icon/${esc(a.icon)}" alt="">` : "";
        return `<div class="appcell"><a href="${esc(a.url)}">${icon}<span class="label">${esc(a.name)}</span></a></div>`;
      })
      .join("");
    return { body: `<div class="drawer">${cells}<div class="clear"></div></div>`, css };
  }

  const body = apps
    .map((a) => `<a class="row" href="${esc(a.url)}"><b>${esc(a.name)}</b></a>`)
    .join("");
  return { body, css: "" };
}

export function page(c, { title, body, nav = [], css = "", noTop = false, actions = [] }) {
  const t = settings.get("ui");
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
  const navHtml = ""; // nav bar removed — the phone's back button is the way back
  const html = `<!DOCTYPE html>
<html><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>DUMB${title ? " - " + esc(title) : ""}</title>
<style>
body{background:${t.bg};color:${t.fg};font-family:${fontFamily};font-size:${Number(t.font_size) || 14}px;margin:0;padding:0;line-height:1.3;}
a{color:${t.fg};text-decoration:none;}
.top{padding:8px 10px 2px;}
.logo{color:${t.accent};font-weight:bold;letter-spacing:2px;font-size:13px;}
.title{color:${t.dim};font-size:12px;margin-left:10px;}
.main{padding:4px 0 12px;}
.small{color:${t.dim};font-size:11px;}
.row{display:block;padding:7px 10px;border-bottom:1px solid ${t.line};}
.row .small{display:block;margin-top:2px;}
.row b{color:${t.fg};}
.err{color:#d9534f;padding:6px 10px;}
form{padding:6px 10px;}
label{display:block;color:${t.dim};font-size:11px;margin:8px 0 2px;}
input[type=text],input[type=password],input[type=number],select,textarea{width:100%;box-sizing:border-box;background:#111111;color:${t.fg};border:1px solid ${t.line};padding:6px;font:inherit;}
input[type=submit]{background:${t.fg};color:${t.bg};border:0;padding:6px 10px;font:inherit;margin-top:8px;}
pre{white-space:pre-wrap;word-break:break-word;font:inherit;margin:0;padding:0;}
img.photo{display:block;max-width:100%;height:auto;margin:6px 10px;border:0;}
.body{padding:6px 10px;}
.panel{border:1px solid ${t.line};padding:8px 10px;margin:6px 10px;}
.apps{padding:4px 10px;}
.apps a{color:${t.dim};font-size:11px;}
.aline{padding:4px 10px;}
.aline a{color:${t.dim};font-size:11px;}
${css}
</style></head><body>
<div class="top"><span class="logo">DUMB</span><span class="title">${esc(title || "")}</span></div>
${navHtml}
<div class="main">${actionLine}${body}</div>
</body></html>`;
  // header profile copied 1:1 from the old flask app — the phone's proxy
  // (OM4) is happier with plain responses than with cache directives
  return new Response(html, {
    headers: { "Content-Type": "text/html; charset=utf-8", "Connection": "close" },
  });
}
