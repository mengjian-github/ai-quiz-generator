CREATE TABLE IF NOT EXISTS shipsite_events(id TEXT PRIMARY KEY, name TEXT NOT NULL, path TEXT NOT NULL DEFAULT '', sid TEXT, props TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS shipsite_events_created_idx ON shipsite_events(created_at);
