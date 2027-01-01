// notes.js: the *shared* notes app: reads and writes the main
// dashboard's sqlite database directly, as your one user. It is just one
// app among many, if the /dashboard volume or this file's tables are
// missing, the module fails to load and shows up as "unavailable" on the
// home screen. Nothing else in this project knows the dashboard exists.
//
// Trash semantics, phone version: the phone PRETENDS deleted notes do not
// exist. A phone delete only sets deleted_at (the main site's soft delete)
// and the note vanishes from every phone view immediately, no trash
// folder, no restore, no final delete here. Recovery happens on the PC,
// where trashed notes live in the reserved #deleted folder for 30 days.
import { Database } from "bun:sqlite";
import { randomBytes } from "node:crypto";
import { readFileSync, existsSync, unlinkSync, writeFileSync } from "node:fs";
import { esc } from "../lib/page.js";
import { fmtDate } from "../lib/web.js";

const DB_PATH = process.env.DASHBOARD_DB_PATH || "/dashboard/dashboard.db";
const UPLOADS = process.env.DASHBOARD_UPLOADS || "/dashboard/uploads";
const PURGE_DAYS = 30;

const db = new Database(DB_PATH, { create: false });
db.exec("PRAGMA journal_mode=WAL;");

const config = JSON.parse(readFileSync("/app/config.json", "utf8"));
const USER = process.env.NOTES_USER || Object.keys(config.users || {})[0] || "levitaes";

export const path = "/notes";
export const meta = { desc: "shared with dashboard" };

const UNTAGGED = "untagged"; // reserved pseudo-tag, same as the main dashboard

const IMG_TYPES = { jpg: "image/jpeg", png: "image/png", gif: "image/gif", webp: "image/webp" };
const IMG_MAX = 5 * 1024 * 1024;

// ---- data ----
const q = (sql, ...args) => db.query(sql).all(...args);
const getNote = (id) => db.query("SELECT * FROM notes WHERE id=? AND username=?").get(id, USER);
const noteImages = (id) => q("SELECT id, mime, size FROM note_images WHERE note_id=? ORDER BY id", id);

const splitTags = (s) =>
  [...new Set(String(s || "").split(",").map((t) => t.trim().toLowerCase()).filter(Boolean))];

// live notes (trash excluded, trashed notes are invisible here), newest first
function allNotes() {
  return q(
    "SELECT id, title, pinned, updated_at, tags, deleted_at FROM notes WHERE username=? AND deleted_at IS NULL",
    USER
  ).sort((a, b) => b.updated_at - a.updated_at);
}

function folderNotes(name) {
  const key = String(name || "").toLowerCase();
  return allNotes().filter((n) => {
    const ts = splitTags(n.tags);
    return key === UNTAGGED ? ts.length === 0 : ts.includes(key);
  });
}

// folder list: untagged first, then alphabetical, with counts.
// trashed notes never appear, from this app's point of view they are gone.
function folders() {
  const canonical = {};
  for (const r of q("SELECT name FROM tags WHERE username=?", USER)) {
    canonical[String(r.name).toLowerCase()] = r.name;
  }
  const counts = new Map();
  let untagged = 0;
  for (const n of allNotes()) {
    const ts = splitTags(n.tags);
    if (!ts.length) untagged++;
    for (const t of ts) counts.set(t, (counts.get(t) || 0) + 1);
  }
  const list = [...counts.entries()]
    .map(([lower, count]) => ({ name: canonical[lower] || lower, count }))
    .sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
  if (untagged) list.unshift({ name: UNTAGGED, count: untagged });
  return list;
}

function ensureTags(tags) {
  const ins = db.query("INSERT OR IGNORE INTO tags(username,name,created_at) VALUES(?,?,?)");
  for (const t of String(tags || "").split(",")) {
    const name = t.trim().slice(0, 100);
    if (name) ins.run(USER, name, Date.now());
  }
}

// same contract as the main site: every edit records the new body in the
// undo history, unless it is identical to the last snapshot
function recordHistory(noteId, body) {
  const last = db
    .query("SELECT body FROM note_hist WHERE note_id=? AND username=? ORDER BY id DESC LIMIT 1")
    .get(noteId, USER);
  if (last && last.body === body) return;
  db.query("INSERT INTO note_hist(note_id,username,body,ts) VALUES(?,?,?,?)").run(noteId, USER, body, Date.now());
}

// image type from magic bytes, never trust the browser's content-type
function sniff(buf) {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "jpg";
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png";
  if (buf.length >= 4 && buf.subarray(0, 4).toString("latin1") === "RIFF" &&
      buf.length >= 12 && buf.subarray(8, 12).toString("latin1") === "WEBP") return "webp";
  if (buf.length >= 6 && buf.subarray(0, 6).toString("latin1").startsWith("GIF8")) return "gif";
  return null;
}

function saveImage(buf) {
  const ext = sniff(buf);
  if (!ext) return { error: "not a jpg/png/gif/webp image" };
  if (buf.length > IMG_MAX) return { error: "max 5MB per image" };
  const fname = randomBytes(16).toString("hex") + "." + ext;
  writeFileSync(`${UPLOADS}/${fname}`, buf);
  return { fname, mime: IMG_TYPES[ext] };
}

function addImageRow(noteId, fname, mime, size) {
  const r = db
    .query("INSERT INTO note_images(note_id,filename,mime,size,created_at) VALUES(?,?,?,?,?)")
    .run(noteId, fname, mime, size, Date.now());
  return Number(r.lastInsertRowid);
}

function deleteImageRow(imgId) {
  const row = db
    .query("SELECT ni.filename FROM note_images ni JOIN notes n ON n.id=ni.note_id WHERE ni.id=? AND n.username=?")
    .get(imgId, USER);
  if (!row) return;
  db.query("DELETE FROM note_images WHERE id=?").run(imgId);
  try { unlinkSync(`${UPLOADS}/${row.filename}`); } catch {}
}

// ---- pages ----
const noteRow = (n) => `<a class="row" href="/notes/${n.id}">
<b>${esc(n.title || "(untitled)")}</b>
<span class="small">${esc(fmtDate(n.updated_at, "Europe/Berlin"))}</span></a>`;

const noteForm = (n = {}) => `
<form method="post" action="${n.id ? `/notes/${n.id}/edit` : "/notes/new"}">
<label>title</label><input type="text" name="title" value="${esc(n.title || "")}">
<label>body</label><textarea name="body" rows="6">${esc(n.body || "")}</textarea>
<label>tags (comma separated)</label><input type="text" name="tags" value="${esc(n.tags || "")}">
<input type="submit" value="save">
</form>`;

// super minimal markdown: only lines starting with "- " render as a bullet
// list in the view; everything else stays escaped plain text. The edit form
// continues to show the raw text in its textarea.
function renderBody(text) {
  const lines = String(text || "").split(/\r?\n/);
  let out = "";
  let inList = false;
  for (const line of lines) {
    const m = line.match(/^- (.*)$/);
    if (m) {
      if (!inList) {
        out += "<ul>";
        inList = true;
      }
      out += `<li>${esc(m[1])}</li>`;
    } else {
      if (inList) {
        out += "</ul>";
        inList = false;
      }
      out += `<div>${esc(line) || "<br>"}</div>`;
    }
  }
  if (inList) out += "</ul>";
  return out;
}

export const routes = [
  {
    method: "GET",
    pattern: "/notes",
    fn: (c) => {
      let body = ``;
      const list = folders();
      if (!list.length) body += `<div class="body small">no notes yet</div>`;
      for (const f of list) {
        body += `<a class="row" href="/notes/tag/${encodeURIComponent(f.name.toLowerCase())}">
<b>${esc(f.name)}</b>
<span class="small">${f.count} note${f.count === 1 ? "" : "s"}</span></a>`;
      }
      return c.send({
        title: "notes",
        body,
        actions: [["new note", "/notes/new"]],
      });
    },
  },
  {
    method: "GET",
    pattern: "/notes/new",
    fn: (c) => {
      const pre = c.q.get("tag") || "";
      return c.send({
        title: "new note",
        body: noteForm({ tags: pre }),
      });
    },
  },
  {
    method: "POST",
    pattern: "/notes/new",
    fn: async (c) => {
      const title = ((await c.f("title")) || "").trim().slice(0, 300);
      if (!title) return c.redirect("/notes/new");
      const body = (await c.f("body") || "").slice(0, 20000);
      const tags = (await c.f("tags") || "").slice(0, 200);
      ensureTags(tags);
      const r = db
        .query("INSERT INTO notes(username,title,body,tags,pinned,updated_at) VALUES(?,?,?,?,0,?)")
        .run(USER, title, body, tags, Date.now());
      const id = Number(r.lastInsertRowid);
      recordHistory(id, body);
      return c.redirect(`/notes/${id}`);
    },
  },
  {
    method: "GET",
    pattern: "/notes/tag/:name",
    fn: (c) => {
      const key = String(c.params[0] || "").toLowerCase();
      const isUntagged = key === UNTAGGED;
      const notes = folderNotes(key);
      const newHref = isUntagged ? "/notes/new" : `/notes/new?tag=${encodeURIComponent(c.params[0])}`;
      let body = ``;
      if (!notes.length) body += `<div class="body small">empty folder</div>`;
      for (const n of notes) body += noteRow(n);
      return c.send({
        title: isUntagged ? UNTAGGED : key,
        body,
        actions: [["tags", "/notes"], ["new note", newHref]],
      });
    },
  },
  {
    method: "GET",
    pattern: "/notes/:id",
    fn: (c) => {
      const n = getNote(c.params[0]);
      // trashed notes are invisible here, same as if they were deleted
      if (!n || n.deleted_at) return c.redirect("/notes");

      const images = noteImages(n.id);
      let body = `
<div class="body small">${esc(fmtDate(n.updated_at, "Europe/Berlin"))} | ${esc(n.tags || UNTAGGED)}</div>
<div class="body"><b>${esc(n.title)}</b></div>
<div class="body nbody">${renderBody(n.body)}</div>`;
      for (const im of images) {
        body += `<div class="fimg"><img class="photo" src="/notes/img/${im.id}" alt="">
<form method="post" action="/notes/${n.id}/imgdel/${im.id}"><input type="submit" value="remove image"></form></div>`;
      }
      // no <input type=file> here: OM4 warns about upload fields and
      // switches the whole page to cursor mode. uploads live on their
      // own page, reached via the "image" action.
      return c.send({
        title: "note",
        body,
        actions: [
          ["edit", `/notes/${n.id}/edit`],
          ["image", `/notes/${n.id}/img`],
          ["delete", `/notes/${n.id}/delete`],
        ],
        css: ".fimg{margin:6px 10px;}.nbody div,.nbody li{white-space:pre-wrap;}.nbody ul{margin:0;padding-left:1.4em;}",
      });
    },
  },
  {
    method: "GET",
    pattern: "/notes/:id/edit",
    fn: (c) => {
      const n = getNote(c.params[0]);
      if (!n || n.deleted_at) return c.redirect(n ? `/notes/${n.id}` : "/notes");
      return c.send({ title: "edit note", body: noteForm(n) });
    },
  },
  {
    method: "POST",
    pattern: "/notes/:id/edit",
    fn: async (c) => {
      const n = getNote(c.params[0]);
      if (!n || n.deleted_at) return c.redirect(n ? `/notes/${n.id}` : "/notes");
      const title = ((await c.f("title")) || "").trim().slice(0, 300);
      if (!title) return c.redirect(`/notes/${n.id}/edit`);
      const body = (await c.f("body") || "").slice(0, 20000);
      const tags = (await c.f("tags") || "").slice(0, 200);
      ensureTags(tags);
      recordHistory(n.id, body);
      db.query("UPDATE notes SET title=?, body=?, tags=?, updated_at=? WHERE id=? AND username=?")
        .run(title, body, tags, Date.now(), n.id, USER);
      return c.redirect(`/notes/${n.id}`);
    },
  },
  {
    method: "GET",
    pattern: "/notes/:id/delete",
    fn: (c) => {
      const n = getNote(c.params[0]);
      if (!n || n.deleted_at) return c.redirect("/notes");
      // deleting here only moves the note to the pc's trash (deleted_at);
      // from the phone's point of view it is simply gone. recover on pc.
      const body = `
<div class="body">delete "<b>${esc(n.title)}</b>"?</div>
<div class="body small">recoverable on the pc for 30 days</div>
<form method="post" action="/notes/${n.id}/delete"><input type="submit" value="delete"></form>`;
      return c.send({
        title: "delete?",
        body,
        actions: [["cancel", `/notes/${n.id}`]],
      });
    },
  },
  {
    method: "POST",
    pattern: "/notes/:id/delete",
    fn: (c) => {
      const n = getNote(c.params[0]);
      if (!n || n.deleted_at) return c.redirect("/notes");
      // always the soft delete: the row stays in the backend's trash,
      // recoverable from the pc for 30 days
      db.query("UPDATE notes SET deleted_at=? WHERE id=? AND username=?").run(Date.now(), n.id, USER);
      return c.redirect("/notes");
    },
  },
  {
    // the upload form lives on its own page so the note view has no
    // <input type=file> (OM4 warns + cursor-modes any page with one)
    method: "GET",
    pattern: "/notes/:id/img",
    fn: (c) => {
      const n = getNote(c.params[0]);
      if (!n || n.deleted_at) return c.redirect(n ? `/notes/${n.id}` : "/notes");
      const body = `
<div class="body"><b>${esc(n.title)}</b></div>
<div class="body small">attach image (jpg/png/gif/webp, max 5MB)</div>
<form method="post" action="/notes/${n.id}/img" enctype="multipart/form-data">
<input type="file" name="file" size="8" style="width:150px">
<input type="submit" value="attach">
</form>`;
      return c.send({
        title: "image",
        body,
        actions: [["back", `/notes/${n.id}`]],
      });
    },
  },
  {
    method: "POST",
    pattern: "/notes/:id/img",
    fn: async (c) => {
      const n = getNote(c.params[0]);
      if (!n || n.deleted_at) return c.redirect(n ? `/notes/${n.id}` : "/notes");
      const buf = await c.file("file");
      if (!buf) return c.redirect(`/notes/${n.id}`);
      const saved = saveImage(buf);
      if (saved.error) {
        return c.send({
          title: "attach failed",
          body: `<div class="err">${esc(saved.error)}</div>`,
          actions: [["back", `/notes/${n.id}`]],
        });
      }
      addImageRow(n.id, saved.fname, saved.mime, buf.length);
      return c.redirect(`/notes/${n.id}`);
    },
  },
  {
    method: "POST",
    pattern: "/notes/:id/imgdel/:img",
    fn: (c) => {
      const n = getNote(c.params[0]);
      if (!n) return c.redirect("/notes");
      deleteImageRow(Number(c.params[1]));
      return c.redirect(`/notes/${n.id}`);
    },
  },
  {
    method: "GET",
    pattern: "/notes/img/:img",
    fn: (c) => {
      const row = db
        .query("SELECT ni.filename, ni.mime FROM note_images ni JOIN notes n ON n.id=ni.note_id WHERE ni.id=? AND n.username=?")
        .get(Number(c.params[0]), USER);
      const f = row ? `${UPLOADS}/${row.filename}` : null;
      if (!f || !existsSync(f)) return new Response("not found", { status: 404 });
      return new Response(Bun.file(f), {
        headers: { "Content-Type": row.mime, "Cache-Control": "private, max-age=86400" },
      });
    },
  },
];
