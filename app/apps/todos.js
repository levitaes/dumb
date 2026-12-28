// todos.js — the *shared* todo list app: reads and writes the main
// dashboard's sqlite file directly, same as notes. The phone view is only
// a tick list: rows toggle [ ] / [x], new tasks are a single text field.
// Completed/daily/pin exist in the pc app; the phone ignores them here.
import { Database } from "bun:sqlite";
import { readFileSync } from "node:fs";
import { esc } from "../lib/page.js";
import { settings } from "../lib/settings.js";

const DB_PATH = process.env.DASHBOARD_DB_PATH || "/dashboard/dashboard.db";

const db = new Database(DB_PATH, { create: false });
db.exec("PRAGMA journal_mode=WAL;");

const cols = db.query("PRAGMA table_info(todos)").all().map((c) => c.name);
for (const c of ["id", "username", "name", "done", "created_at"]) {
  if (!cols.includes(c)) throw new Error("todos table missing in dashboard db");
}

const config = JSON.parse(readFileSync("/app/config.json", "utf8"));
const USER = process.env.NOTES_USER || Object.keys(config.users || {})[0] || "levitaes";

export const path = "/todos";
export const meta = { desc: "shared with dashboard" };

const q = (sql, ...args) => db.query(sql).all(...args);
const getTodo = (id) => db.query("SELECT * FROM todos WHERE id=? AND username=?").get(id, USER);

// same lazy midnight sweep as the pc app, so done tasks still age into the
// pc's completed folder and old completed rows get purged. the phone list
// keeps showing them as [x] until then.
function sweepTodos(now = Date.now()) {
  const day = Math.floor(now / 86400000);
  db.query("UPDATE todos SET done=0, done_day=NULL WHERE username=? AND daily=1 AND done=1 AND (done_day IS NULL OR done_day<?)")
    .run(USER, day);
  db.query("UPDATE todos SET completed_at=? WHERE username=? AND daily=0 AND done=1 AND (done_day IS NULL OR done_day<?)")
    .run(now, USER, day);
  db.query("DELETE FROM todos WHERE username=? AND completed_at IS NOT NULL AND completed_at<=?")
    .run(USER, now - 30 * 86400000);
}

// pinned/daily/completed are pc features — the phone list ignores them and
// just shows every task as [ ] or [x], oldest first like the pc pending list.
function allTodos() {
  return q(
    "SELECT id, name, done FROM todos WHERE username=? ORDER BY created_at ASC, id ASC",
    USER
  );
}

const todoRow = (t) => {
  const mark = t.done ? "[x]" : "[ ]";
  return `<form class="togglerow" method="post" action="/todos/${t.id}/toggle"><button class="row" type="submit"><b>${esc(mark + " " + t.name)}</b></button></form>`;
};

export const routes = [
  {
    method: "GET",
    pattern: "/todos",
    fn: (c) => {
      sweepTodos();
      const list = allTodos();
      let body = "";
      if (!list.length) body += `<div class="body small">no tasks yet</div>`;
      for (const t of list) body += todoRow(t);
      const ui = settings.get("ui");
      return c.send({
        title: "todos",
        body,
        actions: [["new task", "/todos/new"]],
        css: `form.togglerow{padding:0;margin:0;}button.row{width:100%;text-align:left;background:none;color:${ui.fg};font:inherit;cursor:pointer;border:0;border-bottom:1px solid ${ui.line};}`,
      });
    },
  },
  {
    method: "GET",
    pattern: "/todos/new",
    fn: (c) => {
      return c.send({
        title: "new task",
        body: `
<form method="post" action="/todos/new">
<label>task</label><input type="text" name="name" value="">
<input type="submit" value="save">
</form>`,
        actions: [["tasks", "/todos"]],
      });
    },
  },
  {
    method: "POST",
    pattern: "/todos/new",
    fn: async (c) => {
      const name = ((await c.f("name")) || "").trim().slice(0, 200);
      if (!name) return c.redirect("/todos/new");
      db.query("INSERT INTO todos(username,name,done,daily,done_day,completed_at,pinned,created_at) VALUES(?,?,0,0,NULL,NULL,0,?)")
        .run(USER, name, Date.now());
      return c.redirect("/todos");
    },
  },
  {
    method: "POST",
    pattern: "/todos/:id/toggle",
    fn: (c) => {
      const t = getTodo(c.params[0]);
      if (!t) return c.redirect("/todos");
      const now = Date.now();
      if (t.done) {
        db.query("UPDATE todos SET done=0, done_day=NULL, completed_at=NULL WHERE id=? AND username=?").run(t.id, USER);
      } else {
        db.query("UPDATE todos SET done=1, done_day=?, completed_at=NULL WHERE id=? AND username=?")
          .run(Math.floor(now / 86400000), t.id, USER);
      }
      return c.redirect("/todos");
    },
  },
];
