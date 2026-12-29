// todos.js — the *shared* todo list app: reads and writes the main
// dashboard's sqlite file directly, same as notes. The phone shows only the
// pending list as plain names: tapping a row marks it done in den, which
// gives it the ✓ there, and hides it from the phone immediately. The phone
// ignores den's completed archive; archiving/purging is den's job.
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

// the phone is agnostic to den's completed archive: only not-done, not
// archived tasks are listed. pinned/daily/completed stay pc features.
function allTodos() {
  return q(
    "SELECT id, name FROM todos WHERE username=? AND done=0 AND completed_at IS NULL ORDER BY created_at ASC, id ASC",
    USER
  );
}

const todoRow = (t) => {
  return `<form class="togglerow" method="post" action="/todos/${t.id}/done"><button class="row" type="submit"><b>${esc(t.name)}</b></button></form>`;
};

export const routes = [
  {
    method: "GET",
    pattern: "/todos",
    fn: (c) => {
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
    // tapping a task completes it in den — done=1 is the ✓ there. dumb
    // hides it right away because the list only shows done=0 rows. den's
    // own day sweep may later move it to the pc completed archive.
    method: "POST",
    pattern: "/todos/:id/done",
    fn: (c) => {
      const t = getTodo(c.params[0]);
      if (!t) return c.redirect("/todos");
      db.query("UPDATE todos SET done=1, done_day=?, completed_at=NULL WHERE id=? AND username=?")
        .run(Math.floor(Date.now() / 86400000), t.id, USER);
      return c.redirect("/todos");
    },
  },
];
