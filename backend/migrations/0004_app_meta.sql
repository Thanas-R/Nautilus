-- Small key/value markers shared by the whole install (embedding recipe version,
-- schema notes). No per-user data lives here.
CREATE TABLE IF NOT EXISTS app_meta (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
);
