// games.js: the arcade: Trivia!, Blackjack and Minesweeper. Designed for
// linear d-pad navigation: questions, boards and hands are plain text,
// every move is 2-4 links or one form, state survives the back button
// in /data/games.json. Which games show is picked in settings > games.
import { readFileSync, writeFileSync } from "node:fs";
import { esc } from "../lib/page.js";
import { settings } from "../lib/settings.js";
import { TRIVIA, pickTrivia, shuffleAnswers } from "../lib/trivia.js";
import { LEVELS, newGame, reveal, won, flags, board, css as minesCss } from "../lib/mines.js";

export const path = "/games";
export const meta = { desc: "small games" };

const FILE = "/data/games.json";

const emptyState = () => ({
  trivia: { asked: [], current: null, order: null, last: null, score: { right: 0, wrong: 0 }, streak: 0, best: 0 },
  blackjack: { hand: null, score: { won: 0, lost: 0, push: 0 }, streak: 0 },
  mines: { game: null, wins: { easy: 0, medium: 0, hard: 0 } },
});

function load() {
  try {
    const s = JSON.parse(readFileSync(FILE, "utf8"));
    const d = emptyState();
    return {
      trivia: { ...d.trivia, ...s.trivia },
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
      if (!g.trivia && !g.blackjack && !g.mines) {
        body += `<div class="body small">no games ticked - pick some in settings</div>`;
      }
      if (g.trivia) {
        const t = st.trivia;
        body += row("/games/trivia", "Trivia!", `school knowledge · right ${t.score.right} · wrong ${t.score.wrong}`);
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
