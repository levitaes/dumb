// auth.js — one login for the whole site, same mechanism as the main
// dashboard: scrypt against config.json, session cookie stored in sqlite.
// Login once on the phone, stay logged in for session_days (default 90).
import { Database } from "bun:sqlite";
import { scryptSync, randomBytes, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";

const db = new Database("/data/dumb.db", { create: true });
db.exec("PRAGMA journal_mode=WAL;");
db.exec(
  "CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, username TEXT NOT NULL, expires INTEGER NOT NULL);"
);

const readConfig = () => JSON.parse(readFileSync("/app/config.json", "utf8"));

// the site owner: first user in config.json. sessions are always issued
// for this identity, no matter which credential matched.
export function ownerUsername() {
  return Object.keys(readConfig().users || {})[0] || "levitaes";
}

export function verifyLogin(username, password) {
  const u = readConfig().users?.[username];
  if (!u) return false;
  return matchHash(password, u);
}

function matchHash(password, u) {
  try {
    const hash = scryptSync(password, Buffer.from(u.salt, "hex"), 64);
    const expected = Buffer.from(u.hash, "hex");
    return hash.length === expected.length && timingSafeEqual(hash, expected);
  } catch {
    return false;
  }
}

// the site owner: first user in config.json. pairing-pin sessions are
// issued for this identity.
export function ownerUsername() {
  return Object.keys(readConfig().users || {})[0] || "levitaes";
}

export function createSession(username) {
  const token = randomBytes(32).toString("hex");
  const days = readConfig().session_days || 90;
  db.query("INSERT INTO sessions(token,username,expires) VALUES(?,?,?)").run(
    token, username, Date.now() + days * 86400000
  );
  return { token, days };
}

export function cookieHeader(token, days) {
  return `sid=${token}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${days * 86400}`;
}

export function currentUser(req) {
  const m = (req.headers.get("cookie") || "").match(/(?:^|;\s*)sid=([a-f0-9]{64})/);
  if (!m) return null;
  const row = db.query("SELECT username, expires FROM sessions WHERE token=?").get(m[1]);
  if (!row || row.expires < Date.now()) return null;
  return row.username;
}

export function destroySession(req) {
  const m = (req.headers.get("cookie") || "").match(/sid=([a-f0-9]{64})/);
  if (m) db.query("DELETE FROM sessions WHERE token=?").run(m[1]);
}

// brute-force protection, same rule as the main dashboard:
// 10 failed logins → hard 5-minute lock, in memory.
// the pairing-pin flow uses a stricter limit of its own.
const fails = new Map();
export function loginLocked(key = "login") {
  const f = fails.get(key);
  if (!f?.lockUntil) return false;
  if (f.lockUntil > Date.now()) return true;
  fails.delete(key);
  return false;
}
export function recordLoginFail(key = "login", limit = 10, minutes = 5) {
  const f = fails.get(key) || { count: 0, lockUntil: 0 };
  f.count++;
  if (f.count >= limit) {
    f.count = 0;
    f.lockUntil = Date.now() + minutes * 60000;
  }
  fails.set(key, f);
}
export function clearFails(key = "login") {
  fails.delete(key);
}
