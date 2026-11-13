-- Boards: one canvas per row (metadata + serialized React Flow nodes/edges).
-- localStorage stays the browser's fast/offline copy; this is the durable one.
CREATE TABLE IF NOT EXISTS boards (
    user_id    uuid        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    board_id   text        NOT NULL,
    name       text        NOT NULL DEFAULT 'New Canvas',
    icon       text        NOT NULL DEFAULT 'lightbulb',
    data       jsonb       NOT NULL DEFAULT '{}'::jsonb,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, board_id)
);
CREATE INDEX IF NOT EXISTS boards_user_updated_idx ON boards (user_id, updated_at DESC);

-- Database-backed generation cache. Pruned by age (accessed_at) and capped by
-- row count in database.cache_set(); nothing here is per-visitor user content.
CREATE TABLE IF NOT EXISTS generation_cache (
    cache_key   text        PRIMARY KEY,
    payload     text        NOT NULL,
    created_at  double precision NOT NULL,
    accessed_at double precision NOT NULL
);
CREATE INDEX IF NOT EXISTS generation_cache_accessed_idx ON generation_cache (accessed_at);

GRANT SELECT, INSERT, UPDATE, DELETE ON boards TO nautilus_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON generation_cache TO nautilus_app;
