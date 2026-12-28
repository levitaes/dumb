-- schema for a standalone notes database.
-- the notes app reads and writes this file directly, no api in between.
-- create it with: sqlite3 notesdata/dashboard.db < notes.schema.sql
-- then mount the folder in compose.yml: ./notesdata:/dashboard

CREATE TABLE notes(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL, title TEXT NOT NULL, body TEXT DEFAULT '',
  pinned INTEGER DEFAULT 0, updated_at INTEGER NOT NULL, tags TEXT NOT NULL DEFAULT '', deleted_at INTEGER);

CREATE TABLE note_images(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  note_id INTEGER NOT NULL,
  filename TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL,
  created_at INTEGER NOT NULL);

CREATE TABLE tags(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL, name TEXT NOT NULL, created_at INTEGER NOT NULL, pinned INTEGER DEFAULT 0,
  UNIQUE(username, name));

CREATE TABLE note_hist(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  note_id INTEGER NOT NULL, username TEXT NOT NULL,
  body TEXT NOT NULL, ts INTEGER NOT NULL);

CREATE TABLE todos(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL, name TEXT NOT NULL,
  done INTEGER DEFAULT 0, daily INTEGER DEFAULT 0,
  done_day INTEGER, completed_at INTEGER,
  pinned INTEGER DEFAULT 0, created_at INTEGER NOT NULL);
