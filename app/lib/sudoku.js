// sudoku.js: sudoku played with the cursor.
// A number is picked once below the board and then placed with one click per
// field, because the pointer jumps to the middle after every click.
import { randomInt } from "node:crypto";
import { settings } from "./settings.js";

// how many numbers are given. Easy and medium are solved by always finding a
// field or a number with only one choice, hard needs more than that
export const LEVELS = { easy: 40, medium: 32, hard: 24 };

// ---- the rules, a board is 81 numbers, 0 is empty ----
const row = (i) => Math.floor(i / 9), col = (i) => i % 9;
const box = (i) => Math.floor(row(i) / 3) * 3 + Math.floor(col(i) / 3);
const ALL = [...Array(81).keys()];
const PEERS = ALL.map((i) => ALL.filter((j) => j !== i && (row(j) === row(i) || col(j) === col(i) || box(j) === box(i))));
const UNITS = [row, col, box].flatMap((of) => [...Array(9).keys()].map((n) => ALL.filter((i) => of(i) === n)));
const choices = (g, i) => {
  const used = new Set(PEERS[i].map((j) => g[j]));
  return [1, 2, 3, 4, 5, 6, 7, 8, 9].filter((n) => !used.has(n));
};

function shuffle(list) {
  for (let i = list.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

// counts solutions up to the limit, always trying the tightest field first.
// With mix the choices come in random order and the first solution stays in g
function solve(g, limit = 2, mix = false) {
  let best = -1, options = null;
  for (let i = 0; i < 81; i++) {
    if (g[i]) continue;
    const c = choices(g, i);
    if (!options || c.length < options.length) [best, options] = [i, c];
    if (c.length < 2) break;
  }
  if (best < 0) return 1;
  let found = 0;
  for (const n of mix ? shuffle(options) : options) {
    g[best] = n;
    found += solve(g, limit - found, mix);
    if (found >= limit) {
      if (!mix) g[best] = 0;
      return found;
    }
  }
  g[best] = 0;
  return found;
}

// solves with single choices only, true when that fills the board
export function bySingles(puzzle) {
  const g = [...puzzle];
  for (let more = true; more;) {
    more = false;
    for (let i = 0; i < 81; i++) {
      if (g[i]) continue;
      const c = choices(g, i);
      if (c.length === 1) { g[i] = c[0]; more = true; }
    }
    for (const unit of UNITS) {
      for (let n = 1; n <= 9; n++) {
        const at = unit.filter((i) => !g[i] && choices(g, i).includes(n));
        if (at.length === 1) { g[at[0]] = n; more = true; }
      }
    }
  }
  return g.every(Boolean);
}

function dig(givens) {
  const g = Array(81).fill(0);
  solve(g, 1, true);
  let left = 81;
  // a number goes only while there is still exactly one solution
  for (const i of shuffle([...ALL])) {
    if (left <= givens) break;
    const n = g[i];
    g[i] = 0;
    if (solve(g) === 1) left--;
    else g[i] = n;
  }
  return g;
}

export function puzzle(level) {
  let g;
  for (let tries = 0; tries < 60; tries++) {
    g = dig(LEVELS[level]);
    if (bySingles(g) === (level !== "hard")) break;
  }
  return g;
}

export const solutions = (g) => solve([...g]);
export const clashes = (g) => new Set(ALL.filter((i) => g[i] && PEERS[i].some((j) => g[j] === g[i])));
export const solved = (g) => g.every(Boolean) && !clashes(g).size;

export const newGame = (level) => {
  const given = puzzle(level);
  return { id: randomInt(1e9).toString(36), level, given, cells: [...given], pick: 1 };
};
// ---- the board on screen ----
export function board(game) {
  const done = solved(game.cells), bad = clashes(game.cells);
  let rows = "";
  for (let y = 0; y < 9; y++) {
    let cells = "";
    for (let x = 0; x < 9; x++) {
      const i = y * 9 + x, n = game.cells[i];
      const cls = [(Math.floor(y / 3) + Math.floor(x / 3)) % 2 ? "b" : "", game.given[i] ? "g" : "",
        n && n === game.pick && !done ? "same" : "", bad.has(i) ? "bad" : ""].filter(Boolean).join(" ");
      const text = n || "&nbsp;";
      cells += `<td${cls ? ` class="${cls}"` : ""}>${game.given[i] || done
        ? `<span>${text}</span>` : `<a href="/games/sudoku?g=${game.id}&amp;c=${i}">${text}</a>`}</td>`;
    }
    rows += `<tr>${cells}</tr>`;
  }
  return `<table class="su">${rows}</table>`;
}

// numbers that are on the board nine times are dimmed, x rubs out
export function pad(game) {
  const cells = [1, 2, 3, 4, 5, 6, 7, 8, 9, 0].map((n) => {
    const cls = n === game.pick ? "on" : n && game.cells.filter((v) => v === n).length >= 9 ? "full" : "";
    return `<td${cls ? ` class="${cls}"` : ""}><a href="/games/sudoku?g=${game.id}&amp;n=${n}">${n || "x"}</a></td>`;
  });
  return `<table class="su pad"><tr>${cells.join("")}</tr></table>`;
}

export function css() {
  const ui = settings.get("ui");
  return `.su{width:226px;table-layout:fixed;border-collapse:separate;border-spacing:1px;background:#000;margin:2px auto;text-align:center;font-size:15px;}
.su td{padding:0;background:#3a3a3a;color:#8ab8ff;}
.su td.b{background:#222222;}
.su a,.su span{display:block;padding:3px 0;line-height:18px;color:#8ab8ff;}
.su td.g span{color:#fff;font-weight:bold;}
.su td.same{background:#5a3a10;}
.su td.bad{background:#8a2020;}
.su td.bad a,.su td.bad span{color:#fff;}
.pad{margin-top:4px;}
.pad td a{color:#fff;padding:5px 0;}
.pad td.on{background:${ui.accent};}
.pad td.full a{color:#666;}
.stretch{width:110%;height:1px;overflow:hidden;font-size:1px;line-height:1px;}`;
}
