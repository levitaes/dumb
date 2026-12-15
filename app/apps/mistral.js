// mistral.js — ai chat as a search-engine replacement for the dumbphone.
// type a question (cryptic is fine, the system prompt handles that), get
// a short plain-text answer. the conversation lives in /data and keeps
// context across turns; "new chat" wipes it.
// the api key and the system prompt (the "pre-prompt" describing your
// situation) live in settings > mistral.
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { esc } from "../lib/page.js";
import { settings } from "../lib/settings.js";

export const path = "/mistral";
export const meta = { desc: "ai search" };

const FILE = "/data/mistral.json";
const CONTEXT_TURNS = 12; // messages sent to the api as context
const HISTORY_CAP = 40;   // messages kept on disk

function loadChat() {
  try {
    if (existsSync(FILE)) {
      const d = JSON.parse(readFileSync(FILE, "utf8"));
      if (Array.isArray(d.messages)) return { lastError: "", ...d };
    }
  } catch {}
  return { messages: [], lastError: "" };
}

function saveChat(chat) {
  try { writeFileSync(FILE, JSON.stringify(chat)); } catch {}
}

function cfg() {
  const m = settings.get("mistral");
  return {
    key: process.env.MISTRAL_API_KEY || m.api_key || "",
    model: process.env.MISTRAL_MODEL || m.model || "mistral-small-latest",
    system: String(m.system || "").trim(),
  };
}

async function askMistral(messages, c) {
  const payload = [];
  if (c.system) payload.push({ role: "system", content: c.system });
  for (const m of messages.slice(-CONTEXT_TURNS)) {
    payload.push({ role: m.role, content: m.content });
  }
  const r = await fetch("https://api.mistral.ai/v1/chat/completions", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${c.key}`,
    },
    body: JSON.stringify({ model: c.model, messages: payload }),
    signal: AbortSignal.timeout(60000),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.message || j.error?.message || `HTTP ${r.status}`);
  // content is a plain string on small/medium but an array of text
  // blocks on larger/reasoning models - normalize both
  let reply = j.choices?.[0]?.message?.content;
  if (Array.isArray(reply)) {
    reply = reply
      .filter((b) => b?.type === "text" || typeof b?.text === "string")
      .map((b) => b.text)
      .join("\n");
  }
  if (typeof reply !== "string" || !reply.trim()) throw new Error("no answer from mistral");
  return reply.trim();
}

function chatPage(c) {
  const chat = loadChat();
  const ui = settings.get("ui");
  let body = `
<form method="post" action="/mistral/send">
<input type="text" name="q">
<input type="submit" value="send">
</form>
`;
  if (chat.lastError) body += `<div class="err">${esc(chat.lastError)}</div>`;
  const msgs = [...chat.messages].reverse(); // newest right under the input
  if (!msgs.length && !chat.lastError) {
    body += `<div class="body small">ask anything - short and misspelled is fine</div>`;
  }
  for (const m of msgs) {
    const who = m.role === "user" ? "you" : "mistral";
    body += `<div class="msg"><span class="small">${esc(who)}</span><pre>${esc(m.content)}</pre></div>`;
  }
  return c.send({
    title: "mistral",
    body,
    actions: [["new chat", "/mistral/new"]],
    css: `.msg{padding:7px 10px;border-bottom:1px solid ${ui.line}}`,
  });
}

export const routes = [
  { method: "GET", pattern: "/mistral", fn: (c) => chatPage(c) },

  {
    // post-send-redirect: back button friendly, no double submits
    method: "POST",
    pattern: "/mistral/send",
    fn: async (c) => {
      const q = ((await c.f("q")) || "").trim();
      if (!q) return c.redirect("/mistral");
      const chat = loadChat();
      chat.messages.push({ role: "user", content: q.slice(0, 2000), ts: Date.now() });
      chat.lastError = "";
      const conf = cfg();
      try {
        if (!conf.key) throw new Error("no api key set - settings > mistral");
        const reply = await askMistral(chat.messages, conf);
        chat.messages.push({ role: "assistant", content: reply, ts: Date.now() });
      } catch (e) {
        chat.lastError = String(e?.message || e);
      }
      chat.messages = chat.messages.slice(-HISTORY_CAP);
      saveChat(chat);
      return c.redirect("/mistral");
    },
  },

  {
    method: "GET",
    pattern: "/mistral/new",
    fn: (c) => {
      saveChat({ messages: [], lastError: "" });
      return c.redirect("/mistral");
    },
  },
];
