// mime.js: raw RFC5322 message parsing: headers (with RFC2047 encoded
// words), multipart walking, content-transfer decoding, and a conservative
// html→text fallback. Replaces python's email library with ~200 lines that
// do exactly what the mail app needs.

const BODY_LIMIT = Number(process.env.MAIL_BODY_LIMIT || 12000);

// ---- charset ----
export function decodeCharset(buf, charset) {
  const cs = String(charset || "utf-8").toLowerCase();
  try {
    return new TextDecoder(cs).decode(buf);
  } catch {
    try {
      return new TextDecoder("utf-8").decode(buf);
    } catch {
      return buf.toString("latin1");
    }
  }
}

// ---- RFC2047: =?utf-8?B?...?= / =?iso-8859-1?q?...?=
export function decodeHeader(value) {
  if (!value) return "";
  return String(value)
    .replace(/=\?([^?]+)\?([bBqQ])\?([^?]*)\?=/g, (_m, cs, enc, data) => {
      try {
        if (enc.toLowerCase() === "b") {
          return decodeCharset(Buffer.from(data, "base64"), cs);
        }
        // Q encoding: '_' means space, =XX is a hex byte
        const bytes = [];
        for (let i = 0; i < data.length; i++) {
          if (data[i] === "_") bytes.push(0x20);
          else if (data[i] === "=" && /^[0-9A-Fa-f]{2}$/.test(data.slice(i + 1, i + 3))) {
            bytes.push(parseInt(data.slice(i + 1, i + 3), 16));
            i += 2;
          } else bytes.push(data.charCodeAt(i) & 0xff);
        }
        return decodeCharset(Buffer.from(bytes), cs);
      } catch {
        return _m;
      }
    })
    .replace(/\?=\s+=\?/g, "?=?"); // collapse whitespace between adjacent words
}

// ---- entities / html ----
const ENTITIES = {
  quot: '"', apos: "'", lt: "<", gt: ">", amp: "&",
  nbsp: " ", ensp: " ", emsp: " ", thinsp: " ", zwnj: "", zwj: "", shy: "",
  lsquo: "\u2018", rsquo: "\u2019", sbquo: "\u201a", ldquo: "\u201c", rdquo: "\u201d", bdquo: "\u201e",
  ndash: "\u2013", mdash: "\u2014", hellip: "\u2026", bull: "\u2022", middot: "\u00b7", rarr: "\u2192",
  laquo: "\u00ab", raquo: "\u00bb", euro: "\u20ac", pound: "\u00a3", cent: "\u00a2",
  copy: "\u00a9", reg: "\u00ae", trade: "\u2122", deg: "\u00b0", times: "\u00d7",
  auml: "\u00e4", ouml: "\u00f6", uuml: "\u00fc", Auml: "\u00c4", Ouml: "\u00d6", Uuml: "\u00dc",
  szlig: "\u00df", eacute: "\u00e9", egrave: "\u00e8", agrave: "\u00e0",
};

export function unescapeEntities(s) {
  return String(s).replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (m, name) => {
    if (name[0] !== "#") return Object.hasOwn(ENTITIES, name) ? ENTITIES[name] : m;
    const code = name[1] === "x" ? parseInt(name.slice(2), 16) : Number(name.slice(1));
    return code <= 0x10ffff ? String.fromCodePoint(code) : m;
  });
}

// Comments, then style, script and title with their contents, then tags.
// It is one pass, so whichever opens first swallows what is inside it.
// The tag pattern allows ">" inside a quoted attribute value.
const MARKUP = /<!--(?:>|[\s\S]*?(?:-->|$))|<(style|script|title)(?![\w-])[^>]*>[\s\S]*?(?:<\/\1\s*>|$)|<\/?[a-zA-Z](?:=\s*(?:"[^"]*"|'[^']*')|=(?!\s*["'])|[^>=])*>|<[\/!?a-zA-Z][^>]*>/gi;
const LINE_BREAK = /^<(br\b|\/(p|div|li|tr|table|h[1-6]|blockquote)\b)/i;

export function htmlToText(html) {
  return unescapeEntities(
    String(html || "").replace(MARKUP, (tag) => (LINE_BREAK.test(tag) ? "\n" : " "))
  )
    .replace(/[\u00ad\u034f\u200b-\u200d\ufeff]/g, "")
    .replace(/[ \t\r\f\v]+/g, " ")
    .replace(/\n\s*\n\s*\n+/g, "\n\n")
    .trim();
}

// ---- quoted-printable ----
function decodeQP(s) {
  const s2 = s.replace(/=\r?\n/g, "");
  const bytes = [];
  for (let i = 0; i < s2.length; i++) {
    if (s2[i] === "=" && /^[0-9A-Fa-f]{2}$/.test(s2.slice(i + 1, i + 3))) {
      bytes.push(parseInt(s2.slice(i + 1, i + 3), 16));
      i += 2;
    } else bytes.push(s2.charCodeAt(i) & 0xff);
  }
  return Buffer.from(bytes);
}

function decodeCTE(cte, buf) {
  const enc = String(cte || "7bit").toLowerCase().trim();
  if (enc === "base64") {
    // tolerate wrapped base64 and missing padding
    const clean = buf.toString("latin1").replace(/[^A-Za-z0-9+/=]/g, "");
    const pad = clean + "=".repeat((4 - (clean.replace(/=+$/, "").length % 4)) % 4);
    return Buffer.from(pad, "base64");
  }
  if (enc === "quoted-printable") return decodeQP(buf.toString("latin1"));
  return buf; // 7bit / 8bit / binary
}

// ---- headers ----
export function parseHeaderText(text) {
  const headers = {};
  let last = null;
  for (const rawLine of String(text).split(/\r?\n/)) {
    if (/^[ \t]/.test(rawLine) && last) {
      headers[last] += " " + rawLine.trim();
      continue;
    }
    const i = rawLine.indexOf(":");
    if (i === -1) { last = null; continue; }
    const name = rawLine.slice(0, i).trim().toLowerCase();
    headers[name] = (headers[name] ? headers[name] + " " : "") + rawLine.slice(i + 1).trim();
    last = name;
  }
  return headers;
}

export function parseContentType(ct) {
  const out = { type: "text/plain", params: {} };
  const m = String(ct || "").match(/^\s*([^;\s]+)\s*(.*)$/);
  if (!m) return out;
  out.type = m[1].toLowerCase();
  const params = m[2] || "";
  const pm = params.match(/boundary\s*=\s*(?:"([^"]*)"|([^;\s]+))/i);
  if (pm) out.params.boundary = pm[1] || pm[2];
  const cm = params.match(/charset\s*=\s*(?:"([^"]*)"|([^;\s]+))/i);
  if (cm) out.params.charset = (cm[1] || cm[2]).replace(/^['"]|['"]$/g, "");
  const nm = params.match(/name\s*=\s*(?:"([^"]*)"|([^;\s]+))/i);
  if (nm) out.params.name = nm[1] || nm[2];
  return out;
}

function splitHeadBody(raw) {
  const s = raw.toString("latin1");
  let i = s.indexOf("\r\n\r\n");
  let sep = 4;
  if (i === -1) { i = s.indexOf("\n\n"); sep = 2; }
  if (i === -1) return { head: s, body: raw };
  const head = s.slice(0, i);
  // latin1 is 1 byte per char, so slicing the buffer by char count is safe
  return { head, body: Buffer.from(raw.subarray(head.length + sep)) };
}

function dispositionFilename(part) {
  const cd = part.headers["content-disposition"] || "";
  const fm = String(cd).match(/filename\s*=\s*(?:"([^"]*)"|([^;\s]+))/i);
  return fm ? decodeHeader(fm[1] || fm[2]) : "";
}

// ---- body walking ----
function extractPart(part, out, depth) {
  const disposition = String(part.headers["content-disposition"] || "").toLowerCase();
  const filename = dispositionFilename(part) || part.ct.params.name || "";
  if (filename) out.attachments.push(decodeHeader(filename));
  if (disposition.includes("attachment")) return;

  if (part.ct.type.startsWith("multipart/") && part.ct.params.boundary && depth < 8) {
    const b = "--" + part.ct.params.boundary;
    const rawText = part.body.toString("latin1");
    const segments = rawText
      .split(b)
      .slice(1, -1) // drop preamble and epilogue
      .map((s) => s.replace(/^\r?\n/, "").replace(/\r?\n$/, ""));
    for (const seg of segments) {
      const sub = splitHeadBody(Buffer.from(seg, "latin1"));
      const subHeaders = parseHeaderText(sub.head);
      extractPart(
        {
          headers: subHeaders,
          ct: parseContentType(subHeaders["content-type"]),
          body: sub.body,
        },
        out,
        depth + 1
      );
    }
    return;
  }

  if (part.ct.type === "text/plain") {
    const buf = decodeCTE(part.headers["content-transfer-encoding"], part.body);
    out.text.push(decodeCharset(buf, part.ct.params.charset));
  } else if (part.ct.type === "text/html") {
    const buf = decodeCTE(part.headers["content-transfer-encoding"], part.body);
    out.html.push(htmlToText(decodeCharset(buf, part.ct.params.charset)));
  }
}

export function parseEmail(raw) {
  const { head, body } = splitHeadBody(raw);
  const headers = parseHeaderText(head);
  const out = { text: [], html: [], attachments: [] };
  extractPart({ headers, ct: parseContentType(headers["content-type"]), body }, out, 0);

  let text = out.text.map((s) => s.trim()).filter(Boolean).join("\n\n");
  if (!text) text = out.html.map((s) => s.trim()).filter(Boolean).join("\n\n");
  let trimmed = false;
  if (text.length > BODY_LIMIT) {
    text = text.slice(0, BODY_LIMIT) + "\n\n[trimmed]";
    trimmed = true;
  }

  const date = decodeHeader(headers.date || "");
  return {
    from: decodeHeader(headers.from || ""),
    to: decodeHeader(headers.to || ""),
    subject: decodeHeader(headers.subject || "(no subject)"),
    date,
    body: text || "(empty message)",
    attachments: out.attachments,
    trimmed,
  };
}
