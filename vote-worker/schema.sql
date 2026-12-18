-- The table that stores every vote. Run this once in the D1 console.
CREATE TABLE IF NOT EXISTS votes (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  radio      TEXT NOT NULL,
  comment    TEXT,
  callsign   TEXT,
  ip_hash    TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);
