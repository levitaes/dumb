// mines.js: minesweeper played with the cursor.
// A strip a little wider than the screen makes opera mini give a pointer, so
// any field is one click away. Flags set themselves: a field is flagged once
// the numbers on the board prove there is a mine under it.
import { randomInt } from "node:crypto";
import { settings } from "./settings.js";

const W = 9;
export const LEVELS = { easy: { h: 9, mines: 10 }, medium: { h: 11, mines: 20 }, hard: { h: 16, mines: 34 } };

// ---- the board, fields are numbered row by row ----
export function around(i, h) {
  const x = i % W, y = Math.floor(i / W), out = [];
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const a = x + dx, b = y + dy;
      if ((dx || dy) && a >= 0 && a < W && b >= 0 && b < h) out.push(b * W + a);
    }
  }
  return out;
}

const count = (game, i) => around(i, game.h).filter((n) => game.bombs.includes(n)).length;

export const newGame = (level) => ({
  id: randomInt(1e9).toString(36), level, h: LEVELS[level].h, bombs: [], open: [], boom: null,
});

// mines are laid on the first click, never on that field or next to it
function lay(game, first) {
  const clear = new Set([first, ...around(first, game.h)]);
  const free = [...Array(W * game.h).keys()].filter((i) => !clear.has(i));
  while (game.bombs.length < LEVELS[game.level].mines) game.bombs.push(free.splice(randomInt(free.length), 1)[0]);
}

export const won = (game) => game.bombs.length > 0 && game.open.length === W * game.h - game.bombs.length;

export function reveal(game, i) {
  if (game.boom !== null || won(game) || !Number.isInteger(i) || i < 0 || i >= W * game.h) return;
  if (!game.bombs.length) lay(game, i);
  if (game.open.includes(i) || flags(game).has(i)) return;
  if (game.bombs.includes(i)) {
    game.boom = i;
    return;
  }
  // an empty field opens everything around it
  const open = new Set(game.open), todo = [i];
  while (todo.length) {
    const n = todo.pop();
    if (open.has(n)) continue;
    open.add(n);
    if (!count(game, n)) todo.push(...around(n, game.h));
  }
  game.open = [...open];
}

// what follows from the open numbers alone, never from where the mines are.
// A number with as many unknown neighbours as missing mines marks them all, and
// a number that has all its mines makes the rest safe. Repeat until it stops.
export function flags(game) {
  const open = new Set(game.open), mine = new Set(), safe = new Set();
  const numbers = game.open.map((i) => ({ near: around(i, game.h), n: count(game, i) }));
  for (let more = true; more;) {
    more = false;
    for (const { near, n } of numbers) {
      const unknown = near.filter((x) => !open.has(x) && !mine.has(x) && !safe.has(x));
      if (!unknown.length) continue;
      const missing = n - near.filter((x) => mine.has(x)).length;
      const into = missing === unknown.length ? mine : missing === 0 ? safe : null;
      if (!into) continue;
      unknown.forEach((x) => into.add(x));
      more = true;
    }
  }
  return mine;
}

// ---- the board on screen ----
const COLORS = ["", "#5b9bff", "#5cc46a", "#ff6b6b", "#c58bff"];

export function board(game) {
  const over = game.boom !== null, done = won(game);
  const open = new Set(game.open), marked = over || done ? new Set() : flags(game);
  let rows = "";
  for (let y = 0; y < game.h; y++) {
    let cells = "";
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (open.has(i)) {
        const n = count(game, i);
        cells += `<td class="o"><span${n ? ` style="color:${COLORS[Math.min(n, 4)]}"` : ""}>${n || "&nbsp;"}</span></td>`;
      } else if (i === game.boom) cells += '<td class="boom"><span>*</span></td>';
      else if (over && game.bombs.includes(i)) cells += '<td class="f"><span>*</span></td>';
      else if (marked.has(i) || (done && game.bombs.includes(i))) cells += '<td class="f"><span>F</span></td>';
      else if (over) cells += "<td><span>&nbsp;</span></td>";
      else cells += `<td><a href="/games/mines?g=${game.id}&amp;c=${i}">&nbsp;</a></td>`;
    }
    rows += `<tr>${cells}</tr>`;
  }
  return `<table class="mines">${rows}</table>`;
}

export function css() {
  const ui = settings.get("ui");
  return `.mines{width:${W * 25 + 1}px;table-layout:fixed;border-collapse:separate;border-spacing:1px;background:#000;margin:2px auto;text-align:center;font-size:14px;font-weight:bold;}
.mines td{width:24px;padding:0;background:#4a4a4a;}
.mines a,.mines span{display:block;padding:3px 0;line-height:18px;}
.mines td.o{background:#161616;}
.mines td.f{color:${ui.accent};}
.mines td.boom{background:#a02020;color:#fff;}
.stretch{width:110%;height:1px;overflow:hidden;font-size:1px;line-height:1px;}`;
}
