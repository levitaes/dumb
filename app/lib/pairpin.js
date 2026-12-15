// pairpin.js — one-time pairing PIN, generated manually on the server
// (newpin.sh) and written to /data/pairpin.json. The next device that
// enters it gets a session; the PIN is consumed on success.
import { readFileSync, unlinkSync, existsSync } from "node:fs";

const FILE = "/data/pairpin.json";

export function check(pin) {
  try {
    if (!existsSync(FILE)) return false;
    const d = JSON.parse(readFileSync(FILE, "utf8"));
    if (!d.pin || !d.expires) return false;
    if (Date.now() / 1000 > d.expires) return false;
    return String(d.pin).padStart(4, "0") === String(pin).padStart(4, "0");
  } catch {
    return false;
  }
}

export function consume() {
  try { unlinkSync(FILE); } catch {}
}
