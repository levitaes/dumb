// t9.js: text typed in the phone's Abc mode, one press per letter of
// the wanted word, is turned back into key presses and then into words.
import { readFileSync } from "node:fs";

// what each key shows after 1, 2, 3 ... presses
const CYCLES = { 1: ".,?!1", 2: "abc2\u00e4", 3: "def3", 4: "ghi4", 5: "jkl5", 6: "mno6\u00f6", 7: "pqrs7\u00df", 8: "tuv8\u00fc", 9: "wxyz9", 0: " 0" };
const PRESSES = new Map();
for (const [key, cycle] of Object.entries(CYCLES)) [...cycle].forEach((ch, i) => PRESSES.set(ch, key.repeat(i + 1)));
PRESSES.set("\n", "0");

// the key a letter of a dictionary word sits on
const LETTER_KEY = new Map();
for (const key of "23456789") for (const ch of CYCLES[key]) if (!/\d/.test(ch)) LETTER_KEY.set(ch, key);
const keysOf = (word) => {
  let keys = "";
  for (const ch of word) {
    if (ch === "'") continue;
    const k = LETTER_KEY.get(ch) || LETTER_KEY.get(ch.normalize("NFD")[0]);
    if (!k) return "";
    keys += k;
  }
  return keys;
};

// the lists split contractions apart, so they are added back and the halves dropped
const CONTRACTIONS = { "i'm": 4e6, "don't": 4e6, "it's": 4e6, "you're": 2e6, "that's": 2e6, "i'll": 1.5e6, "can't": 1.2e6, "i've": 1e6, "what's": 1e6, "didn't": 1e6, "we're": 9e5, "he's": 8e5, "let's": 6e5, "there's": 6e5, "doesn't": 5e5, "won't": 5e5, "isn't": 4e5, "wasn't": 4e5 };
const FRAGMENTS = new Set("don didn doesn isn wasn aren couldn wouldn shouldn haven hasn ll ve re".split(" "));

// letters in a row on one key, as in "hello", may be typed with a single press, so
// nobody has to wait for the phone to move on. words are filed with such runs shortened
const shorten = (keys) => keys.replace(/(\d)\1+/g, "$1");
const runs = (keys) => keys.match(/(\d)\1*/g);
const SHORTCUT = 0.5;   // a word typed with every press is preferred over one that was cut short

// the words these presses can mean, likeliest first
function look(byShort, keys) {
  const typed = runs(keys);
  return (byShort.get(shorten(keys)) || [])
    .filter((c) => runs(c.keys).every((run, i) => typed[i].length <= run.length))   // never more presses than the word has
    .map((c) => ({ word: c.word, share: c.keys === keys ? c.share : c.share * SHORTCUT }))
    .sort((a, b) => b.share - a.share);
}

let dictionaries = null;   // read on first use, so the rest of dumb pays nothing
function load() {
  if (dictionaries) return dictionaries;
  const loaded = {};
  for (const lang of ["en", "de"]) {
    const entries = readFileSync(new URL(`./${lang}_50k.txt`, import.meta.url), "utf8").split("\n")
      .map((line) => line.trim().split(" "))
      .map(([word, count]) => [word, Number(count)])
      .filter(([word, count]) => word && count && /^\p{L}+$/u.test(word)
        && (word.length > 1 || (lang === "en" ? "ai" : "").includes(word))
        && !(lang === "en" && FRAGMENTS.has(word)));
    if (lang === "en") entries.push(...Object.entries(CONTRACTIONS));
    const total = entries.reduce((sum, [, n]) => sum + n, 0);
    const byShort = new Map();
    for (const [word, count] of entries) {
      const keys = keysOf(word);
      if (!keys) continue;
      const short = shorten(keys);
      if (!byShort.has(short)) byShort.set(short, []);
      byShort.get(short).push({ word, keys, share: count / total });
    }
    loaded[lang] = byShort;
  }
  return (dictionaries = loaded);
}

// split the typed text into words, punctuation and gaps
function tokens(typed) {
  const out = [];
  for (const ch of typed.toLowerCase().replace(/\r/g, "")) {
    const presses = PRESSES.get(ch);
    if (!presses) continue;
    const kind = presses[0] === "0" ? "gap" : presses[0] === "1" ? "mark" : "word";
    const last = out.at(-1);
    if (last?.kind === kind) { last.keys += presses; last.typed += ch; }
    else out.push({ kind, keys: presses, typed: ch });
  }
  return out;
}

// picks says which reading was chosen for a word, by its place in the sentence
export function decode(typed, picks = new Map()) {
  const dict = load();
  const list = tokens(typed);
  const words = list.filter((t) => t.kind === "word");
  // the language that explains all the words better wins, ties go to english
  const score = (lang) => words.reduce((sum, t) => sum + Math.log(look(dict[lang], t.keys)[0]?.share || 1e-9), 0);
  const lang = score("de") > score("en") ? "de" : "en";
  const other = lang === "en" ? "de" : "en";
  let start = true;
  const found_words = [];
  for (const t of list) {
    if (t.kind === "gap") continue;
    if (t.kind === "mark") {
      const mark = ".,?!"[(t.keys.length - 1) % 4];   // 1, 11, 111, 1111
      const last = found_words.at(-1);
      if (last) last.tail += mark;
      start = mark !== ",";
      continue;
    }
    // a word of the other language still shows when this one has nothing as likely
    const found = new Map();
    for (const [l, weight] of [[lang, 1], [other, 0.02]]) {
      for (const c of look(dict[l], t.keys)) found.set(c.word, Math.max(found.get(c.word) || 0, c.share * weight));
    }
    const ranked = [...found].sort((a, b) => b[1] - a[1]).map(([w]) => w);
    const shape = (w) => {
      if (lang === "en") w = w.replace(/^i(?=$|')/, "I");
      return start ? w[0].toUpperCase() + w.slice(1) : w;
    };
    // the letters as typed come last, which covers a name spelled the usual way
    const options = [...new Set([...ranked.slice(0, 8), t.typed].map(shape))];
    const pick = Math.min(picks.get(found_words.length) || 0, options.length - 1);
    found_words.push({ keys: t.keys, word: options[pick], options, pick, tail: "" });
    start = false;
  }
  const text = found_words.map((w) => w.word + w.tail).join(" ");
  return { text, lang, keys: list.map((t) => t.keys).join(""), words: found_words };
}
