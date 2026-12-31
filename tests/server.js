// server.js: basic checks for mail text, board comments, login, pairing, notes, todos and settings.
// start it with tests/run.sh, which provides a temporary app, data and database.
import { Database } from "bun:sqlite";
import { randomBytes, scryptSync } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { parseEmail } from "/app/lib/mime.js";
import { parseComments } from "/app/lib/redlib.js";

const BASE = "http://127.0.0.1:3000";
let pass = 0, fail = 0;
const check = (label, ok) => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}`);
  ok ? pass++ : fail++;
};

const salt = randomBytes(16).toString("hex");
const hash = scryptSync("test-password", Buffer.from(salt, "hex"), 64).toString("hex");
writeFileSync("/app/config.json", JSON.stringify({ session_days: 90, users: { tester: { salt, hash } } }));
const db = new Database("/dashboard/dashboard.db", { create: true });
db.exec(readFileSync("/schema.sql", "utf8"));

const child = Bun.spawn(["bun", "run", "/app/server.js"], { cwd: "/app", stdout: "inherit", stderr: "inherit" });

let sid = "";
const get = (path) => fetch(BASE + path, { headers: sid ? { Cookie: `sid=${sid}` } : {}, redirect: "manual" });
const post = (path, fields) => fetch(BASE + path, {
  method: "POST",
  headers: sid ? { Cookie: `sid=${sid}` } : {},
  body: new URLSearchParams(fields),
  redirect: "manual",
});
const sidOf = (r) => (r.headers.get("set-cookie") || "").match(/sid=([a-f0-9]{64})/)?.[1] || "";

async function up() {
  for (let i = 0; i < 100; i++) {
    try { await fetch(BASE + "/login"); return true; } catch { await Bun.sleep(100); }
  }
  return false;
}

async function run() {
  check("server starts", await up());

  // html mail to text
  const text = (html) => parseEmail(Buffer.from(`Content-Type: text/html; charset=utf-8\r\n\r\n${html}`)).body;
  check("style, script and title contents are dropped", text("<title>t</title><style>.a{color:red}</style><script>var a;</script><p>Hello</p>") === "Hello");
  check("comments are dropped", text("<!--[if mso]><style>td{}</style><![endif]--><!-- a > b --><p>Hello</p>") === "Hello");
  check("content between conditional comments stays", text("<!--[if !mso]><!--><p>Hello</p><!--<![endif]-->") === "Hello");
  check("a bracket in an attribute does not leak", text(`<img alt="Home > Deals" src='x.png'><p>Hello</p>`) === "Hello");
  check("named entities are decoded", text("<p>It&rsquo;s &euro;5&zwnj; &amp;lt;</p>") === "It\u2019s \u20ac5 &lt;");
  check("a bare less than sign stays", text("<p>1 < 2</p>") === "1 < 2");
  check("a large style block does not crowd out the text", text(`<style>${".x{}".repeat(5000)}</style><p>Hello</p>`) === "Hello");

  // board comments, from a page shaped like redlib's
  const one = (author, text, replies = "") => `<div class="comment"><div class="comment_left"><p class="comment_score">7</p></div><details class="comment_right"><summary><a class="comment_author">u/${author}</a></summary><div class="comment_body "><div class="md"><p>${text}</p></div></div><blockquote class="replies">${replies}</blockquote></details></div>`;
  const threads = [
    one("AutoModerator", "rules"),
    one("a", "first", one("b", "[removed]") + one("c", "best reply") + one("d", "second reply")),
    one("e", "x".repeat(900)),
    one("f", `hi <span class="md-spoiler-text">secret</span>`),
    ...["g", "h", "i", "j"].map((n) => one(n, n)),
  ];
  const found = parseComments(`<div class="post"></div>${threads.map((t) => `<div class="thread">${t}</div>`).join("")}`);
  check("five comments, bot notices skipped", found.map((m) => m.author).join() === "a,e,f,g,h");
  check("only the first real reply is kept", found[0].reply?.text === "best reply" && found[1].reply === null);
  check("long comments are cut", found[1].text.length === 401);
  check("spoilers stay hidden", found[2].text === "hi (spoiler)");
  let refused = false;
  try { parseComments("<h1>checking your browser</h1>"); } catch { refused = true; }
  check("a block page is an error, not an empty list", refused);

  // login
  let r = await get("/notes");
  check("logged out visitors go to login", r.status === 302 && r.headers.get("location") === "/login");
  r = await post("/login", { username: "tester", password: "wrong" });
  check("wrong password gives no session", !sidOf(r) && (await r.text()).includes("invalid username or password"));
  r = await post("/login", { username: "tester", password: "test-password" });
  sid = sidOf(r);
  check("right password gives a session", r.status === 302 && !!sid);
  const home = await (await get("/")).text();
  check("home lists notes and todos", home.includes("/notes") && home.includes("/todos"));

  // todos
  check("empty todo list has a message", (await (await get("/todos")).text()).includes("no tasks yet"));
  await post("/todos/new", { name: "   " });
  check("blank task is not saved", db.query("SELECT COUNT(*) n FROM todos").get().n === 0);
  await post("/todos/new", { name: "milk <b>" });
  const todo = db.query("SELECT * FROM todos").get();
  check("task is saved for the user", todo?.name === "milk <b>" && todo.username === "tester");
  check("task name is escaped", (await (await get("/todos")).text()).includes("milk &lt;b&gt;"));
  await post(`/todos/${todo.id}/done`, {});
  check("done task is marked in the database", db.query("SELECT done FROM todos WHERE id=?").get(todo.id).done === 1);
  check("done task leaves the phone list", !(await (await get("/todos")).text()).includes("milk"));

  // notes
  await post("/notes/new", { title: "", body: "x", tags: "" });
  check("note without a title is not saved", db.query("SELECT COUNT(*) n FROM notes").get().n === 0);
  await post("/notes/new", { title: "first", body: "- one", tags: "Work" });
  const note = db.query("SELECT * FROM notes").get();
  check("note is saved with its tag", note?.title === "first" && note.tags === "Work");
  check("list lines render as bullets", (await (await get(`/notes/${note.id}`)).text()).includes("<li>one</li>"));
  await post(`/notes/${note.id}/edit`, { title: "second", body: "two", tags: "Work" });
  check("edit changes the note", db.query("SELECT title FROM notes WHERE id=?").get(note.id).title === "second");
  check("edits are kept in the history", db.query("SELECT COUNT(*) n FROM note_hist WHERE note_id=?").get(note.id).n === 2);
  await post(`/notes/${note.id}/delete`, {});
  check("delete keeps the row in the trash", db.query("SELECT deleted_at FROM notes WHERE id=?").get(note.id).deleted_at > 0);
  check("trashed note is hidden on the phone", (await get(`/notes/${note.id}`)).status === 302);

  // settings
  const saved = () => JSON.parse(readFileSync("/data/settings.json", "utf8")).boards;
  await post("/settings/boards", { subreddits: "r/one\ntwo", default_sort: "new", instance: "https://example.com/" });
  check("valid settings are saved", saved().subreddits.join() === "one,two" && saved().instance === "https://example.com");
  r = await post("/settings/boards", { subreddits: "three", default_sort: "hot", instance: "not a url" });
  const form = await r.text();
  check("invalid settings show an error and keep the input", form.includes("invalid instance url") && form.includes("three"));
  check("invalid settings do not replace saved ones", saved().subreddits.join() === "one,two");

  // logout and pairing
  await get("/logout");
  check("logout ends the session", (await get("/")).headers.get("location") === "/login");
  sid = "";
  writeFileSync("/data/pairpin.json", JSON.stringify({ pin: "1234", expires: Date.now() / 1000 - 1 }));
  check("expired pin is refused", !sidOf(await post("/pin", { pin: "1234" })));
  writeFileSync("/data/pairpin.json", JSON.stringify({ pin: "1234", expires: Date.now() / 1000 + 60 }));
  check("valid pin gives a session", !!sidOf(await post("/pin", { pin: "1234" })));
  check("pin works only once", !existsSync("/data/pairpin.json") && !sidOf(await post("/pin", { pin: "1234" })));
}

try {
  await run();
} catch (e) {
  console.log("FAIL  test run stopped:", e);
  fail++;
}
child.kill();
console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
