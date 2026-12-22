import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

const path = process.env.DB_PATH || "./data/cruises.db";
mkdirSync(dirname(path), { recursive: true });
export const db = new DatabaseSync(path);
db.exec(`
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS cruises (
  id INTEGER PRIMARY KEY,
  package_code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  ship TEXT, ship_code TEXT NOT NULL, nights INTEGER, port TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS sailings (
  id INTEGER PRIMARY KEY,
  cruise_id INTEGER NOT NULL REFERENCES cruises(id) ON DELETE CASCADE,
  sail_date TEXT NOT NULL,
  UNIQUE (cruise_id, sail_date)
);
CREATE TABLE IF NOT EXISTS cruise_cabins (
  cruise_id INTEGER NOT NULL REFERENCES cruises(id) ON DELETE CASCADE,
  cabin TEXT NOT NULL,
  PRIMARY KEY (cruise_id, cabin)
);
-- price NULL = that cabin type was not on sale at that check
CREATE TABLE IF NOT EXISTS prices (
  id INTEGER PRIMARY KEY,
  sailing_id INTEGER NOT NULL REFERENCES sailings(id) ON DELETE CASCADE,
  cabin TEXT NOT NULL,
  source TEXT NOT NULL,
  price REAL, currency TEXT,
  checked_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS prices_lookup ON prices (sailing_id, cabin, source, checked_at);
CREATE TABLE IF NOT EXISTS checks (
  id INTEGER PRIMARY KEY,
  started_at TEXT NOT NULL, ok INTEGER NOT NULL, message TEXT
);
`);

export function tx(fn) {
  db.exec("BEGIN");
  try { const r = fn(); db.exec("COMMIT"); return r; }
  catch (e) { db.exec("ROLLBACK"); throw e; }
}
