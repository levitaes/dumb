// mail.js - read-only IMAP inbox for configured accounts (main, stud,
// extra), merged and sorted by date. Nothing is ever marked read
// (EXAMINE + BODY.PEEK). Lists are cached in memory for cache_ttl
// seconds, exactly like the old app, so the phone usually gets an instant
// page.
import { readFileSync, writeFileSync, existsSync, mkdirSync, renameSync } from "node:fs";
import { esc } from "../lib/page.js";
import { settings } from "../lib/settings.js";
import { later } from "../lib/later.js";
import { openMailbox, searchUids, fetchMessageRaw } from "../lib/imap.js";
import { parseEmail } from "../lib/mime.js";
import { fmtDate, parseMailDate, cacheAge } from "../lib/web.js";

export const path = "/mail";
export const meta = { desc: "imap inbox" };

const HIDDEN_PATH = "/data/mail-hidden.json";
let hidden = {};
try {
  if (existsSync(HIDDEN_PATH)) {
    const raw = JSON.parse(readFileSync(HIDDEN_PATH, "utf8"));
    if (raw && typeof raw === "object" && !Array.isArray(raw)) {
      for (const [name, rec] of Object.entries(raw)) {
        if (!rec || typeof rec !== "object") continue;
        hidden[name] = {
          mailbox: String(rec.mailbox || "INBOX"),
          uidvalidity: String(rec.uidvalidity ?? ""),
          uids: Array.isArray(rec.uids) ? [...new Set(rec.uids.map(String))] : [],
        };
      }
    }
  }
} catch (e) {
  console.log("mail: hidden load failed:", String(e));
}

const inboxCache = { ts: 0, rows: [], errors: [] };
const messageCache = new Map(); // "acct:uid" -> { ts, uidvalidity, msg }
const accountMeta = new Map(); // account name -> latest mailbox snapshot

const mailCss = () => `.mailrow{display:flex;flex-direction:row;align-items:stretch;padding:0;overflow:hidden}
.mailrow a{display:block;flex:1;min-width:0;padding:7px 10px}
.mailrow .mhide{display:flex;margin:0;padding:0}
.mailrow .mhide button{margin:0;padding:0 14px;background:none;border:0;color:${settings.get("ui").dim};font:inherit}`;

function accounts() {
  const list = [
    {
      name: "main",
      username: process.env.MAIL_USERNAME || "",
      password: process.env.MAIL_PASSWORD || "",
      host: process.env.MAIL_IMAP_HOST || "imap.gmail.com",
      port: Number(process.env.MAIL_IMAP_PORT) || 993,
      // e.g. MAIL_MAILBOX="[Gmail]/All Mail" to see archived mail too
      mailbox: process.env.MAIL_MAILBOX || "INBOX",
    },
  ];
  if (process.env.STUD_MAIL_USERNAME && process.env.STUD_MAIL_PASSWORD) {
    list.push({
      name: "stud",
      username: process.env.STUD_MAIL_USERNAME,
      password: process.env.STUD_MAIL_PASSWORD,
      host: process.env.STUD_MAIL_IMAP_HOST || "imap.gmail.com",
      port: Number(process.env.STUD_MAIL_IMAP_PORT) || 993,
      mailbox: process.env.STUD_MAIL_MAILBOX || "INBOX",
    });
  }
  if (process.env.EXTRA_MAIL_USERNAME && process.env.EXTRA_MAIL_PASSWORD && process.env.EXTRA_MAIL_IMAP_HOST) {
    list.push({
      name: process.env.EXTRA_MAIL_NAME || "extra",
      username: process.env.EXTRA_MAIL_USERNAME,
      password: process.env.EXTRA_MAIL_PASSWORD,
      host: process.env.EXTRA_MAIL_IMAP_HOST,
      port: Number(process.env.EXTRA_MAIL_IMAP_PORT) || 993,
      mailbox: process.env.EXTRA_MAIL_MAILBOX || "INBOX",
    });
  }
  return list.filter((a) => a.username && a.password);
}

function saveHidden() {
  try {
    mkdirSync("/data", { recursive: true });
    const tmp = `${HIDDEN_PATH}.tmp`;
    writeFileSync(tmp, JSON.stringify(hidden, null, 2), { mode: 0o600 });
    renameSync(tmp, HIDDEN_PATH);
  } catch (e) {
    console.log("mail: hidden save failed:", String(e));
  }
}

function pruneRemovedAccounts() {
  const names = new Set(accounts().map((a) => a.name));
  if (!names.size) return false;
  let changed = false;
  for (const name of Object.keys(hidden)) {
    if (!names.has(name)) {
      delete hidden[name];
      changed = true;
    }
  }
  return changed;
}

function syncHidden(acct, uidvalidity, uids) {
  const name = acct.name;
  const mailbox = acct.mailbox || "INBOX";
  const uv = String(uidvalidity ?? "");
  const rec = hidden[name];
  let bucket;
  let changed = false;
  if (!rec || rec.mailbox !== mailbox || rec.uidvalidity !== uv) {
    bucket = { mailbox, uidvalidity: uv, uids: [] };
    hidden[name] = bucket;
    changed = true;
  } else {
    bucket = rec;
  }
  const present = new Set(uids.map(String));
  const kept = bucket.uids.filter((u) => present.has(u));
  if (kept.length !== bucket.uids.length) {
    bucket.uids = kept;
    changed = true;
  }
  if (changed) saveHidden();
  return new Set(kept);
}

function isHidden(acctName, uid) {
  const rec = hidden[acctName];
  return !!rec && rec.uids.includes(String(uid));
}

function hideMessage(acctName, uid) {
  const meta = accountMeta.get(acctName);
  if (!meta || !meta.uids.has(String(uid))) return false;
  let rec = hidden[acctName];
  if (!rec || rec.mailbox !== meta.mailbox || rec.uidvalidity !== meta.uidvalidity) {
    rec = { mailbox: meta.mailbox, uidvalidity: meta.uidvalidity, uids: [] };
    hidden[acctName] = rec;
  }
  if (!rec.uids.includes(String(uid))) {
    rec.uids.push(String(uid));
    saveHidden();
  }
  inboxCount.expire();
  messageCache.delete(`${acctName}:${uid}`);
  return true;
}

const inboxCount = later(async () => {
  const totals = await Promise.all(accounts().map(async (acct) => {
    const imap = await openMailbox(acct);
    try {
      return (await searchUids(imap)).filter((uid) => !isHidden(acct.name, uid)).length;
    } finally {
      imap.close();
    }
  }));
  return totals.reduce((sum, n) => sum + n, 0);
});
export const count = () => inboxCount();

const shortSender = (from) => {
  const m = String(from || "").match(/^\s*"?([^"<>]*?)"?\s*<([^>]*)>/);
  if (m) return (m[1] || m[2] || "").trim();
  return (String(from || "").trim() || "(unknown)").slice(0, 40);
};

async function fetchInbox(force) {
  const cfg = settings.get("mail");
  const ttl = (Number(cfg.cache_ttl) || 600) * 1000;
  const limit = Number(cfg.limit) || 40;
  const now = Date.now();

  if (pruneRemovedAccounts()) saveHidden();
  // cache empty inboxes too; otherwise they reconnect on every load
  if (!force && inboxCache.ts && now - inboxCache.ts < ttl) return inboxCache;

  const rows = [];
  const errors = [];
  if (!accounts().length) {
    errors.push("no mail accounts configured (MAIL_USERNAME / MAIL_PASSWORD)");
  }

  // the accounts are read at the same time, the slowest one sets the wait
  await Promise.all(accounts().map(async (acct) => {
    let imap;
    try {
      imap = await openMailbox(acct);
      const allUids = (await searchUids(imap)).map(String);
      const uidvalidity = String(imap.uidvalidity ?? "");
      const mailbox = acct.mailbox || "INBOX";
      accountMeta.set(acct.name, { mailbox, uidvalidity, uids: new Set(allUids) });
      const hiddenUids = syncHidden(acct, uidvalidity, allUids);
      const uids = allUids.filter((u) => !hiddenUids.has(u)).slice(-limit).reverse();
      // forget mails that left this list, so the cache stays bounded
      const wanted = new Set(uids.map((uid) => `${acct.name}:${uid}`));
      for (const key of messageCache.keys()) {
        if (key.startsWith(`${acct.name}:`) && !wanted.has(key)) messageCache.delete(key);
      }
      for (const uid of uids) {
        const key = `${acct.name}:${uid}`;
        // a mail never changes under its uid, so it is downloaded only once
        const known = messageCache.get(key);
        const msg = known?.uidvalidity === uidvalidity ? known.msg : parseEmail(await fetchMessageRaw(imap, uid));
        messageCache.set(key, { ts: now, uidvalidity, msg });
        rows.push({
          key,
          acct: acct.name,
          from: shortSender(msg.from),
          subject: msg.subject || "(no subject)",
          date: fmtDate(parseMailDate(msg.date), "Europe/Berlin"),
          ts: parseMailDate(msg.date),
        });
      }
    } catch (e) {
      errors.push(`${acct.name}: ${String(e?.message || e)}`);
      console.log(`mail [${acct.name}] failed:`, e);
    } finally {
      try { imap?.close(); } catch {}
    }
  }));

  rows.sort((a, b) => b.ts - a.ts);
  const result = { ts: now, rows, errors };
  if (rows.length || !errors.length) {
    inboxCache.ts = Date.now();
    inboxCache.rows = rows;
    inboxCache.errors = errors;
    return result;
  }
  return result; // on hard failure keep old cache rows if we have none new
}

async function getMessage(key, force = false) {
  const cached = messageCache.get(key);
  const ttl = (Number(settings.get("mail").cache_ttl) || 600) * 1000;
  if (cached && !force && Date.now() - cached.ts < ttl * 10) return cached.msg;

  const [acctName, uid] = key.split(":");
  const acct = accounts().find((a) => a.name === acctName);
  if (!acct) throw new Error("unknown account");
  const imap = await openMailbox(acct);
  try {
    const raw = await fetchMessageRaw(imap, uid);
    const msg = parseEmail(raw);
    messageCache.set(key, { ts: Date.now(), uidvalidity: String(imap.uidvalidity ?? ""), msg });
    return msg;
  } finally {
    try { imap.close(); } catch {}
  }
}

export const routes = [
  {
    method: "GET",
    pattern: "/mail",
    fn: async (c) => {
      const force = c.q.get("refresh") === "1";
      const inbox = await fetchInbox(force);
      const rows = inbox.rows.filter((r) => {
        const [acctName, uid] = r.key.split(":");
        return !isHidden(acctName, uid);
      });
      let body = ``;
      for (const err of inbox.errors || []) body += `<div class="err">${esc(err)}</div>`;
      if (!rows.length) body += `<div class="body small">no messages</div>`;
      for (const r of rows) {
        body += `<div class="row mailrow"><a href="/mail/msg/${esc(r.key)}"><b>${esc(r.from)}</b>
<span class="small">${esc(r.subject)}</span>
<span class="small">${esc(r.acct)} | ${esc(r.date)}</span></a><form class="mhide" method="post" action="/mail/hide"><input type="hidden" name="key" value="${esc(r.key)}"><button type="submit">hide</button></form></div>`;
      }
      return c.send({
        title: "mail",
        body,
        actions: [["refresh", "/mail?refresh=1"]],
        css: mailCss(),
      });
    },
  },
  {
    method: "POST",
    pattern: "/mail/hide",
    fn: async (c) => {
      const key = String((await c.f("key")) || "");
      const m = key.match(/^([a-z0-9]+):([0-9]+)$/i);
      if (m) hideMessage(m[1], m[2]);
      return c.redirect("/mail");
    },
  },
  {
    method: "GET",
    pattern: "/mail/msg/:key",
    fn: async (c) => {
      const key = c.params[0];
      if (!/^[a-z0-9]+:[0-9]+$/i.test(key)) return c.redirect("/mail");
      const [acctName, uid] = key.split(":");
      if (isHidden(acctName, uid)) return c.redirect("/mail");
      let msg;
      try {
        msg = await getMessage(key);
      } catch (e) {
        return c.send({
          title: "mail error",
          body: `<div class="err">${esc(String(e?.message || e))}</div>`,
          actions: [["inbox", "/mail"]],
        });
      }
      const body = `
<div class="body small">
from ${esc(msg.from || "-")}<br>
to ${esc(msg.to || "-")}<br>
date ${esc(msg.date || "-")} | ${esc(acctName)}
</div>
<div class="body"><b>${esc(msg.subject || "(no subject)")}</b></div>
<div class="body"><pre>${esc(msg.body)}</pre></div>
${msg.attachments.length ? `<div class="body small">attachments skipped: ${esc(msg.attachments.join(", "))}</div>` : ""}
<form method="post" action="/mail/hide"><input type="hidden" name="key" value="${esc(key)}"><input type="submit" value="hide"></form>`;
      return c.send({
        title: "mail",
        body,
        actions: [["inbox", "/mail"]],
      });
    },
  },
];
