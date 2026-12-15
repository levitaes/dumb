// mathmind.js — question generators for the three MathMind modes:
// times tables to 15, the powers of two an it person carries in their
// head, and mixed mental math with 2-3 digit numbers. Each generator
// returns { text, answer } — the app stores the current question so
// the answer on the phone is always checked against the right thing.
const ri = (lo, hi) => lo + Math.floor(Math.random() * (hi - lo + 1));

// a × b, both 2..15 (1×anything is not training)
export function genTimes() {
  const a = ri(2, 15);
  const b = ri(2, 15);
  return { text: `${a} × ${b}`, answer: a * b };
}

// half the time 2^x (x 4..16), half the time log2 of a power of two
// (exponent 4..20) — the two reflexes a coder needs
export function genPower2() {
  if (Math.random() < 0.5) {
    const e = ri(4, 16);
    return { text: `2^${e}`, answer: 2 ** e };
  }
  const e = ri(4, 20);
  return { text: `log2(${2 ** e})`, answer: e };
}

// mixed mental math: 2-3 digit add/sub, and exact division plus
// multiplication built from 2-3 digit numbers (division is generated
// as divisor × quotient so it always comes out even)
export function genMixed() {
  const kind = ["add", "sub", "mul", "div"][ri(0, 3)];
  if (kind === "add") {
    const a = ri(10, 999), b = ri(10, 999);
    return { text: `${a} + ${b}`, answer: a + b };
  }
  if (kind === "sub") {
    let a = ri(10, 999), b = ri(10, 999);
    if (b > a) [a, b] = [b, a];
    return { text: `${a} - ${b}`, answer: a - b };
  }
  if (kind === "mul") {
    const w = ri(0, 2);
    if (w === 0) { const a = ri(11, 99), b = ri(2, 9); return { text: `${a} × ${b}`, answer: a * b }; }
    if (w === 1) { const a = ri(100, 999), b = ri(2, 9); return { text: `${a} × ${b}`, answer: a * b }; }
    const a = ri(11, 99), b = ri(11, 99);
    return { text: `${a} × ${b}`, answer: a * b };
  }
  const w = ri(0, 1);
  if (w === 0) {
    const d = ri(3, 12), q = ri(3, 99);
    return { text: `${d * q} ÷ ${d}`, answer: q };
  }
  const d = ri(11, 25), q = ri(4, 40);
  return { text: `${d * q} ÷ ${d}`, answer: q };
}
