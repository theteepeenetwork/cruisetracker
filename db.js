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

// Added after the first release. Each step is additive and safe to run on every start.
if (!db.prepare("PRAGMA table_info(sailings)").all().some((c) => c.name === "itin_code"))
  db.exec("ALTER TABLE sailings ADD COLUMN itin_code TEXT");
if (!db.prepare("PRAGMA table_info(cruises)").all().some((c) => c.name === "line"))
  db.exec("ALTER TABLE cruises ADD COLUMN line TEXT NOT NULL DEFAULT 'C'"); // C Celebrity, R Royal Caribbean
db.exec(`
CREATE TABLE IF NOT EXISTS lookups (
  source TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL,
  PRIMARY KEY (source, key)
);
CREATE TABLE IF NOT EXISTS source_status (
  source TEXT PRIMARY KEY,
  last_ok_at TEXT, last_error TEXT, last_error_at TEXT,
  failures INTEGER NOT NULL DEFAULT 0
);
`);

// What a retailer has learned about where a sailing lives on its site, kept between checks.
export const memory = {
  get: (source, key) => db.prepare("SELECT value FROM lookups WHERE source = ? AND key = ?").get(source, key)?.value ?? null,
  set: (source, key, value) => db.prepare("INSERT INTO lookups (source, key, value) VALUES (?,?,?) ON CONFLICT(source, key) DO UPDATE SET value = excluded.value").run(source, key, value),
  delete: (source, key) => db.prepare("DELETE FROM lookups WHERE source = ? AND key = ?").run(source, key),
};

export function tx(fn) {
  db.exec("BEGIN");
  try { const r = fn(); db.exec("COMMIT"); return r; }
  catch (e) { db.exec("ROLLBACK"); throw e; }
}
