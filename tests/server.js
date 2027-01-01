// server.js: basic checks for mail text, board comments, discord, login, pairing, notes, todos and settings and calendar.
// start it with tests/run.sh, which provides a temporary app, data and database.
import { Database } from "bun:sqlite";
import { generateKeyPairSync, randomBytes, scryptSync, sign } from "node:crypto";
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

// a stand in for Discord that remembers channels, messages and every call
const keys = generateKeyPairSync("ed25519");
const fake = { channels: [], messages: {}, calls: [], next: 1000n, everyone: String((1n << 10n) | (1n << 11n)) };
const newId = () => String(((fake.next++) << 22n));
Bun.serve({
  port: 4010,
  async fetch(req) {
    const path = new URL(req.url).pathname;
    const body = req.method === "GET" ? null : await req.json();
    fake.calls.push({ method: req.method, path, body });
    let m;
    if (path === "/users/@me") return Response.json({ id: "1" });
    if (path === "/guilds/77/roles") return Response.json([{ id: "77", permissions: fake.everyone }]);
    if (path === "/guilds/77/channels" && req.method === "GET")
      return fake.limited ? Response.json({ retry_after: 20 }, { status: 429 }) : Response.json(fake.channels);
    if (path === "/guilds/77/channels") { const ch = { id: newId(), ...body }; fake.channels.push(ch); return Response.json(ch); }
    if ((m = path.match(/^\/channels\/(\d+)\/messages$/))) {
      const list = (fake.messages[m[1]] ||= []);
      if (req.method === "GET") {
        const q = new URL(req.url).searchParams, before = q.get("before");
        const newest = [...list].reverse().filter((x) => !before || BigInt(x.id) < BigInt(before));
        return Response.json(newest.slice(0, Number(q.get("limit")) || 50));
      }
      const msg = { id: newId(), author: { id: "1" }, ...body };
      list.push(msg);
      return Response.json(msg);
    }
    if ((m = path.match(/^\/channels\/(\d+)$/))) {
      const ch = fake.channels.find((x) => x.id === m[1]);
      Object.assign(ch, body);
      return Response.json(ch);
    }
    return Response.json({});
  },
});
Object.assign(process.env, {
  DISCORD_API: "http://127.0.0.1:4010", DISCORD_BOT_TOKEN: "test", DISCORD_GUILD_ID: "77",
  DISCORD_PUBLIC_KEY: keys.publicKey.export({ format: "der", type: "spki" }).subarray(-32).toString("hex"),
});

// a stand in for google calendar and a public apple calendar link
const feed = ["BEGIN:VCALENDAR", "X-WR-CALNAME:home\\, fam", " ily",
  "BEGIN:VEVENT", "UID:a1", "SUMMARY:gym", "DTSTART;TZID=Europe/Berlin:20300326T170000", "DTEND;TZID=Europe/Berlin:20300326T180000",
  "RRULE:FREQ=WEEKLY;UNTIL=20300423T215959Z", "EXDATE;TZID=Europe/Berlin:20300409T170000",
  "BEGIN:VALARM", "DESCRIPTION:alarm text", "END:VALARM", "END:VEVENT",
  "BEGIN:VEVENT", "UID:a1", "SUMMARY:gym moved", "RECURRENCE-ID;TZID=Europe/Berlin:20300416T170000",
  "DTSTART;TZID=Europe/Berlin:20300417T190000", "DTEND;TZID=Europe/Berlin:20300417T200000", "END:VEVENT",
  "BEGIN:VEVENT", "UID:a2", "SUMMARY:birth", " day\\, mum", "DTSTART;VALUE=DATE:19900420", "RRULE:FREQ=YEARLY", "END:VEVENT",
  "BEGIN:VEVENT", "UID:a3", "SUMMARY:rent", "DTSTART;VALUE=DATE:20300125", "RRULE:FREQ=MONTHLY;BYDAY=-1FR;COUNT=4", "END:VEVENT",
  "END:VCALENDAR"].join("\r\n");
Bun.serve({
  port: 4011,
  fetch(req) {
    const path = new URL(req.url).pathname;
    if (path === "/token") return Response.json({ access_token: "t", expires_in: 3600 });
    if (path === "/feed.ics") return new Response(feed);
    if (path === "/calendar/v3/users/me/calendarList")
      return Response.json({ items: [{ id: "main", selected: true, summary: "me@example.com" }, { id: "uni", selected: true, summary: "x", summaryOverride: "uni" }, { id: "sub", selected: true, summary: "https://cal.example.org:443/export?hash=private" }, { id: "off" }] });
    if (path === "/calendar/v3/calendars/main/events") return Response.json({ items: [
      { id: "g1", summary: "dentist", start: { dateTime: "2030-03-05T09:00:00+01:00" }, end: { dateTime: "2030-03-05T10:00:00+01:00" } },
      { id: "g2", summary: "trip", start: { date: "2030-03-10" }, end: { date: "2030-03-12" } },
    ] });
    if (path === "/calendar/v3/calendars/sub/events") return Response.json({ items: [
      { id: "s1", summary: "exam", start: { date: "2030-05-08" }, end: { date: "2030-05-09" } },
    ] });
    if (path === "/calendar/v3/calendars/uni/events") return Response.json({ items: [
      { id: "u2", summary: "birthday, mum", start: { date: "2030-04-20" }, end: { date: "2030-04-21" } },
      { id: "u1", summary: "lecture", location: "room 1", start: { dateTime: "2030-05-07T10:00:00+02:00" }, end: { dateTime: "2030-05-07T12:00:00+02:00" } },
    ] });
    return Response.json({ items: [{ id: "x", summary: "hidden calendar", start: { date: "2030-05-07" } }] });
  },
});
Object.assign(process.env, {
  GOOGLE_API: "http://127.0.0.1:4011", GOOGLE_REFRESH_TOKEN: "test",
  APPLE_CALENDAR_URLS: "http://127.0.0.1:4011/feed.ics",
});

// a stand in for open meteo
const sky = { rain: [0, 10, 70], code: [3, 3, 95], temp: [5, 4, -1] };
Bun.serve({
  port: 4012,
  fetch() {
    return Response.json({
      current: { time: "2030-01-01T10:00", temperature_2m: 5, precipitation: 0, weather_code: 3, pressure_msl: 1001 },
      current_units: { temperature_2m: "C", precipitation: "mm", pressure_msl: "hPa" },
      hourly: {
        time: ["2030-01-01T10:00", "2030-01-01T11:00", "2030-01-01T12:00"],
        temperature_2m: sky.temp, precipitation_probability: sky.rain, weather_code: sky.code,
      },
      hourly_units: { temperature_2m: "C", precipitation_probability: "%" },
    });
  },
});
process.env.WEATHER_API = "http://127.0.0.1:4012";

// a stand in for gdir: one direct train, one with a tight change, one unknown
const li = (head, text) => `<li><strong>${head}</strong> ${text}\n</li>`;
const route = (title, items) => `<h2>${title} Darmstadt Hauptbahnhof, 64283 Darmstadt, Germany -> Frankfurt (Main) Hauptbahnhof, 60329 Frankfurt, Germany 27.9km</h2><ul>${items.join("")}</ul>`;
const rides = [
  route("3:05&#8239;PM-3:27&#8239;PM (T)", [li("2mins", "Walk to Darmstadt Hauptbahnhof 93m"),
    li("3:07&#8239;PM-3:25&#8239;PM", "DARMSTADT HAUPTBAHNHOF board Re60 train towards Frankfurt (Main) Hbf alight at FRANKFURT (MAIN) HAUPTBAHNHOF")]),
  route("11:41&#8239;PM-12:12&#8239;AM (T)", [
    li("11:41&#8239;PM-11:52&#8239;PM", "DARMSTADT HAUPTBAHNHOF board Rb68 train towards Frankfurt alight at LANGEN BAHNHOF"),
    li("11:56&#8239;PM-12:12&#8239;AM", "LANGEN BAHNHOF board S3 commuter train towards Bad Soden alight at FRANKFURT (MAIN) HAUPTBAHNHOF")]),
  route("4:00&#8239;PM-4:30&#8239;PM (T)", [li("4:00&#8239;PM", "Hop on the S6 somehow")]),
].join("");
Bun.serve({ port: 4013, fetch: () => new Response(`<html><body>${rides}</body></html>`) });
process.env.GDIR_URL = "http://127.0.0.1:4013/";

// a stand in for geoapify: a far town, a near one with the same name, a route
// and a picture
const spot = (formatted, city, lat, lon) => ({ formatted, address_line1: city, city, lat, lon, result_type: "city" });
Bun.serve({
  port: 4019,
  fetch(req) {
    const u = new URL(req.url);
    if (u.pathname === "/v1/geocode/autocomplete") {
      const t = u.searchParams.get("text");
      if (t === "nowhere") return Response.json({ results: [] });
      return Response.json({ results: [
        spot(`${t}, RP, Germany`, t, 50.4, 7.6),
        spot(`${t}, HE, Germany`, t, 49.87, 8.66),
      ] });
    }
    if (u.pathname === "/v1/routing") return Response.json({ features: [{
      properties: { distance: 1200, time: 900, legs: [{ steps: [{ distance: 1200, instruction: { text: "Walk north." } }] }] },
      geometry: { coordinates: [[[8.66, 49.87], [8.67, 49.88]]] },
    }] });
    if (u.pathname === "/v1/staticmap") return new Response("picture");
    return new Response("", { status: 404 });
  },
});
Object.assign(process.env, { GEOAPIFY_URL: "http://127.0.0.1:4019", GEOAPIFY_API_KEY: "test-key" });
// a place as the earlier maps saved it
await Bun.write("/data/settings.json", JSON.stringify({ maps: { places: [{ name: "64665 Oldstreet 1" }] } }));

const child = Bun.spawn(["bun", "run", "/app/server.js"], { cwd: "/app", env: process.env, stdout: "inherit", stderr: "inherit" });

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
  const todos = async (path = "/todos") => (await get(path)).text();
  const rowOf = (name) => db.query("SELECT * FROM todos WHERE name=?").get(name);
  const dayNow = Math.floor(Date.now() / 86400000);
  check("empty todo list has a message", (await todos()).includes("no tasks"));
  await post("/todos/new", { name: "   " });
  check("blank task is not saved", db.query("SELECT COUNT(*) n FROM todos").get().n === 0);
  await post("/todos/new", { name: "milk <b>" });
  const milk = rowOf("milk <b>");
  check("task is saved for the user", milk?.username === "tester" && milk.done === 0 && milk.daily === 0 && milk.pinned === 0);
  check("task name is escaped", (await todos()).includes("milk &lt;b&gt;"));
  await post(`/todos/${milk.id}/toggle`, { done: "1" });
  await post(`/todos/${milk.id}/toggle`, { done: "1" });
  check("ticking twice leaves it ticked", rowOf("milk <b>").done === 1 && rowOf("milk <b>").done_day === dayNow);
  check("a done task stays on the list", (await todos()).includes('class="done" href="/todos/' + milk.id + '"><span>milk'));
  await post(`/todos/${milk.id}/toggle`, { done: "0" });
  check("it can be unticked", rowOf("milk <b>").done === 0 && rowOf("milk <b>").done_day === null);
  await post(`/todos/${milk.id}/toggle`, {});
  check("a request without a state changes nothing", rowOf("milk <b>").done === 0);

  await post("/todos/new", { name: "vitamins", daily: "1" });
  db.query("UPDATE todos SET done=1, done_day=? WHERE name IN ('vitamins', 'milk <b>')").run(dayNow - 1);
  const stored = JSON.stringify(db.query("SELECT * FROM todos").all());
  const morning = await todos();
  check("yesterday's daily shows as open again", morning.includes('<span>vitamins'));
  check("yesterday's done task moves to completed", !morning.includes("milk") && morning.includes("completed (1)"));
  check("viewing writes nothing", JSON.stringify(db.query("SELECT * FROM todos").all()) === stored);
  check("completed tasks are listed", (await todos("/todos/completed")).includes("milk"));
  await post(`/todos/${milk.id}/restore`, {});
  check("restore reopens it", rowOf("milk <b>").done === 0 && rowOf("milk <b>").completed_at === null);

  const vit = rowOf("vitamins");
  const taskPage = () => todos(`/todos/${vit.id}`);
  const first = await taskPage();
  check("a task has its own page", ["complete", "prioritize", "remove daily"].every((v) => first.includes(`value="${v}"`)));
  await post(`/todos/${vit.id}/daily`, { daily: "0" });
  check("removing daily keeps an open task open", rowOf("vitamins").daily === 0 && rowOf("vitamins").done === 0 && (await todos()).includes("<span>vitamins"));
  await post(`/todos/${vit.id}/daily`, { daily: "1" });
  check("a task can be made daily", rowOf("vitamins").daily === 1);
  await post(`/todos/${vit.id}/pin`, { pinned: "1" });
  check("a task can be prioritized", rowOf("vitamins").pinned === 1 && (await taskPage()).includes('value="remove priority"'));
  await post(`/todos/${vit.id}/pin`, { pinned: "0" });
  check("priority can be removed", rowOf("vitamins").pinned === 0);
  check("the list has no delete link", !(await todos()).includes("/delete"));
  check("delete sits last on the task page", /value="make daily|remove daily"/.test(await taskPage()) && (await taskPage()).lastIndexOf('value="delete"') > (await taskPage()).lastIndexOf('value="remove daily"'));
  db.query("UPDATE todos SET completed_at=? WHERE id=?").run(Date.now(), vit.id);
  const filed = await taskPage();
  check("a completed task can be restored or deleted", filed.includes('value="restore"') && filed.includes('value="delete"') && !filed.includes('value="prioritize"'));
  db.query("UPDATE todos SET completed_at=NULL WHERE id=?").run(vit.id);
  await get(`/todos/${milk.id}/delete`);
  check("opening the delete page keeps the task", !!rowOf("milk <b>"));
  db.query("INSERT INTO todos(username,name,created_at) VALUES('other','not mine',1)").run();
  await post(`/todos/${rowOf("not mine").id}/delete`, {});
  await post(`/todos/${rowOf("not mine").id}/toggle`, { done: "1" });
  await post(`/todos/${rowOf("not mine").id}/pin`, { pinned: "1" });
  await post(`/todos/${rowOf("not mine").id}/daily`, { daily: "1" });
  check("another user's task can not be touched", rowOf("not mine")?.done === 0 && rowOf("not mine").pinned === 0 && rowOf("not mine").daily === 0);
  await post(`/todos/${milk.id}/delete`, {});
  check("delete removes only that task", !rowOf("milk <b>") && !!rowOf("vitamins"));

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

  // calendar
  const cal = async (path) => (await get(path)).text();
  const events = () => db2.query("SELECT * FROM events").all();
  const db2 = new Database("/data/dumb.db");
  await post("/calendar/new", { title: " ", date: "2030-03-05", time: "", description: "" });
  await post("/calendar/new", { title: "x", date: "2030-02-30", time: "", description: "" });
  await post("/calendar/new", { title: "x", date: "2030-03-05", time: "25:00", description: "" });
  check("invalid events are not saved", events().length === 0);
  await post("/calendar/new", { title: "cake <b>", date: "2030-03-05", time: "930", description: "" });
  const ev = events()[0];
  check("an event is saved with a tidy time", ev?.time === "09:30");
  let month = await cal("/calendar?date=2030-03-05");
  check("the day shows own and google events", month.includes("cake &lt;b&gt;") && month.includes("dentist"));
  const table = (html) => html.match(/<table class="cal[\s\S]*?<\/table>/)[0];
  check("the month is one link until it is opened", month.includes('href="/calendar?date=2030-03-05&amp;pick=1"><table') && !table(month).includes("<a "));
  const picking = await cal("/calendar?date=2030-03-05&pick=1");
  check("the opened month links each day and is wider than the screen", table(picking).includes('href="/calendar?date=2030-03-17"') && picking.includes('<div class="stretch">') && !month.includes('<div class="stretch">') && !picking.includes("pick=1"));
  check("the month starts on the right weekday", month.includes("<tr><td></td><td></td><td></td><td></td><td><span"));
  check("days with events are marked", month.split("\u2022").length - 1 === 5);
  check("a two day event shows on its last day", (await cal("/calendar?date=2030-03-11")).includes("trip"));
  check("and not on the day after", !(await cal("/calendar?date=2030-03-12")).includes("trip</span>"));
  await post(`/calendar/local/${ev.id}`, { title: "pie", date: "2030-03-06", time: "", description: "bring plates" });
  month = await cal("/calendar?date=2030-03-06");
  check("edit moves the event", month.includes("pie") && month.includes("bring plates") && month.includes("all day"));
  await post("/calendar/new", { title: "soon", date: new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10), time: "", description: "" });
  check("agenda lists coming events", (await cal("/calendar/agenda")).includes("soon"));
  await get(`/calendar/local/${ev.id}/delete`);
  check("opening the delete page keeps the event", events().length === 2);
  await post(`/calendar/local/${ev.id}/delete`, {});
  check("delete removes the event", events().length === 1);

  // other calendars
  const day = (d) => cal(`/calendar?date=${d}`);
  const may = await day("2030-05-07");
  check("ticked google calendars show, others do not", may.includes("lecture") && !may.includes("hidden calendar"));
  const link = may.match(/\/calendar\/event\/\w+\?date=2030-05-07/)?.[0];
  check("an outside event opens", !!link && (await cal(link)).includes("room 1"));
  check("a weekly repeat keeps its clock time over summer time", (await day("2030-04-02")).includes("<b>17:00</b> gym"));
  check("a skipped date stays empty", !(await day("2030-04-09")).includes("gym</span>"));
  check("a moved date moves", !(await day("2030-04-16")).includes("gym</span>") && (await day("2030-04-17")).includes("<b>19:00</b> gym moved"));
  check("a repeat ends", !(await day("2030-04-30")).includes("gym</span>"));
  check("yearly events and folded lines work", (await day("2030-04-20")).includes("birthday, mum"));
  const named = (html, name) => html.includes(`<span class="small">${name}</span>`);
  check("apple events carry their calendar name", named(await day("2030-04-02"), "home, family"));
  check("google events carry their calendar name", named(may, "uni") && named(await day("2030-03-05"), "me"));
  check("a calendar named by its link shows only the host", named(await day("2030-05-08"), "cal.example.org") && !(await day("2030-05-08")).includes("hash=private"));
  check("a shared event names both calendars", named(await day("2030-04-20"), "uni, home, family"));
  check("monthly repeats stop after their count", (await day("2030-04-26")).includes("rent") && !(await day("2030-05-31")).includes("rent"));
  check("alarm text is not the description", !(await day("2030-04-02")).includes("alarm text"));

  // weather
  const sunny = await cal("/weather");
  check("coming rain is announced", sunny.includes("rain likely from 12:00 (70%)"));
  check("special weather is called out", sunny.includes("thunderstorm at 12:00 | frost"));
  check("details are not on the main page", !sunny.includes("1001hPa") && sunny.includes("/weather/nerd"));
  check("nerd stats show the details", (await cal("/weather/nerd")).includes("1001hPa"));
  Object.assign(sky, { rain: [0, 5, 10], code: [1, 1, 1], temp: [5, 5, 5] });
  const calm = await cal("/weather/refresh");
  check("a dry forecast stays calm", calm.includes("no rain expected for 3h") && !calm.includes("panel hot\""));

  // directions
  const trip = "/maps/go?from=%3B%3Ba%3Ba&to=%3B%3Bb%3Bb&mode=transit";
  const list = await cal(trip);
  check("connections are listed with 24 hour times", list.includes("15:07 -> 15:25</b> 18 min") && list.includes("direct"));
  check("train names are highlighted", list.includes('<span class="hot">RE60</span>') && list.includes('<span class="hot">S3</span>'));
  check("an unknown route is shown as written", list.includes("Hop on the") && list.includes('<span class="hot">S6</span>'));
  const picked = await cal(`${trip}&pick=${encodeURIComponent("23:41-00:12-RB68+S3")}`);
  check("a tight change over midnight stands out", picked.includes('walk hot">change in Langen Bahnhof, 4 min'));
  check("a missing connection falls back to the list", (await cal(`${trip}&pick=nope`)).includes("that connection is gone"));
  check("no middle dots or arrow symbols", !/[\u00b7\u2192]/.test(list + picked));

  // front page, saved places and search
  const front = await cal("/maps");
  check("daily trains come before the places", front.indexOf("/maps/train?n=0") > 0 && front.indexOf("/maps/train?n=0") < front.indexOf("where to?"));
  check("a place saved as text is looked up and keeps its name", front.includes("<b>Oldstreet 1</b>"));
  const train = await cal("/maps/train?n=0");
  check("a daily train shows only connections", train.includes("15:07 -> 15:25") && !train.includes("show map") && !train.includes("save goal"));
  check("an unknown train goes to the front page", (await get("/maps/train?n=9")).headers.get("location") === "/maps");
  const results = await cal("/maps/find?q=Alsbach");
  check("the nearby match is listed first", results.indexOf("HE%2C") > 0 && results.indexOf("HE%2C") < results.indexOf("RP%2C"));
  check("an empty search says so", (await cal("/maps/find?q=nowhere")).includes("nothing found"));
  const cafe = "49.9;8.7;x;Cafe Road 2, Germany";
  await get(`/maps/save?${new URLSearchParams({ p: cafe, name: "cafe" })}`);
  check("a saved place is on the front page", (await cal("/maps")).includes("<b>cafe</b>"));
  const from = await cal(`/maps/from?to=${encodeURIComponent(cafe)}`);
  check("a trip starts from another saved place", from.includes("from where?") && from.includes("Oldstreet 1") && from.includes("/maps/go?"));
  const walk = await cal(`/maps/go?${new URLSearchParams({ from: "49.87;8.66;a;a", to: cafe, mode: "walk" })}`);
  check("a walk shows steps and a picture", walk.includes("Walk north.") && walk.includes("/maps/img?") && walk.includes("save goal"));
  const shot = await get(`/maps/img?${new URLSearchParams({ b: cafe })}`);
  check("a picture is served", shot.status === 200 && shot.headers.get("content-type") === "image/jpeg");
  check("the key never reaches a page", !(front + results + walk).includes("test-key"));
  await get(`/maps/remove?${new URLSearchParams({ p: cafe })}`);
  check("a removed place is gone", !(await cal("/maps")).includes("<b>cafe</b>"));

  // home layout
  const ui = { bg: "#000000", fg: "#e8e8e8", dim: "#6b6b6b", accent: "#af5f00", line: "#1c1c1c", font_size: "14", row_height: "36" };
  check("home is a list by default", !(await cal("/")).includes("apps-grid"));
  await post("/settings/ui", { ...ui, home: "grid" });
  const tiles = await cal("/");
  check("home can be a grid", tiles.includes("apps-grid") && /<a href="\/todos"><img src="\/icon\/todo\.png\?c=[0-9a-f]+" width="22" height="22" alt=""><br>Todo</.test(tiles));
  check("the grid icons are pngs", (await cal("/icon/todo.png")).includes("PNG"));
  await post("/settings/ui", { ...ui, home: "grid", row_height: "60" });
  check("grid tiles follow the row height", (await cal("/")).includes("padding:10px 0;"));
  await post("/settings/ui", { ...ui, home: "list" });
  check("and a list again", !(await cal("/")).includes("apps-grid"));

  // home screen numbers
  const home2 = () => cal("/");
  db.query("INSERT INTO todos(username,name,pinned,created_at) VALUES('tester','urgent',1,1)").run();
  check("pinned open tasks are counted", (await home2()).includes("Todo (1)"));
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin" }).format(new Date());
  await post("/calendar/new", { title: "now", date: today, time: "", description: "" });
  check("today's events are counted", (await home2()).includes("Calendar (1)"));

  // minefield
  const fields = (html) => [...html.matchAll(/href="(\/games\/mines\?g=[^"]+)"/g)].map((m) => m[1].replaceAll("&amp;", "&"));
  check("games list minefield", (await cal("/games")).includes('href="/games/mines"'));
  const closed = await cal("/games/mines");
  check("a first board is all closed", fields(closed).length === 81);
  const swept = await cal(fields(closed)[40]);
  check("the first click opens an area", !swept.includes("boom, you hit") && fields(swept).length <= 72);
  check("a link of another game changes nothing", fields(await cal("/games/mines?g=old&c=0")).length === fields(swept).length);
  check("the hard board is taller", fields(await cal("/games/mines?new=hard")).length === 144);
  check("the page is wide enough for the cursor", closed.includes('class="stretch"'));
  let field = await cal("/games/mines?new=easy");
  for (let i = 0; i < 81 && !field.includes("boom, you hit") && !field.includes("cleared, you win"); i++) field = await cal(fields(field).at(-1));
  check("a finished board has no cursor", !field.includes('class="stretch"'));

  // sudoku
  const cellLinks = (html) => [...html.matchAll(/href="(\/games\/sudoku\?g=\w+&amp;c=\d+)"/g)].map((m) => m[1].replaceAll("&amp;", "&"));
  check("games list sudoku", (await cal("/games")).includes('href="/games/sudoku"'));
  const grid = await cal("/games/sudoku");
  check("an easy sudoku has 41 empty fields", cellLinks(grid).length === 41 && grid.includes("easy, 41 empty"));
  const filled = await cal(cellLinks(grid)[0]);
  check("a click places the picked number", filled.includes("easy, 40 empty"));
  const ask = await cal("/games/sudoku?new=hard");
  check("a started sudoku asks before it is dropped", ask.includes("give up this easy game?"));
  check("that question has no cursor", !ask.includes('class="stretch"'));
  check("the sudoku page is wide enough for the cursor", grid.includes('class="stretch"'));

  // settings menu
  const main = await cal("/settings");
  check("app pages are grouped", main.includes("/settings/app-settings") && main.includes('<b>layout</b>') && !main.includes("/settings/weather"));
  check("logout has its own settings row", main.includes('href="/settings/logout"') && !main.includes('href="/logout"'));
  const confirm = await cal("/settings/logout");
  check("logout asks to confirm", confirm.includes('href="/logout"') && confirm.includes('href="/settings"'));
  const grouped = await cal("/settings/app-settings");
  check("the group lists the app pages", ["weather", "news", "games", "maps", "boards", "mail", "calendar", "discord"].every((n) => grouped.includes(`href="/settings/${n}"`)));
  check("an app page only leads back to settings", !(await cal("/settings/mail")).includes('href="/settings/app-settings"'));

  // settings
  const saved = () => JSON.parse(readFileSync("/data/settings.json", "utf8")).boards;
  await post("/settings/boards", { subreddits: "r/one\ntwo", default_sort: "new", instance: "https://example.com/" });
  check("valid settings are saved", saved().subreddits.join() === "one,two" && saved().instance === "https://example.com");
  r = await post("/settings/boards", { subreddits: "three", default_sort: "hot", instance: "not a url" });
  const form = await r.text();
  check("invalid settings show an error and keep the input", form.includes("invalid instance url") && form.includes("three"));
  check("invalid settings do not replace saved ones", saved().subreddits.join() === "one,two");

  // discord
  const click = (body, key = keys.privateKey) => {
    const raw = JSON.stringify(body);
    return fetch(BASE + "/discord/interactions", {
      method: "POST",
      headers: { "x-signature-timestamp": "1", "x-signature-ed25519": sign(null, Buffer.from("1" + raw), key).toString("hex") },
      body: raw,
    });
  };
  const press = (user) => ({ type: 3, guild_id: "77", application_id: "9", token: "t", data: { custom_id: "dumb_signup" }, member: { user: { id: user, username: "anna" } } });
  const chats = () => fake.channels.filter((c) => c.topic);
  const stranger = generateKeyPairSync("ed25519").privateKey;
  const quiet = fake.calls.length;
  check("a forged click is refused", (await click(press("5"), stranger)).status === 401 && fake.calls.length === quiet);
  check("discord's address check is answered", (await (await click({ type: 1 })).json()).type === 1);

  await post("/settings/discord", { action: "setup" });
  await post("/settings/discord", { action: "setup" });
  const signup = fake.channels.find((c) => c.name === "sign up for chat");
  check("setup makes the channels once", fake.channels.length === 2 && !!signup);
  const role = fake.calls.find((c) => c.path === "/guilds/77/roles/77");
  check("newcomers lose the view of other channels", (BigInt(role.body.permissions) & (1n << 10n)) === 0n);
  check("the welcome message has one button", fake.messages[signup.id].length === 1 && fake.messages[signup.id][0].components[0].components[0].custom_id === "dumb_signup");

  check("a click is answered in private", JSON.stringify(await (await click(press("5"))).json()) === '{"type":5,"data":{"flags":64}}');
  await Bun.sleep(200);
  await click(press("5"));
  await Bun.sleep(200);
  const chat = chats()[0];
  check("a person gets exactly one chat", chats().length === 1 && chat.name === "chat anna");
  const sees = chat.permission_overwrites.filter((o) => BigInt(o.allow) & (1n << 10n)).map((o) => o.id);
  check("only they and the bot are let in", sees.join() === "5,1" && chat.permission_overwrites[0].id === "77");

  fake.messages[chat.id].push({ id: newId(), author: { id: "5", username: "anna" }, content: "hi <@1> <b>", mentions: [{ id: "1", username: "bot" }] });
  const listPage = await (await get("/discord")).text();
  check("the chat is listed", listPage.includes("chat anna"));
  check("the chat list can be refreshed", listPage.includes('<a href="/discord">refresh</a>'));
  const page = await (await get(`/discord/${chat.id}`)).text();
  check("messages show with names and escaped text", page.includes("anna |") && page.includes("hi @bot &lt;b&gt;"));
  const again = await (await get(`/discord/${chat.id}?r=1`)).text();
  check("refresh always leads to a different address", page.includes(`/discord/${chat.id}?r=1#end`) && again.includes(`/discord/${chat.id}?r=0#end`));
  await post(`/discord/${chat.id}`, { text: "yo @everyone" });
  const sent = fake.messages[chat.id].at(-1);
  check("a reply is sent without pinging anyone", sent.content === "yo @everyone" && sent.allowed_mentions.parse.length === 0);
  const before = fake.calls.length;
  await post(`/discord/${signup.id}`, { text: "nope" });
  check("other channels can not be written to", !fake.calls.slice(before).some((c) => c.method === "POST"));

  const asked = () => fake.calls.filter((c) => c.method === "GET" && c.path === "/guilds/77/channels").length;
  const seen = asked();
  await get(`/discord/${chat.id}`);
  await get(`/discord/${chat.id}`);
  check("reading a chat does not ask for the channel list again", asked() === seen);
  fake.limited = true;
  check("pages still load when discord says wait", (await (await get("/discord")).text()).includes("chat anna") && (await (await get(`/discord/${chat.id}`)).text()).includes("hi @bot"));
  fake.limited = false;

  await post("/settings/discord", { action: "rename", channel: chat.id, name: "anna b" });
  check("a chat can be renamed", chats()[0].name === "anna b");
  await post("/settings/discord", { action: "save", signup_name: "start here", category_name: "chats", welcome: "hello", button: "go", chat_name: "chat {name}", first_message: "hey", nick: "eric", bio: "slow replies" });
  const profile = fake.calls.find((c) => c.path === "/guilds/77/members/@me");
  check("settings reach the server", signup.name === "start here" && profile?.body.nick === "eric" && profile.body.bio === "slow replies");

  const waiting = newId();
  fake.messages[chat.id].push({ id: waiting, author: { id: "5", username: "anna" }, content: "you there?" });
  chats()[0].last_message_id = waiting;
  await post(`/settings/discord`, { action: "setup" });
  const badged = await (await get("/discord")).text();
  check("each chat shows its unread number", badged.includes("<b>anna b (1)</b>"));
  const fresh = async () => { await cal("/"); await Bun.sleep(300); return cal("/"); };
  await get(`/discord/${chat.id}`);
  check("an opened chat counts as read", !(await fresh()).includes("Discord ("));
  check("and loses its number in the list", (await (await get("/discord")).text()).includes("<b>anna b</b>"));
  const next = newId();
  fake.messages[chat.id].push({ id: next, author: { id: "5", username: "anna" }, content: "hello?" });
  chats()[0].last_message_id = next;
  await get(`/discord/${chat.id}`);
  const later2 = newId();
  fake.messages[chat.id].push({ id: later2, author: { id: "5", username: "anna" }, content: "?" });
  chats()[0].last_message_id = later2;
  await post("/settings/discord", { action: "rename", channel: chat.id, name: "anna b" });
  await get(`/discord/${chat.id}`);
  check("and stays read after the next message is opened", !(await fresh()).includes("Discord ("));
  const { unread } = await import("/app/lib/discord.js");
  check("unread messages are counted", (await unread({}))[chat.id] === 3 && (await unread({ [chat.id]: next }))[chat.id] === 1);

  // pictures in a chat
  const pic = newId(), picMessage = newId();
  fake.messages[chat.id].unshift({ id: picMessage, author: { id: "5", username: "anna" }, content: "", attachments: [
    { id: pic, content_type: "image/png", width: 2880, height: 2160, proxy_url: "https://media.discordapp.net/attachments/1/2/a.png?ex=1&hm=2&" },
    { id: newId(), content_type: "application/pdf", proxy_url: "https://media.discordapp.net/attachments/1/2/a.pdf" },
  ] });
  const room = async (query = "") => (await get(`/discord/${chat.id}${query}`)).text();
  const shut = await room();
  check("a picture is a link until it is opened", shut.includes(`?img=${pic}#m${picMessage}`) && !shut.includes("<img") && shut.includes("(attachment)"));
  const opened = await room(`?img=${pic}`);
  check("an opened picture shows small in its message", opened.includes("format=jpeg&amp;quality=low&amp;width=220&amp;height=165") && opened.includes(`href="/discord/${chat.id}#m${picMessage}"><img`));

  // a new message is on the home screen at the first look
  const newest = newId();
  fake.messages[chat.id].push({ id: newest, author: { id: "5", username: "anna" }, content: "new" });
  chats()[0].last_message_id = newest;
  await post("/settings/discord", { action: "setup" });
  check("home looks for new messages when opened", (await cal("/")).includes("Discord ("));

  // a long chat
  const kept = fake.messages[chat.id];
  fake.messages[chat.id] = Array.from({ length: 120 }, (_, i) => ({ id: newId(), author: { id: "5", username: "anna" }, content: `line ${i + 1};` }));
  const short = await room();
  check("a chat shows the newest 8, oldest first", !short.includes("line 112;") && short.indexOf("line 113;") < short.indexOf("line 120;") && short.includes("show older") && short.includes("<textarea"));
  const whole = await room("?all=1");
  check("older messages come newest first without a reply box", whole.indexOf("line 120;") < whole.indexOf("line 22;") && !whole.includes("line 21;") && !whole.includes("<textarea"));
  const more = whole.match(/all=1&amp;before=(\d+)/)?.[1];
  const rest = await room(`?all=1&before=${more}`);
  check("the rest of a long history is one more page", rest.includes("line 21;") && rest.includes("line 1;") && !rest.includes("line 22;") && !rest.includes(">more</a>"));
  fake.messages[chat.id] = kept;
  check("a short chat has no older link", !(await room()).includes("show older"));

  {
    // sharing a post into a chat, read from a stand in for redlib
    const thread = "/r/one/comments/abc/a_post/";
    // a plain 800 by 600 picture for the board to shrink
    const { deflateSync } = await import("node:zlib");
    const chunk = (type, data) => {
      const body = Buffer.concat([Buffer.from(type), data]), len = Buffer.alloc(4), crc = Buffer.alloc(4);
      len.writeUInt32BE(data.length); crc.writeUInt32BE(Bun.hash.crc32(body));
      return Buffer.concat([len, body, crc]);
    };
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(800, 0); ihdr.writeUInt32BE(600, 4); ihdr.set([8, 2, 0, 0, 0], 8);
    const wide = Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(Buffer.alloc(2401 * 600))), chunk("IEND", Buffer.alloc(0))]);
    const redlib = Bun.serve({ port: 4014, fetch: (req) => new URL(req.url).pathname.startsWith("/img/") ? new Response(wide) : new Response(`<rss version="2.0"><channel><item><title>a post</title><link>http://127.0.0.1:4014${thread}</link><guid>${thread}</guid></item></channel></rss>`) });
    await post("/settings/boards", { subreddits: "one", default_sort: "hot", instance: "http://127.0.0.1:4014" });
    const chat = chats()[0];
    check("a post offers share", (await cal("/boards/one/abc")).includes('href="/boards/one/abc/share"'));
    const sends = () => fake.calls.filter((c) => c.method === "POST" && c.path === `/channels/${chat.id}/messages`).length;
    const sentBefore = sends();
    const picker = await cal("/boards/one/abc/share");
    check("share lists the chats and sends nothing yet", picker.includes(`value="${chat.id}"`) && picker.includes(`value="${chat.name}"`) && sends() === sentBefore);
    const shared = await post("/boards/one/abc/share", { channel: chat.id });
    check("picking a chat sends the link there", sends() === sentBefore + 1 && fake.messages[chat.id].at(-1).content === `https://www.reddit.com${thread}`);
    check("and says where it went", (await cal(shared.headers.get("location"))).includes(`sent to ${chat.name}`));
    const small = await new Bun.Image(Buffer.from(await (await get("/boards/img/full/wide.png")).arrayBuffer())).metadata();
    check("board pictures fit the phone", small.width === 220 && small.height === 165);
    redlib.stop();
  }

  // writing with T9
  const sentBefore = fake.messages[chat.id].length;
  check("the chat offers TT9 before send", /name="tt9" value="TT9"> <input type="submit" value="send">/.test(await room()));
  const opening = await post(`/discord/${chat.id}`, { text: "hey", tt9: "TT9" });
  const editorAt = opening.headers.get("location") || "";
  check("TT9 opens the editor and sends nothing", editorAt.startsWith("/tt9?") && fake.messages[chat.id].length === sentBefore);
  const written = await (await get(`${editorAt}&t=${encodeURIComponent("gdkm gmw")}`)).text();
  check("the editor hands the finished sentence to the chat", written.includes(`action="/discord/${chat.id}"`) && written.includes('name="text" value="hey Hello how"'));
  check("surfer offers TT9 before search", /name="tt9" value="TT9"> <input type="submit" value="search">/.test(await (await get("/surfer")).text()));
  const searching = (await get("/surfer/go?query=&tt9=TT9")).headers.get("location") || "";
  const searchText = await (await get(`${searching}&t=gdkm`)).text();
  check("the writer searches through surfer's own form", searchText.includes('<form method="get" action="/surfer/go"><input type="hidden" name="query" value="Hello"><input type="submit" value="search">'));
  const unreadable = await (await get("/surfer/read?url=http://127.0.0.1:1/x")).text();
  check("a page that can not be read links to the original", unreadable.includes('class="err"') && unreadable.includes('<a href="http://127.0.0.1:1/x">open raw</a>'));
  const foreign = await (await get("/tt9?to=//example.com&t=gdkm")).text();
  check("the editor only posts to this site", !foreign.includes("example.com"));

  // counts shown next to apps
  const { later } = await import("/app/lib/later.js");
  let waitingCount = 2;
  const counted = later(async () => waitingCount);
  counted(); await Bun.sleep(10);
  waitingCount = 0;
  counted.expire(); await Bun.sleep(10);
  check("an expired count is fresh on the next ask", counted() === 0);
  const loads = [];
  const slow = later(() => new Promise((done) => loads.push(done)));
  slow();
  slow.expire();
  loads[0](2); await Bun.sleep(10);
  loads[1]?.(0); await Bun.sleep(10);
  check("a count that expired while loading is loaded again", slow() === 0);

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
