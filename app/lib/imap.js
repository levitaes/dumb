// imap.js — a minimal read-only IMAP client, hand-rolled because the
// phone stack must stay dependency-free. Supports exactly what the mail
// app needs: LOGIN, EXAMINE (never SELECT — cannot change mailbox state),
// UID SEARCH ALL, UID FETCH (BODY.PEEK[]) and LOGOUT. No message is ever
// marked read on the mail server.

export class ImapError extends Error {}

export class Imap {
  constructor() {
    this.buf = Buffer.alloc(0);
    this.reader = null;
    this.tag = 0;
    this.err = null;
    this.watchdog = null;
  }

  fail(e) {
    if (!this.err) this.err = e;
    if (this.reader) {
      const r = this.reader;
      this.reader = null;
      r.reject(e);
    }
    try { this.socket?.end(); } catch {}
  }

  bumpWatchdog() {
    clearTimeout(this.watchdog);
    this.watchdog = setTimeout(() => this.fail(new ImapError("imap timeout")), 30000);
  }

  async connect(host, port) {
    this.socket = await Bun.connect({
      hostname: host,
      port,
      tls: true,
      socket: {
        data: (_s, d) => {
          this.buf = Buffer.concat([this.buf, Buffer.from(d)]);
          this.pump();
        },
        error: (_s, e) => this.fail(new ImapError(String(e?.message || e))),
        close: () => this.fail(new ImapError("connection closed")),
      },
    });
    this.bumpWatchdog();
    // server greeting: "* OK ..." (possibly "* PREAUTH")
    const greeting = await this.readLine();
    const gtext = (greeting.prefix || "") + (greeting.suffix || "");
    if (!gtext.startsWith("* OK")) {
      this.fail(new ImapError("unexpected greeting: " + gtext.slice(0, 80)));
      throw this.err;
    }
  }

  // Reads one *logical* line. If the line ends with an IMAP literal
  // ({N}), the N bytes plus the rest of the line are consumed first, so
  // the returned record carries {prefix, literal, suffix} — FETCH
  // responses (message bytes) arrive as literals.
  readLine() {
    if (this.err) return Promise.reject(this.err);
    return new Promise((resolve, reject) => {
      this.reader = { kind: "line", prefix: null, literal: null, resolve, reject };
      this.pump();
    });
  }

  pump() {
    while (this.reader) {
      if (this.reader.kind === "literal") {
        if (this.buf.length < this.reader.n) return;
        this.reader.literal = Buffer.from(this.buf.subarray(0, this.reader.n));
        this.buf = this.buf.subarray(this.reader.n);
        this.reader.kind = "line";
        continue;
      }
      const i = this.buf.indexOf("\r\n");
      if (i === -1) return;
      const line = this.buf.subarray(0, i).toString("latin1");
      this.buf = this.buf.subarray(i + 2);
      const m = line.match(/\{(\d+)\}$/);
      if (m) {
        this.reader.n = Number(m[1]);
        this.reader.prefix = (this.reader.prefix || "") + line;
        this.reader.kind = "literal";
        continue;
      }
      const r = this.reader;
      this.reader = null;
      this.bumpWatchdog();
      r.resolve({ prefix: r.prefix, literal: r.literal, suffix: line });
    }
  }

  // Sends a command and collects untagged responses until the tagged
  // completion line. Returns { status: "OK"|"NO"|"BAD", text, untagged }.
  async cmd(cmdline) {
    if (this.err) throw this.err;
    const tag = "A" + ++this.tag;
    this.socket.write(`${tag} ${cmdline}\r\n`);
    const untagged = [];
    for (;;) {
      const rec = await this.readLine();
      const text = (rec.prefix || "") + (rec.suffix || "");
      if (text.startsWith(tag + " ")) {
        const status = text.slice(tag.length + 1).split(/\s+/)[0] || "BAD";
        return { status, text, untagged };
      }
      if (text.startsWith("* ") || text.startsWith("+ ")) {
        rec.text = text;
        untagged.push(rec);
      }
    }
  }

  close() {
    clearTimeout(this.watchdog);
    try { this.socket?.end(); } catch {}
    this.fail(new ImapError("closed")); // wakes any dangling reader
    this.err = null;
  }
}

const quote = (s) => `"${String(s).replace(/(["\\])/g, "\\$1")}"`;

export async function openMailbox(acct) {
  const imap = new Imap();
  try {
    await imap.connect(acct.host || "imap.gmail.com", Number(acct.port) || 993);
    let r = await imap.cmd(`LOGIN ${quote(acct.username)} ${quote(acct.password)}`);
    if (r.status !== "OK") throw new ImapError("login failed: " + r.text.slice(0, 60));
    r = await imap.cmd(`EXAMINE ${quote(acct.mailbox || "INBOX")}`);
    if (r.status !== "OK") throw new ImapError("examine failed");
    const uv = r.untagged
      .map((u) => (u.text || "").match(/\[UIDVALIDITY\s+(\d+)\]/i))
      .find(Boolean);
    imap.uidvalidity = uv ? uv[1] : "";
  } catch (e) {
    imap.close();
    throw e;
  }
  return imap;
}

export async function searchUids(imap) {
  const r = await imap.cmd("UID SEARCH ALL");
  if (r.status !== "OK") throw new ImapError("search failed");
  const rec = r.untagged.find((u) => u.text.startsWith("* SEARCH"));
  if (!rec) return [];
  return rec.text.replace(/^\* SEARCH/, "").trim().split(/\s+/).filter(Boolean);
}

export async function fetchMessageRaw(imap, uid) {
  const r = await imap.cmd(`UID FETCH ${uid} (BODY.PEEK[])`);
  if (r.status !== "OK") throw new ImapError("fetch failed");
  const rec = r.untagged.find((u) => u.literal);
  if (!rec) throw new ImapError("fetch returned no literal");
  return rec.literal;
}
