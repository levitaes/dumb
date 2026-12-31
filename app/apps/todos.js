// todos.js: the *shared* todo list app: reads and writes the main
// dashboard's sqlite file directly, same as notes. den owns the table: every
// write here is one den itself makes, and nothing is written while viewing.
import { Database } from "bun:sqlite";
import { readFileSync } from "node:fs";
import { esc } from "../lib/page.js";
import { settings } from "../lib/settings.js";

const DB_PATH = process.env.DASHBOARD_DB_PATH || "/dashboard/dashboard.db";

const db = new Database(DB_PATH, { create: false });
db.exec("PRAGMA journal_mode=WAL;");
db.exec("PRAGMA busy_timeout=5000;");

const cols = db.query("PRAGMA table_info(todos)").all().map((c) => c.name);
for (const c of ["id", "username", "name", "done", "daily", "done_day", "completed_at", "pinned", "created_at"]) {
  if (!cols.includes(c)) throw new Error("todos table missing in dashboard db");
}

const config = JSON.parse(readFileSync("/app/config.json", "utf8"));
const USER = process.env.NOTES_USER || Object.keys(config.users || {})[0] || "levitaes";

export const path = "/todos";
export const meta = { desc: "shared with dashboard" };

const DAY = 86400000;
const KEEP = 30 * DAY;
// the same day number den uses for its midnight sweep
const today = () => Math.floor(Date.now() / DAY);
const getTodo = (id) => db.query("SELECT * FROM todos WHERE id=? AND username=?").get(id, USER);

// den resets dailies and files away done tasks only when it is opened. show
// the result here already, without writing it.
function lists() {
  const open = [], completed = [];
  const rows = db.query("SELECT * FROM todos WHERE username=? ORDER BY pinned DESC, created_at ASC, id ASC").all(USER);
  for (const t of rows) {
    const old = !!t.done && (t.done_day == null || t.done_day < today());
    if (t.completed_at) {
      if (t.completed_at > Date.now() - KEEP) completed.push(t);
    } else if (old && !t.daily) completed.push(t);
    else open.push({ ...t, done: old ? 0 : t.done ? 1 : 0 });
  }
  open.sort((a, b) => a.done - b.done); // done ones sink, the rest keeps its order
  completed.sort((a, b) => (b.completed_at || Date.now()) - (a.completed_at || Date.now()));
  return { open, completed };
}

// the home screen counts the pinned tasks that are still open
export const count = () => lists().open.filter((t) => t.pinned && !t.done).length;

function css() {
  const ui = settings.get("ui");
  return `.task{display:flex;border-bottom:1px solid ${ui.line};}
.task a{display:flex;flex:1;align-items:center;min-height:${Number(ui.row_height) || 36}px;padding:6px 10px;color:${ui.fg};}
.task a.done{color:${ui.dim};}
.tag{color:${ui.dim};font-size:0.79em;}`;
}

const label = (t) => `${t.pinned ? "* " : ""}${esc(t.name)}${t.daily ? ' <span class="tag">daily</span>' : ""}`;
// one row: a task leads to its own page
const row = (t) =>
  `<div class="task"><a${t.done ? ' class="done"' : ""} href="/todos/${t.id}"><span>${label(t)}</span></a></div>`;

// a button that asks for one state, so sending it twice changes nothing
const choice = (t, action, field, value, text) =>
  `<form method="post" action="/todos/${t.id}/${action}"><input type="hidden" name="${field}" value="${value}"><input type="submit" value="${text}"></form>`;

export const routes = [
  {
    method: "GET",
    pattern: "/todos",
    fn: (c) => {
      const { open, completed } = lists();
      let body = open.map(row).join("");
      if (!open.length) body = `<div class="body small">no tasks</div>`;
      body += `<form method="post" action="/todos/new">
<label>new task</label><input type="text" name="name" value="">
<label><input type="checkbox" name="daily" value="1"> daily</label>
<input type="submit" value="add">
</form>`;
      const actions = completed.length ? [[`completed (${completed.length})`, "/todos/completed"]] : [];
      return c.send({ title: "todos", body, actions, css: css() });
    },
  },
  {
    method: "GET",
    pattern: "/todos/completed",
    fn: (c) => {
      const { completed } = lists();
      const body = completed.length
        ? `<div class="body small">select to restore or delete. den removes these after 30 days.</div>` +
          completed.map((t) => row({ ...t, done: 0 })).join("")
        : `<div class="body small">nothing completed</div>`;
      return c.send({ title: "completed", body, actions: [["tasks", "/todos"]], css: css() });
    },
  },
  {
    method: "POST",
    pattern: "/todos/new",
    fn: async (c) => {
      const name = ((await c.f("name")) || "").trim().slice(0, 200);
      if (!name) return c.redirect("/todos");
      db.query("INSERT INTO todos(username,name,daily,created_at) VALUES(?,?,?,?)")
        .run(USER, name, (await c.f("daily")) ? 1 : 0, Date.now());
      return c.redirect("/todos");
    },
  },
  {
    // the page says which state it wants, so sending it twice changes nothing
    method: "POST",
    pattern: "/todos/:id/toggle",
    fn: async (c) => {
      const want = await c.f("done");
      if (want !== "0" && want !== "1") return c.redirect("/todos");
      const done = Number(want);
      db.query("UPDATE todos SET done=?, done_day=?, completed_at=NULL WHERE id=? AND username=?")
        .run(done, done ? today() : null, c.params[0], USER);
      return c.redirect("/todos");
    },
  },
  {
    method: "GET",
    pattern: "/todos/:id",
    fn: (c) => {
      const { open, completed } = lists();
      const match = (x) => String(x.id) === c.params[0];
      const current = open.find(match);
      const t = current || completed.find(match);
      if (!t) return c.redirect("/todos");
      const choices = current
        ? choice(t, "toggle", "done", t.done ? 0 : 1, t.done ? "not done" : "complete") +
          choice(t, "pin", "pinned", t.pinned ? 0 : 1, t.pinned ? "remove priority" : "prioritize") +
          choice(t, "daily", "daily", t.daily ? 0 : 1, t.daily ? "remove daily" : "make daily")
        : `<form method="post" action="/todos/${t.id}/restore"><input type="submit" value="restore"></form>`;
      // delete comes last and still asks first
      const from = current ? "" : `<input type="hidden" name="from" value="completed">`;
      return c.send({
        title: "task",
        body: `<div class="body"><b>${label(t)}</b></div><div class="choices">${choices}<form method="get" action="/todos/${t.id}/delete">${from}<input type="submit" value="delete"></form></div>`,
        css: css() + ".choices{padding:0 10px;}.choices form{display:inline-block;padding:0;margin:0 6px 0 0;}",
        actions: [current ? ["tasks", "/todos"] : ["completed", "/todos/completed"]],
      });
    },
  },
  {
    method: "POST",
    pattern: "/todos/:id/pin",
    fn: async (c) => {
      const want = await c.f("pinned");
      if (want !== "0" && want !== "1") return c.redirect("/todos");
      db.query("UPDATE todos SET pinned=? WHERE id=? AND username=?").run(Number(want), c.params[0], USER);
      return c.redirect("/todos");
    },
  },
  {
    method: "POST",
    pattern: "/todos/:id/daily",
    fn: async (c) => {
      const want = await c.f("daily");
      if (want !== "0" && want !== "1") return c.redirect("/todos");
      // a daily ticked before today shows as open. keep it open when it stops being daily
      db.query("UPDATE todos SET done=0, done_day=NULL WHERE id=? AND username=? AND daily=1 AND done=1 AND (done_day IS NULL OR done_day<?)")
        .run(c.params[0], USER, today());
      db.query("UPDATE todos SET daily=? WHERE id=? AND username=?").run(Number(want), c.params[0], USER);
      return c.redirect("/todos");
    },
  },
  {
    method: "POST",
    pattern: "/todos/:id/restore",
    fn: (c) => {
      db.query("UPDATE todos SET done=0, done_day=NULL, completed_at=NULL WHERE id=? AND username=?")
        .run(c.params[0], USER);
      return c.redirect("/todos");
    },
  },
  {
    // deleting is permanent, as in den, so it asks first
    method: ["GET", "POST"],
    pattern: "/todos/:id/delete",
    fn: (c) => {
      const back = c.q.get("from") === "completed" ? "/todos/completed" : "/todos";
      const t = getTodo(c.params[0]);
      if (!t) return c.redirect(back);
      if (c.method === "POST") {
        db.query("DELETE FROM todos WHERE id=? AND username=?").run(t.id, USER);
        return c.redirect(back);
      }
      return c.send({
        title: "delete task",
        body: `<div class="body"><b>${esc(t.name)}</b></div>
<form method="post" action="/todos/${t.id}/delete${back === "/todos" ? "" : "?from=completed"}"><input type="submit" value="delete"></form>`,
        actions: [[back === "/todos" ? "tasks" : "completed", back]],
      });
    },
  },
];
