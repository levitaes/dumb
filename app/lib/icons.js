// the icons of the home grid, drawn here as lines and sent as small pngs.
// they are opaque and follow the theme colors, so the phone needs no
// transparency and no files have to be kept.
import { deflateSync } from "node:zlib";
import { settings } from "./settings.js";

// shapes sit on a 24 by 24 field, each one is a list of points
const line = (...p) => p;
const box = (x1, y1, x2, y2) => [[x1, y1], [x2, y1], [x2, y2], [x1, y2], [x1, y1]];
const arc = (cx, cy, r, from, to) => Array.from({ length: 25 }, (_, i) => {
  const a = ((from + ((to - from) * i) / 24) * Math.PI) / 180;
  return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
});
const circle = (cx, cy, r) => arc(cx, cy, r, 0, 360);
const dot = (x, y) => line([x, y], [x, y]);
const loop = (...parts) => {
  const p = parts.flat();
  return [...p, p[0]];
};
const gear = () => loop(Array.from({ length: 8 }, (_, i) =>
  [[-11, 9.5], [11, 9.5], [17, 7], [28, 7]].map(([d, r]) => {
    const a = ((i * 45 + d) * Math.PI) / 180;
    return [12 + r * Math.cos(a), 12 + r * Math.sin(a)];
  })).flat());

const SHAPES = {
  notes: [box(5, 3, 19, 21), line([9, 8], [15, 8]), line([9, 12], [15, 12]), line([9, 16], [13, 16])],
  todo: [box(4, 4, 20, 20), line([8, 12], [11, 15], [16, 9])],
  calendar: [box(4, 5, 20, 20), line([4, 10], [20, 10]), line([8, 3], [8, 7]), line([16, 3], [16, 7])],
  mail: [box(3, 5, 21, 19), line([3, 6], [12, 13], [21, 6])],
  discord: [loop(arc(12.5, 11.5, 8.5, 155, 475), [[4, 20]])],
  surfer: [circle(10.5, 10.5, 6.5), line([15.5, 15.5], [20.5, 20.5])],
  boards: [box(4, 4, 20, 10), box(4, 14, 20, 20)],
  maps: [loop(arc(12, 10, 7, 145, 395), [[12, 21.5]]), circle(12, 10, 2.5)],
  weather: [loop(arc(8, 15, 4, 90, 270), arc(12.5, 11.5, 5.5, 195, 345), arc(17, 15, 4, 280, 450))],
  news: [box(3, 5, 18, 19), line([18, 9], [21, 9], [21, 17], [18, 19]), line([7, 9], [14, 9]), line([7, 12], [14, 12]), line([7, 15], [14, 15])],
  games: [loop(arc(7, 12, 5, 180, 270), arc(17, 12, 5, 270, 360), arc(17, 13, 5, 0, 90), arc(7, 13, 5, 90, 180)),
    line([8, 10], [8, 15]), line([5.5, 12.5], [10.5, 12.5]), dot(15, 14), dot(18, 11)],
  settings: [gear(), circle(12, 12, 3)],
};

function distance(x, y, [ax, ay], [bx, by]) {
  const dx = bx - ax, dy = by - ay;
  const len = dx * dx + dy * dy;
  const t = len ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / len)) : 0;
  return Math.hypot(x - ax - t * dx, y - ay - t * dy);
}

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(Bun.hash.crc32(body) >>> 0, body.length + 4);
  return out;
}

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(String(hex).slice(i, i + 2), 16) || 0);

export function draw(name, size, bg, fg) {
  const back = rgb(bg);
  // a little softer than the text
  const ink = rgb(fg).map((v, i) => v * 0.78 + back[i] * 0.22);
  const scale = size / 24;
  const raw = Buffer.alloc((size * 3 + 1) * size); // every row starts with a 0 filter byte
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      const x = (px + 0.5) / scale, y = (py + 0.5) / scale;
      let d = Infinity;
      for (const s of SHAPES[name]) {
        for (let i = 1; i < s.length; i++) d = Math.min(d, distance(x, y, s[i - 1], s[i]));
      }
      const cover = Math.max(0, Math.min(1, (0.9 - d) * scale + 0.5));
      const at = py * (size * 3 + 1) + 1 + px * 3;
      for (let i = 0; i < 3; i++) raw[at + i] = Math.round(back[i] + (ink[i] - back[i]) * cover);
    }
  }
  const head = Buffer.alloc(13);
  head.writeUInt32BE(size, 0);
  head.writeUInt32BE(size, 4);
  head.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", head), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0)),
  ]);
}

export const ICON_SIZE = 22;
const cache = new Map();

// the colors are part of the address, so a new theme is not served old icons
export function iconUrl(name) {
  const { bg, fg } = settings.get("ui");
  return `/icon/${name}.png?c=${String(bg).slice(1)}${String(fg).slice(1)}`;
}

export function iconResponse(path) {
  const name = path.slice("/icon/".length).replace(/\.png$/, "");
  if (!Object.hasOwn(SHAPES, name)) return new Response("not found", { status: 404 });
  const { bg, fg } = settings.get("ui");
  const key = `${name} ${bg} ${fg}`;
  if (!cache.has(key)) {
    if (cache.size >= 48) cache.clear();
    cache.set(key, draw(name, ICON_SIZE, bg, fg));
  }
  return new Response(cache.get(key), { headers: { "Content-Type": "image/png", "Connection": "close" } });
}
