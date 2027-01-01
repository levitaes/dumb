// games.js: the arcade: Trivia!, MathMind, Blackjack and Minesweeper. Designed for
// linear d-pad navigation: questions, boards and hands are plain text,
// every move is 2-4 links or one form, state survives the back button
// in /data/games.json. Which games show is picked in settings > games.
import { readFileSync, writeFileSync } from "node:fs";
import { esc } from "../lib/page.js";
import { settings } from "../lib/settings.js";
import { TRIVIA, pickTrivia, shuffleAnswers } from "../lib/trivia.js";
import { genTimes, genPower2, genMixed } from "../lib/mathmind.js";
import { LEVELS, newGame, reveal, won, flags, board, css as minesCss } from "../lib/mines.js";

export const path = "/games";
export const meta = { desc: "small games" };

const FILE = "/data/games.json";

const emptyState = () => ({
  trivia: { asked: [], current: null, order: null, last: null, score: { right: 0, wrong: 0 }, streak: 0, best: 0 },
  math: {
    times: { q: null, streak: 0, best: 0 },
    power2: { q: null, streak: 0, best: 0 },
    mixed: { q: null, streak: 0, best: 0 },
  },
  last: {}, // per math mode: { ok, text, correct, given }
  blackjack: { hand: null, score: { won: 0, lost: 0, push: 0 }, streak: 0 },
  mines: { game: null, wins: { easy: 0, medium: 0, hard: 0 } },
});

function load() {
  try {
    const s = JSON.parse(readFileSync(FILE, "utf8"));
    const d = emptyState();
    return {
      trivia: { ...d.trivia, ...s.trivia },
      math: {
        times: { ...d.math.times, ...(s.math || {}).times },
        power2: { ...d.math.power2, ...(s.math || {}).power2 },
        mixed: { ...d.math.mixed, ...(s.math || {}).mixed },
      },
      last: { ...(s.last || {}) },
      blackjack: { ...d.blackjack, ...s.blackjack },
      mines: { ...d.mines, ...s.mines },
    };
  } catch {
    return emptyState();
  }
}

function save(st) {
  try { writeFileSync(FILE, JSON.stringify(st)); } catch {}
}

// default-on: a game hides only when explicitly unticked in settings
function enabledGames() {
  const g = settings.get("games");
  return {
    trivia: g.trivia !== false,
    mathmind: g.mathmind !== false,
    blackjack: g.blackjack !== false,
    mines: g.mines !== false,
  };
}

// ---- shared bits ----
const row = (href, label, small = "") =>
  `<a class="row" href="${esc(href)}"><b>${esc(label)}</b>${small ? `<span class="small">${esc(small)}</span>` : ""}</a>`;

// ---- trivia ----
function triviaPage(c, st) {
  const t = st.trivia;
  let note = "";
  if (t.current == null || !TRIVIA[t.current]) {
    if (t.asked.length >= TRIVIA.length) {
      t.asked = [];
      note = `all ${TRIVIA.length} seen - starting over`;
    }
    // never repeat the question that was just answered, even across a reset
    const skip = [...t.asked];
    if (t.last && Number.isInteger(t.last.id)) skip.push(t.last.id);
    t.current = pickTrivia(skip);
    if (t.current == null) t.current = 0;
    t.order = shuffleAnswers(TRIVIA[t.current]);
    save(st);
  }
  const q = TRIVIA[t.current];
  if (!Array.isArray(t.order) || t.order.length !== q.a.length) {
    t.order = shuffleAnswers(q);
    save(st);
  }
  let body = "";
  if (t.last) {
    body += t.last.ok
      ? `<div class="body"><b>right!</b> <span class="small">streak ${t.streak}</span></div>`
      : `<div class="err">wrong - ${esc(t.last.qtext)} was <b>${esc(t.last.correct)}</b></div>`;
  }
  if (note) body += `<div class="body small">${esc(note)}</div>`;
  body += `<div class="body"><b>${esc(q.q)}</b></div>`;
  t.order.forEach((ai, pos) => {
    body += row(`/games/trivia/answer/${pos}`, q.a[ai]);
  });
  body += `<div class="body small">${esc(q.cat)} · seen ${t.asked.length}/${TRIVIA.length} · right ${t.score.right} · wrong ${t.score.wrong} · best streak ${t.best}</div>`;
  return c.send({ title: "trivia", body, actions: [["games", "/games"], ["reset score", "/games/trivia/reset"]] });
}

// ---- mathmind ----
const MATH_MODES = {
  times: { name: "times tables", gen: genTimes, hint: "2×2 up to 15×15" },
  power2: { name: "powers of two", gen: genPower2, hint: "2^x and log2 - coder reflexes" },
  mixed: { name: "mental math", gen: genMixed, hint: "+ - × ÷ with 2-3 digit numbers" },
};

// t9-friendly integer parse, the whole keypad: in letter mode the
// phone still presses number keys, so every letter maps back to the
// digit of its key ("pqr" and "s" are a 7), a space is the 0 key, and
// the 1 key's punctuation (. , ? ! - : ; ') is a 1. "pt" is 78, "g "
// is 40, "..m" is 116, digits mix in freely. anything else drops;
// nothing usable left: null, the caller ignores it without penalty.
const T9 = {
  a: "2", b: "2", c: "2", d: "3", e: "3", f: "3",
  g: "4", h: "4", i: "4", j: "5", k: "5", l: "5",
  m: "6", n: "6", o: "6", p: "7", q: "7", r: "7", s: "7",
  t: "8", u: "8", v: "8", w: "9", x: "9", y: "9", z: "9",
};
function parseAnswer(s) {
  const raw = String(s || "");
  if (!raw.trim()) return null; // nothing typed: no penalty
  let out = "";
  for (const ch of raw.toLowerCase()) {
    if (ch >= "0" && ch <= "9") out += ch;
    else if (T9[ch]) out += T9[ch];
    else if (ch === " ") out += "0"; // the 0 key in letter mode
    else if (".,?!-:;'".includes(ch)) out += "1"; // the 1 key in letter mode
  }
  if (!/^\d+$/.test(out)) return null;
  return Number(out);
}

function mathPage(c, st, mode) {
  const m = st.math[mode];
  if (!m.q) { m.q = MATH_MODES[mode].gen(); save(st); }
  let body = "";
  const last = st.last[mode];
  if (last) {
    body += last.ok
      ? `<div class="body"><b>right!</b> <span class="small">streak ${m.streak}</span></div>`
      : `<div class="err">wrong - ${esc(last.text)} = <b>${esc(String(last.correct))}</b> (you: ${esc(String(last.given))}</div>`;
  }
  body += `
<div class="body"><b>${esc(m.q.text)} = ?</b></div>
<form method="post" action="/games/math/${esc(mode)}">
<label>answer</label><input type="tel" name="a" pattern="[0-9]*">
<input type="submit" value="check">
</form>
<div class="body small">${esc(MATH_MODES[mode].hint)} · t9 letters work · streak ${m.streak} · best ${m.best}</div>`;
  return c.send({ title: MATH_MODES[mode].name, body, actions: [["games", "/games"]] });
}

// ---- blackjack ----
const SUITS = ["Hearts", "Diamonds", "Clubs", "Spades"];
const RANKS = ["2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K", "A"];

function newDeck() {
  const deck = [];
  for (const s of SUITS) for (const r of RANKS) deck.push({ s, r });
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

const rankVal = (r) => (r === "A" ? 11 : ["J", "Q", "K"].includes(r) ? 10 : Number(r));

function handValue(cards) {
  let v = 0, aces = 0;
  for (const c of cards) { v += rankVal(c.r); if (c.r === "A") aces++; }
  while (v > 21 && aces > 0) { v -= 10; aces--; }
  return v;
}

const cardText = (c) => `${c.s} ${c.r}`;

function dealHand(st) {
  const deck = newDeck();
  const player = [deck.pop(), deck.pop()];
  const dealer = [deck.pop(), deck.pop()];
  const hand = { deck, player, dealer, done: false, result: null };
  const pv = handValue(player), dv = handValue(dealer);
  if (pv === 21 || dv === 21) {
    hand.done = true;
    hand.result = pv === 21 && dv === 21 ? "push" : pv === 21 ? "blackjack" : "dealer";
  }
  st.blackjack.hand = hand;
  return hand;
}

function dealerPlays(hand) {
  while (handValue(hand.dealer) < 17) hand.dealer.push(hand.deck.pop());
}

function settle(hand) {
  const pv = handValue(hand.player), dv = handValue(hand.dealer);
  hand.result = pv > dv ? "won" : pv === dv ? "push" : "lost";
}

function scoreResult(st, result) {
  const s = st.blackjack;
  if (result === "won" || result === "blackjack") { s.score.won++; s.streak++; }
  else if (result === "push") s.score.push++;
  else { s.score.lost++; s.streak = 0; }
}

const RESULT_TEXT = {
  won: "you win!", lost: "dealer wins", push: "push - tie, nobody wins",
  blackjack: "blackjack! you win!", bust: "bust - you went over 21",
  dealer: "dealer blackjack - you lose",
};

function blackjackPage(c, st) {
  const bj = st.blackjack;
  const h = bj.hand;
  let body = `<div class="body small">get closer to 21 than the dealer without going over. J/Q/K = 10, A = 1 or 11. dealer draws to 17.</div>`;
  if (!h) {
    body += `<div class="body"><b>ready to play?</b></div>`;
    body += row("/games/blackjack/deal", "deal", "start a hand");
  } else {
    const done = h.done;
    const dealerCards = done
      ? h.dealer.map(cardText).join(", ")
      : `${cardText(h.dealer[0])}, [hidden]`;
    body += `<div class="body">dealer: ${esc(dealerCards)}${done ? ` <b>(${handValue(h.dealer)})</b>` : ""}</div>`;
    body += `<div class="body">you: ${esc(h.player.map(cardText).join(", "))} <b>(${handValue(h.player)})</b></div>`;
    if (done) {
      body += `<div class="body"><b>${esc(RESULT_TEXT[h.result] || "")}</b></div>`;
      body += row("/games/blackjack/deal", "new hand", "deal again");
    } else {
      body += `<div class="body small">your move:</div>`;
      body += row("/games/blackjack/hit", "hit", "take another card");
      body += row("/games/blackjack/stand", "stand", "keep your cards, dealer plays");
      if (h.player.length === 2) body += row("/games/blackjack/double", "double", "take one card, then stand");
    }
  }
  body += `<div class="body small">won ${bj.score.won} · lost ${bj.score.lost} · push ${bj.score.push} · streak ${bj.streak}</div>`;
  return c.send({ title: "blackjack", body, actions: [["games", "/games"]] });
}

// ---- minesweeper ----
function minesPage(c) {
  const st = load();
  const m = st.mines;
  const level = c.q.get("new");
  if (Object.hasOwn(LEVELS, level || "")) {
    m.game = newGame(level);
    save(st);
  } else if (!m.game) {
    // saved at once, or the links would belong to a game that is gone
    m.game = newGame("easy");
    save(st);
  } else if (c.q.has("c") && c.q.get("g") === m.game.id) {
    const before = won(m.game);
    reveal(m.game, Number(c.q.get("c")));
    if (!before && won(m.game)) m.wins[m.game.level]++;
    save(st);
  }
  const game = m.game;
  const status = game.boom !== null ? "boom, you hit a mine" : won(game) ? "cleared, you win"
    : `${LEVELS[game.level].mines} mines, ${flags(game).size} found`;
  const body = `${board(game)}
<div class="body small">${status}</div>
<div class="aline">${Object.keys(LEVELS).map((l) => `<a href="/games/mines?new=${l}">new ${l}</a>`).join(" | ")} | <a href="/games">games</a></div>
<div class="body small">won: ${Object.keys(LEVELS).map((l) => `${l} ${m.wins[l]}`).join(", ")}</div>
<div class="stretch">&nbsp;</div>`;
  // no action line on top: the board sits high, near where the pointer starts
  return c.send({ title: "mines", body, noTop: true, css: minesCss() });
}

// ---- routes ----
export const routes = [
  {
    method: "GET",
    pattern: "/games",
    fn: (c) => {
      const st = load();
      const g = enabledGames();
      let body = "";
      if (!g.trivia && !g.mathmind && !g.blackjack && !g.mines) {
        body += `<div class="body small">no games ticked - pick some in settings</div>`;
      }
      if (g.trivia) {
        const t = st.trivia;
        body += row("/games/trivia", "Trivia!", `school knowledge · right ${t.score.right} · wrong ${t.score.wrong}`);
      }
      if (g.mathmind) {
        const best = Math.max(st.math.times.best, st.math.power2.best, st.math.mixed.best);
        body += row("/games/math", "MathMind", `mental math training · best streak ${best}`);
      }
      if (g.blackjack) {
        const b = st.blackjack;
        body += row("/games/blackjack", "Blackjack", `won ${b.score.won} · lost ${b.score.lost}`);
      }
      if (g.mines) {
        const wins = Object.values(st.mines.wins).reduce((a, b) => a + b, 0);
        body += row("/games/mines", "Minesweeper", `played with the cursor, won ${wins}`);
      }
      return c.send({ title: "games", body });
    },
  },

  { method: "GET", pattern: "/games/mines", fn: minesPage },

  // ---- trivia ----
  {
    method: "GET",
    pattern: "/games/trivia",
    fn: (c) => triviaPage(c, load()),
  },
  {
    method: "GET",
    pattern: "/games/trivia/answer/:i",
    fn: (c) => {
      const st = load();
      const t = st.trivia;
      if (t.current == null || !TRIVIA[t.current]) return c.redirect("/games/trivia");
      const q = TRIVIA[t.current];
      const order = Array.isArray(t.order) && t.order.length === q.a.length
        ? t.order
        : q.a.map((_, i) => i);
      const pos = Math.max(0, Math.min(q.a.length - 1, Number(c.params[0]) || 0));
      const ok = order[pos] === q.c;
      if (ok) { t.score.right++; t.streak++; t.best = Math.max(t.best, t.streak); }
      else { t.score.wrong++; t.streak = 0; }
      t.asked.push(t.current);
      t.last = { id: t.current, ok, qtext: q.q, correct: q.a[q.c] };
      t.current = null;
      t.order = null;
      save(st);
      return c.redirect("/games/trivia");
    },
  },
  {
    method: "GET",
    pattern: "/games/trivia/reset",
    fn: (c) => {
      const st = load();
      st.trivia = emptyState().trivia;
      save(st);
      return c.redirect("/games/trivia");
    },
  },

  // ---- mathmind ----
  {
    method: "GET",
    pattern: "/games/math",
    fn: (c) => {
      const st = load();
      let body = "";
      for (const [id, m] of Object.entries(MATH_MODES)) {
        body += row(`/games/math/${id}`, m.name, `${m.hint} · streak ${st.math[id].streak} · best ${st.math[id].best}`);
      }
      return c.send({ title: "mathmind", body, actions: [["games", "/games"]] });
    },
  },
  {
    method: "GET",
    pattern: "/games/math/:mode",
    fn: (c) => {
      const mode = String(c.params[0] || "");
      if (!MATH_MODES[mode]) return c.redirect("/games/math");
      return mathPage(c, load(), mode);
    },
  },
  {
    method: "POST",
    pattern: "/games/math/:mode",
    fn: async (c) => {
      const mode = String(c.params[0] || "");
      if (!MATH_MODES[mode]) return c.redirect("/games/math");
      const st = load();
      const m = st.math[mode];
      if (!m.q) return c.redirect(`/games/math/${mode}`);
      const given = parseAnswer(await c.f("a"));
      if (given == null) return c.redirect(`/games/math/${mode}`); // empty or mangled: no penalty
      const ok = given === m.q.answer;
      if (ok) { m.streak++; m.best = Math.max(m.best, m.streak); }
      else m.streak = 0;
      st.last[mode] = { ok, text: m.q.text, correct: m.q.answer, given };
      m.q = MATH_MODES[mode].gen();
      save(st);
      return c.redirect(`/games/math/${mode}`);
    },
  },

  // ---- blackjack ----
  {
    method: "GET",
    pattern: "/games/blackjack",
    fn: (c) => blackjackPage(c, load()),
  },
  {
    method: "GET",
    pattern: "/games/blackjack/deal",
    fn: (c) => {
      const st = load();
      const h = dealHand(st);
      if (h.done) scoreResult(st, h.result);
      save(st);
      return c.redirect("/games/blackjack");
    },
  },
  {
    method: "GET",
    pattern: "/games/blackjack/hit",
    fn: (c) => {
      const st = load();
      const h = st.blackjack.hand;
      if (!h || h.done) return c.redirect("/games/blackjack");
      h.player.push(h.deck.pop());
      const v = handValue(h.player);
      if (v > 21) { h.done = true; h.result = "bust"; scoreResult(st, h.result); }
      else if (v === 21) { dealerPlays(h); settle(h); h.done = true; scoreResult(st, h.result); }
      save(st);
      return c.redirect("/games/blackjack");
    },
  },
  {
    method: "GET",
    pattern: "/games/blackjack/stand",
    fn: (c) => {
      const st = load();
      const h = st.blackjack.hand;
      if (!h || h.done) return c.redirect("/games/blackjack");
      dealerPlays(h);
      settle(h);
      h.done = true;
      scoreResult(st, h.result);
      save(st);
      return c.redirect("/games/blackjack");
    },
  },
  {
    method: "GET",
    pattern: "/games/blackjack/double",
    fn: (c) => {
      const st = load();
      const h = st.blackjack.hand;
      if (!h || h.done || h.player.length !== 2) return c.redirect("/games/blackjack");
      h.player.push(h.deck.pop()); // exactly one card, then it is the dealer's turn
      if (handValue(h.player) > 21) { h.done = true; h.result = "bust"; }
      else { dealerPlays(h); settle(h); h.done = true; }
      scoreResult(st, h.result);
      save(st);
      return c.redirect("/games/blackjack");
    },
  },
];
