// mail.js - read-only IMAP inbox for configured accounts (main, stud,
// extra), merged and sorted by date. Nothing is ever marked read
// (EXAMINE + BODY.PEEK). Lists are cached in memory for cache_ttl
// seconds, exactly like the old app, so the phone usually gets an instant
// page.
import { esc } from "../lib/page.js";
import { settings } from "../lib/settings.js";
import { openMailbox, searchUids, fetchMessageRaw } from "../lib/imap.js";
import { parseEmail } from "../lib/mime.js";
import { fmtDate, parseMailDate, cacheAge } from "../lib/web.js";

export const path = "/mail";
export const meta = { desc: "imap inbox" };

const inboxCache = { ts: 0, rows: [], errors: [] };
const messageCache = new Map(); // "acct:uid" -> { ts, msg }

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

const shortSender = (from) => {
  const m = String(from || "").match(/^\s*"?([^"<>]*?)"?\s*<([^>]*)>/);
  if (m) return (m[1] || m[2] || "").trim();
  return (String(from || "").trim() || "(unknown)").slice(0, 40);
};

async function fetchInbox(force) {
  const cfg = settings.get("mail");
  const ttl = Number(cfg.cache_ttl) || 600;
  const limit = Number(cfg.limit) || 40;
  const now = Date.now();

  if (!force && inboxCache.rows.length && now - inboxCache.ts < ttl) return inboxCache;

  const rows = [];
  const errors = [];
  if (!accounts().length) {
    errors.push("no mail accounts configured (MAIL_USERNAME / MAIL_PASSWORD)");
  }

  for (const acct of accounts()) {
    let imap;
    try {
      imap = await openMailbox(acct);
      const uids = (await searchUids(imap)).slice(-limit).reverse();
      for (const uid of uids) {
        const raw = await fetchMessageRaw(imap, uid);
        const msg = parseEmail(raw);
        const key = `${acct.name}:${uid}`;
        messageCache.set(key, { ts: now, msg });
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
  }

  rows.sort((a, b) => b.ts - a.ts);
  const result = { ts: now, rows, errors };
  if (rows.length || !errors.length) {
    inboxCache.ts = now;
    inboxCache.rows = rows;
    inboxCache.errors = errors;
    return result;
  }
  return result; // on hard failure keep old cache rows if we have none new
}

async function getMessage(key, force = false) {
  const cached = messageCache.get(key);
  const ttl = Number(settings.get("mail").cache_ttl) || 600;
  if (cached && !force && Date.now() - cached.ts < ttl * 10) return cached.msg;

  const [acctName, uid] = key.split(":");
  const acct = accounts().find((a) => a.name === acctName);
  if (!acct) throw new Error("unknown account");
  const imap = await openMailbox(acct);
  try {
    const raw = await fetchMessageRaw(imap, uid);
    const msg = parseEmail(raw);
    messageCache.set(key, { ts: Date.now(), msg });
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
      let body = ``;
      for (const err of inbox.errors || []) body += `<div class="err">${esc(err)}</div>`;
      if (!inbox.rows.length) body += `<div class="body small">no messages</div>`;
      for (const r of inbox.rows) {
        body += `<a class="row" href="/mail/msg/${esc(r.key)}">
<b>${esc(r.from)}</b>
<span class="small">${esc(r.subject)}</span>
<span class="small">${esc(r.acct)} | ${esc(r.date)}</span></a>`;
      }
      return c.send({
        title: "mail",
        body,
        actions: [["refresh", "/mail?refresh=1"]],
      });
    },
  },
  {
    method: "GET",
    pattern: "/mail/msg/:key",
    fn: async (c) => {
      const key = c.params[0];
      if (!/^[a-z0-9]+:[0-9]+$/i.test(key)) return c.redirect("/mail");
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
      const [acctName] = key.split(":");
      const body = `
<div class="body small">
from ${esc(msg.from || "-")}<br>
to ${esc(msg.to || "-")}<br>
date ${esc(msg.date || "-")} | ${esc(acctName)}
</div>
<div class="body"><b>${esc(msg.subject || "(no subject)")}</b></div>
<div class="body"><pre>${esc(msg.body)}</pre></div>
${msg.attachments.length ? `<div class="body small">attachments skipped: ${esc(msg.attachments.join(", "))}</div>` : ""}`;
      return c.send({
        title: "mail",
        body,
        actions: [["inbox", "/mail"]],
      });
    },
  },
];
