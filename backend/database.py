"""Storage for Nautilus.

One API, two drivers, chosen from ``DATABASE_URL``:

- ``postgresql://...``  PostgreSQL 16 + pgvector (Docker / production).
- anything else, or unset -> a local SQLite file (``backend/data/nautilus.db``),
  so the app runs on a machine with no database server installed.

Embeddings are ``vector(384)`` columns in PostgreSQL and JSON text in SQLite.
Every public function keeps the same signature and return shape for both.
"""

import json
import os
import sqlite3
import threading
import time
from pathlib import Path
from typing import Any, Dict, List, Optional
from uuid import UUID

import numpy as np
from dotenv import load_dotenv

# backend/.env (or cwd .env) first, then the repository-root .env.
load_dotenv()
load_dotenv(Path(__file__).resolve().parent.parent / ".env")

DEFAULT_BATCH_SIZE = 20
DEFAULT_SQLITE_PATH = Path(__file__).parent / "data" / "nautilus.db"

_driver: Optional[str] = None          # "postgres" | "sqlite"
_pool = None                           # psycopg ConnectionPool
_configure_conn = None                 # pgvector registration callback
_sqlite_conn: Optional[sqlite3.Connection] = None
_sqlite_lock = threading.Lock()
_sqlite_path: Optional[Path] = None


def describe() -> str:
    """Human-readable description of the active storage, for startup logs."""
    if _driver == "postgres":
        return "PostgreSQL + pgvector"
    return f"SQLite file {_sqlite_path}"


# --------------------------------------------------------------------------
# Connection management
# --------------------------------------------------------------------------

def _is_postgres_url(url: str) -> bool:
    return url.startswith("postgresql://") or url.startswith("postgres://")


def _sqlite_path_from(url: str) -> Path:
    """Accept sqlite:///abs/path, sqlite://relative/path, or a bare path."""
    if url.startswith("sqlite:///"):
        return Path(url[len("sqlite:///"):])
    if url.startswith("sqlite://"):
        return Path(url[len("sqlite://"):])
    if url.startswith("sqlite:"):
        return Path(url[len("sqlite:"):])
    return Path(url)


def open_pool(url: Optional[str] = None, min_size: int = 2, max_size: int = 10) -> None:
    global _driver, _pool, _configure_conn, _sqlite_conn, _sqlite_path

    url = url or os.getenv("DATABASE_URL") or f"sqlite:///{DEFAULT_SQLITE_PATH}"

    if _is_postgres_url(url):
        # Imported lazily so a SQLite-only install never needs psycopg/pgvector.
        from pgvector.psycopg import register_vector
        from psycopg.rows import dict_row
        from psycopg_pool import ConnectionPool

        _configure_conn = register_vector
        _pool = ConnectionPool(
            url,
            min_size=min_size,
            max_size=max_size,
            kwargs={"row_factory": dict_row},
            configure=lambda conn: _configure_conn(conn),
            open=False,
        )
        _pool.open(wait=True, timeout=30)
        _driver = "postgres"
        return

    path = _sqlite_path_from(url)
    path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(path), check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    # WAL + NORMAL is the standard pairing: durable across app crashes, and a
    # commit no longer waits for an fsync on every board save.
    conn.execute("PRAGMA synchronous=NORMAL")
    # One writer can briefly block another; wait instead of failing with
    # "database is locked" while a request is in flight.
    conn.execute("PRAGMA busy_timeout=5000")
    conn.execute("PRAGMA foreign_keys=ON")
    conn.executescript(_SQLITE_SCHEMA)
    conn.commit()
    _sqlite_conn = conn
    _sqlite_path = path
    _driver = "sqlite"


def close_pool() -> None:
    global _driver, _pool, _sqlite_conn
    if _pool is not None:
        _pool.close()
        _pool = None
    if _sqlite_conn is not None:
        _sqlite_conn.close()
        _sqlite_conn = None
    _driver = None


def _pool_or_raise():
    if _driver == "postgres":
        if _pool is None:
            raise RuntimeError("Database pool is not open")
        return _pool
    if _sqlite_conn is None:
        raise RuntimeError("SQLite connection is not open")
    return _sqlite_conn


def _sqlite() -> sqlite3.Connection:
    if _sqlite_conn is None:
        raise RuntimeError("SQLite connection is not open")
    return _sqlite_conn


def ping() -> bool:
    if _driver == "postgres":
        with _pool_or_raise().connection() as conn:
            return conn.execute("SELECT 1 AS ok").fetchone()["ok"] == 1
    with _sqlite_lock:
        row = _sqlite().execute("SELECT 1 AS ok").fetchone()
    return row["ok"] == 1


# --------------------------------------------------------------------------
# PostgreSQL helpers
# --------------------------------------------------------------------------

def _pg_jsonb(value: Any):
    from psycopg.types.json import Jsonb

    return Jsonb(value)


_PG_LINK_COLUMNS = (
    "id, card_a_id || ' <-> ' || card_b_id AS lid, card_a_id, card_b_id, similarity, "
    "field_scores, is_boundary, top3_fields, short_label, reason"
)


# --------------------------------------------------------------------------
# SQLite schema (mirrors migrations/0002_core_tables.sql)
# --------------------------------------------------------------------------

_SQLITE_SCHEMA = """
CREATE TABLE IF NOT EXISTS users (
    id           TEXT PRIMARY KEY,
    batch_size   INTEGER NOT NULL DEFAULT 20 CHECK (batch_size >= 1),
    created_at   TEXT NOT NULL DEFAULT (datetime('now')),
    last_seen_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS app_meta (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS cards (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title      TEXT NOT NULL,
    data       TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS cards_user_id_idx ON cards (user_id);

CREATE TABLE IF NOT EXISTS card_embeddings (
    card_id    INTEGER NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    field_name TEXT NOT NULL,
    embedding  TEXT NOT NULL,
    PRIMARY KEY (card_id, field_name)
);

CREATE TABLE IF NOT EXISTS links (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    card_a_id    INTEGER NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    card_b_id    INTEGER NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    similarity   REAL NOT NULL,
    field_scores TEXT NOT NULL,
    is_boundary  INTEGER NOT NULL,
    top3_fields  TEXT NOT NULL,
    short_label  TEXT NOT NULL,
    reason       TEXT NOT NULL,
    created_at   TEXT NOT NULL DEFAULT (datetime('now')),
    CHECK (card_a_id < card_b_id),
    UNIQUE (card_a_id, card_b_id)
);
CREATE INDEX IF NOT EXISTS links_user_id_idx ON links (user_id);
CREATE INDEX IF NOT EXISTS links_card_b_id_idx ON links (card_b_id);

CREATE TABLE IF NOT EXISTS ratings (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    link_id      INTEGER REFERENCES links(id) ON DELETE SET NULL,
    card_a_id    INTEGER NOT NULL,
    card_b_id    INTEGER NOT NULL,
    rating       INTEGER NOT NULL CHECK (rating BETWEEN 0 AND 100),
    field_scores TEXT NOT NULL,
    created_at   TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at   TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (user_id, card_a_id, card_b_id)
);
CREATE INDEX IF NOT EXISTS ratings_link_id_idx ON ratings (link_id);

CREATE TABLE IF NOT EXISTS user_weights (
    user_id             TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    weights             TEXT NOT NULL,
    rating_count_at_fit INTEGER NOT NULL CHECK (rating_count_at_fit >= 0),
    updated_at          TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS boards (
    user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    board_id   TEXT NOT NULL,
    name       TEXT NOT NULL DEFAULT 'New Canvas',
    icon       TEXT NOT NULL DEFAULT 'lightbulb',
    data       TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    PRIMARY KEY (user_id, board_id)
);
CREATE INDEX IF NOT EXISTS boards_user_updated_idx ON boards (user_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS generation_cache (
    cache_key   TEXT PRIMARY KEY,
    payload     TEXT NOT NULL,
    created_at  REAL NOT NULL,
    accessed_at REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS generation_cache_accessed_idx ON generation_cache (accessed_at);
"""


# --------------------------------------------------------------------------
# Cards
# --------------------------------------------------------------------------

def list_cards(user_id: UUID) -> List[Dict[str, Any]]:
    if _driver == "postgres":
        with _pool_or_raise().connection() as conn:
            return conn.execute(
                "SELECT id, data FROM cards WHERE user_id = %s ORDER BY id", (user_id,)
            ).fetchall()
    with _sqlite_lock:
        rows = _sqlite().execute(
            "SELECT id, data FROM cards WHERE user_id = ? ORDER BY id", (str(user_id),)
        ).fetchall()
    return [{"id": row["id"], "data": json.loads(row["data"])} for row in rows]


def get_card(user_id: UUID, card_id: int) -> Optional[Dict[str, Any]]:
    if _driver == "postgres":
        with _pool_or_raise().connection() as conn:
            return conn.execute(
                "SELECT id, data FROM cards WHERE id = %s AND user_id = %s", (card_id, user_id)
            ).fetchone()
    with _sqlite_lock:
        row = _sqlite().execute(
            "SELECT id, data FROM cards WHERE id = ? AND user_id = ?", (card_id, str(user_id))
        ).fetchone()
    return {"id": row["id"], "data": json.loads(row["data"])} if row else None


def list_card_embeddings(user_id: UUID) -> List[Dict[str, Any]]:
    if _driver == "postgres":
        with _pool_or_raise().connection() as conn:
            rows = conn.execute(
                "SELECT c.id, c.title, e.field_name, e.embedding "
                "FROM cards c JOIN card_embeddings e ON e.card_id = c.id "
                "WHERE c.user_id = %s ORDER BY c.id",
                (user_id,),
            ).fetchall()
        grouped: Dict[int, Dict[str, Any]] = {}
        for row in rows:
            card = grouped.setdefault(
                row["id"], {"id": row["id"], "title": row["title"], "embeddings": {}}
            )
            vec = row["embedding"]
            card["embeddings"][row["field_name"]] = (
                vec.to_numpy() if hasattr(vec, "to_numpy") else np.asarray(vec)
            )
        return list(grouped.values())

    with _sqlite_lock:
        rows = _sqlite().execute(
            "SELECT c.id, c.title, e.field_name, e.embedding "
            "FROM cards c JOIN card_embeddings e ON e.card_id = c.id "
            "WHERE c.user_id = ? ORDER BY c.id",
            (str(user_id),),
        ).fetchall()
    grouped = {}
    for row in rows:
        card = grouped.setdefault(
            row["id"], {"id": row["id"], "title": row["title"], "embeddings": {}}
        )
        card["embeddings"][row["field_name"]] = np.asarray(
            json.loads(row["embedding"]), dtype=np.float32
        )
    return list(grouped.values())


def get_meta(key: str) -> Optional[str]:
    """Read a value from the small key/value table (schema/version markers)."""
    if _driver == "postgres":
        with _pool_or_raise().connection() as conn:
            row = conn.execute("SELECT value FROM app_meta WHERE key = %s", (key,)).fetchone()
        return row["value"] if row else None
    with _sqlite_lock:
        row = _sqlite().execute("SELECT value FROM app_meta WHERE key = ?", (key,)).fetchone()
    return row["value"] if row else None


def set_meta(key: str, value: str) -> None:
    if _driver == "postgres":
        with _pool_or_raise().connection() as conn:
            conn.execute(
                "INSERT INTO app_meta (key, value) VALUES (%s, %s) "
                "ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value",
                (key, value),
            )
        return
    with _sqlite_lock:
        conn = _sqlite()
        conn.execute(
            "INSERT INTO app_meta (key, value) VALUES (?, ?) "
            "ON CONFLICT (key) DO UPDATE SET value = excluded.value",
            (key, value),
        )
        conn.commit()


def list_all_card_data() -> List[Dict[str, Any]]:
    """Every stored card, across all visitors: used to rebuild embeddings."""
    if _driver == "postgres":
        with _pool_or_raise().connection() as conn:
            rows = conn.execute("SELECT id, data FROM cards ORDER BY id").fetchall()
    else:
        with _sqlite_lock:
            rows = _sqlite().execute("SELECT id, data FROM cards ORDER BY id").fetchall()
    return [{"id": row["id"], "data": json.loads(row["data"])} for row in rows]


def replace_card_embeddings(card_id: int, embeddings: Dict[str, Any]) -> None:
    """Swap every field vector of one card in a single transaction."""
    if _driver == "postgres":
        with _pool_or_raise().connection() as conn:
            conn.execute("DELETE FROM card_embeddings WHERE card_id = %s", (card_id,))
            with conn.cursor() as cur:
                cur.executemany(
                    "INSERT INTO card_embeddings (card_id, field_name, embedding) VALUES (%s, %s, %s)",
                    [(card_id, field, np.asarray(vec, dtype=np.float32)) for field, vec in embeddings.items()],
                )
        return

    with _sqlite_lock:
        conn = _sqlite()
        conn.execute("DELETE FROM card_embeddings WHERE card_id = ?", (card_id,))
        conn.executemany(
            "INSERT INTO card_embeddings (card_id, field_name, embedding) VALUES (?, ?, ?)",
            [(card_id, field, json.dumps(list(vec))) for field, vec in embeddings.items()],
        )
        conn.commit()


def _touch_user(conn, user_id: UUID) -> None:
    if _driver == "postgres":
        conn.execute(
            "INSERT INTO users (id) VALUES (%s) "
            "ON CONFLICT (id) DO UPDATE SET last_seen_at = now()",
            (user_id,),
        )
    else:
        conn.execute(
            "INSERT INTO users (id) VALUES (?) "
            "ON CONFLICT (id) DO UPDATE SET last_seen_at = datetime('now')",
            (str(user_id),),
        )


def create_card_with_links(
    user_id: UUID,
    card_data: Dict[str, Any],
    embeddings: Dict[str, Any],
    links: List[Dict[str, Any]],
) -> int:
    if _driver == "postgres":
        with _pool_or_raise().connection() as conn:
            _touch_user(conn, user_id)
            card_id = conn.execute(
                "INSERT INTO cards (user_id, title, data) VALUES (%s, %s, %s) RETURNING id",
                (user_id, card_data["title"], _pg_jsonb(card_data)),
            ).fetchone()["id"]

            with conn.cursor() as cur:
                cur.executemany(
                    "INSERT INTO card_embeddings (card_id, field_name, embedding) VALUES (%s, %s, %s)",
                    [
                        (card_id, field, np.asarray(vec, dtype=np.float32))
                        for field, vec in embeddings.items()
                    ],
                )
                cur.executemany(
                    "INSERT INTO links (user_id, card_a_id, card_b_id, similarity, field_scores, "
                    "is_boundary, top3_fields, short_label, reason) "
                    "VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)",
                    [
                        (
                            user_id,
                            min(l["other_card_id"], card_id),
                            max(l["other_card_id"], card_id),
                            l["similarity"],
                            _pg_jsonb(l["field_scores"]),
                            l["is_boundary"],
                            l["top3_fields"],
                            l["short_label"],
                            l["reason"],
                        )
                        for l in links
                    ],
                )
        return card_id

    with _sqlite_lock:
        conn = _sqlite()
        with conn:  # one transaction: card + vectors + links
            _touch_user(conn, user_id)
            cur = conn.execute(
                "INSERT INTO cards (user_id, title, data) VALUES (?, ?, ?)",
                (str(user_id), card_data["title"], json.dumps(card_data)),
            )
            card_id = cur.lastrowid
            conn.executemany(
                "INSERT INTO card_embeddings (card_id, field_name, embedding) VALUES (?, ?, ?)",
                [
                    (card_id, field, json.dumps(np.asarray(vec, dtype=np.float32).tolist()))
                    for field, vec in embeddings.items()
                ],
            )
            conn.executemany(
                "INSERT INTO links (user_id, card_a_id, card_b_id, similarity, field_scores, "
                "is_boundary, top3_fields, short_label, reason) "
                "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                [
                    (
                        str(user_id),
                        min(l["other_card_id"], card_id),
                        max(l["other_card_id"], card_id),
                        l["similarity"],
                        json.dumps(l["field_scores"]),
                        1 if l["is_boundary"] else 0,
                        json.dumps(l["top3_fields"]),
                        l["short_label"],
                        l["reason"],
                    )
                    for l in links
                ],
            )
    return card_id


def delete_card(user_id: UUID, card_id: int) -> bool:
    if _driver == "postgres":
        with _pool_or_raise().connection() as conn:
            row = conn.execute(
                "DELETE FROM cards WHERE id = %s AND user_id = %s RETURNING id",
                (card_id, user_id),
            ).fetchone()
        return row is not None
    with _sqlite_lock:
        conn = _sqlite()
        with conn:
            cur = conn.execute(
                "DELETE FROM cards WHERE id = ? AND user_id = ?", (card_id, str(user_id))
            )
    return cur.rowcount > 0


def clear_canvas(user_id: UUID) -> None:
    if _driver == "postgres":
        with _pool_or_raise().connection() as conn:
            conn.execute("DELETE FROM ratings WHERE user_id = %s", (user_id,))
            conn.execute("DELETE FROM cards WHERE user_id = %s", (user_id,))
            conn.execute(
                "UPDATE user_weights SET rating_count_at_fit = 0 WHERE user_id = %s", (user_id,)
            )
        return
    with _sqlite_lock:
        conn = _sqlite()
        with conn:
            conn.execute("DELETE FROM ratings WHERE user_id = ?", (str(user_id),))
            conn.execute("DELETE FROM cards WHERE user_id = ?", (str(user_id),))
            conn.execute(
                "UPDATE user_weights SET rating_count_at_fit = 0 WHERE user_id = ?",
                (str(user_id),),
            )


# --------------------------------------------------------------------------
# Links
# --------------------------------------------------------------------------

def _sqlite_link_row(row: sqlite3.Row) -> Dict[str, Any]:
    return {
        "id": row["id"],
        "lid": f"{row['card_a_id']} <-> {row['card_b_id']}",
        "card_a_id": row["card_a_id"],
        "card_b_id": row["card_b_id"],
        "similarity": row["similarity"],
        "field_scores": json.loads(row["field_scores"]),
        "is_boundary": bool(row["is_boundary"]),
        "top3_fields": json.loads(row["top3_fields"]),
        "short_label": row["short_label"],
        "reason": row["reason"],
    }


_SQLITE_LINK_COLUMNS = (
    "id, card_a_id, card_b_id, similarity, field_scores, is_boundary, "
    "top3_fields, short_label, reason"
)


def list_links(user_id: UUID) -> List[Dict[str, Any]]:
    if _driver == "postgres":
        with _pool_or_raise().connection() as conn:
            return conn.execute(
                f"SELECT {_PG_LINK_COLUMNS} FROM links WHERE user_id = %s ORDER BY similarity DESC",
                (user_id,),
            ).fetchall()
    with _sqlite_lock:
        rows = _sqlite().execute(
            f"SELECT {_SQLITE_LINK_COLUMNS} FROM links WHERE user_id = ? ORDER BY similarity DESC",
            (str(user_id),),
        ).fetchall()
    return [_sqlite_link_row(row) for row in rows]


def list_all_links() -> List[Dict[str, Any]]:
    """Every link, for one-off maintenance such as a label backfill."""
    if _driver == "postgres":
        with _pool_or_raise().connection() as conn:
            return conn.execute(
                "SELECT id, card_a_id, card_b_id, top3_fields FROM links"
            ).fetchall()
    with _sqlite_lock:
        rows = _sqlite().execute(
            "SELECT id, card_a_id, card_b_id, top3_fields FROM links"
        ).fetchall()
    return [
        {
            "id": row["id"],
            "card_a_id": row["card_a_id"],
            "card_b_id": row["card_b_id"],
            "top3_fields": json.loads(row["top3_fields"]),
        }
        for row in rows
    ]


def update_link_details(link_id: int, short_label: str, reason: str) -> None:
    if _driver == "postgres":
        with _pool_or_raise().connection() as conn:
            conn.execute(
                "UPDATE links SET short_label = %s, reason = %s WHERE id = %s",
                (short_label, reason, link_id),
            )
        return
    with _sqlite_lock:
        conn = _sqlite()
        with conn:
            conn.execute(
                "UPDATE links SET short_label = ?, reason = ? WHERE id = ?",
                (short_label, reason, link_id),
            )


def get_link(user_id: UUID, card_a_id: int, card_b_id: int) -> Optional[Dict[str, Any]]:
    if _driver == "postgres":
        with _pool_or_raise().connection() as conn:
            return conn.execute(
                f"SELECT {_PG_LINK_COLUMNS} FROM links "
                "WHERE user_id = %s AND card_a_id = %s AND card_b_id = %s",
                (user_id, card_a_id, card_b_id),
            ).fetchone()
    with _sqlite_lock:
        row = _sqlite().execute(
            f"SELECT {_SQLITE_LINK_COLUMNS} FROM links "
            "WHERE user_id = ? AND card_a_id = ? AND card_b_id = ?",
            (str(user_id), card_a_id, card_b_id),
        ).fetchone()
    return _sqlite_link_row(row) if row else None


def list_link_candidates(user_id: UUID, threshold: float, limit: int) -> List[Dict[str, Any]]:
    if _driver == "postgres":
        with _pool_or_raise().connection() as conn:
            return conn.execute(
                f"SELECT {_PG_LINK_COLUMNS} FROM links l "
                "WHERE l.user_id = %s AND NOT EXISTS ("
                "  SELECT 1 FROM ratings r WHERE r.user_id = l.user_id "
                "  AND r.card_a_id = l.card_a_id AND r.card_b_id = l.card_b_id) "
                "ORDER BY abs(l.similarity - %s) LIMIT %s",
                (user_id, threshold, limit),
            ).fetchall()
    with _sqlite_lock:
        rows = _sqlite().execute(
            f"SELECT {_SQLITE_LINK_COLUMNS} FROM links l "
            "WHERE l.user_id = ? AND NOT EXISTS ("
            "  SELECT 1 FROM ratings r WHERE r.user_id = l.user_id "
            "  AND r.card_a_id = l.card_a_id AND r.card_b_id = l.card_b_id) "
            "ORDER BY abs(l.similarity - ?) LIMIT ?",
            (str(user_id), threshold, limit),
        ).fetchall()
    return [_sqlite_link_row(row) for row in rows]


# --------------------------------------------------------------------------
# Ratings
# --------------------------------------------------------------------------

def upsert_rating(user_id: UUID, link: Dict[str, Any], rating: int) -> None:
    if _driver == "postgres":
        with _pool_or_raise().connection() as conn:
            _touch_user(conn, user_id)
            conn.execute(
                "INSERT INTO ratings (user_id, link_id, card_a_id, card_b_id, rating, field_scores) "
                "VALUES (%s, %s, %s, %s, %s, %s) "
                "ON CONFLICT (user_id, card_a_id, card_b_id) DO UPDATE SET "
                "link_id = EXCLUDED.link_id, rating = EXCLUDED.rating, "
                "field_scores = EXCLUDED.field_scores, updated_at = now()",
                (
                    user_id,
                    link["id"],
                    link["card_a_id"],
                    link["card_b_id"],
                    rating,
                    _pg_jsonb(link["field_scores"]),
                ),
            )
        return
    with _sqlite_lock:
        conn = _sqlite()
        with conn:
            _touch_user(conn, user_id)
            conn.execute(
                "INSERT INTO ratings (user_id, link_id, card_a_id, card_b_id, rating, field_scores) "
                "VALUES (?, ?, ?, ?, ?, ?) "
                "ON CONFLICT (user_id, card_a_id, card_b_id) DO UPDATE SET "
                "link_id = excluded.link_id, rating = excluded.rating, "
                "field_scores = excluded.field_scores, updated_at = datetime('now')",
                (
                    str(user_id),
                    link["id"],
                    link["card_a_id"],
                    link["card_b_id"],
                    rating,
                    json.dumps(link["field_scores"]),
                ),
            )


def count_ratings(user_id: UUID) -> int:
    if _driver == "postgres":
        with _pool_or_raise().connection() as conn:
            return conn.execute(
                "SELECT count(*) AS n FROM ratings WHERE user_id = %s", (user_id,)
            ).fetchone()["n"]
    with _sqlite_lock:
        row = _sqlite().execute(
            "SELECT count(*) AS n FROM ratings WHERE user_id = ?", (str(user_id),)
        ).fetchone()
    return row["n"]


def list_ratings(user_id: UUID) -> List[Dict[str, Any]]:
    if _driver == "postgres":
        with _pool_or_raise().connection() as conn:
            return conn.execute(
                "SELECT card_a_id, card_b_id, rating, field_scores "
                "FROM ratings WHERE user_id = %s ORDER BY id",
                (user_id,),
            ).fetchall()
    with _sqlite_lock:
        rows = _sqlite().execute(
            "SELECT card_a_id, card_b_id, rating, field_scores "
            "FROM ratings WHERE user_id = ? ORDER BY id",
            (str(user_id),),
        ).fetchall()
    return [
        {
            "card_a_id": row["card_a_id"],
            "card_b_id": row["card_b_id"],
            "rating": row["rating"],
            "field_scores": json.loads(row["field_scores"]),
        }
        for row in rows
    ]


# --------------------------------------------------------------------------
# Learned weights + settings
# --------------------------------------------------------------------------

def get_weights_row(user_id: UUID) -> Optional[Dict[str, Any]]:
    if _driver == "postgres":
        with _pool_or_raise().connection() as conn:
            return conn.execute(
                "SELECT weights, rating_count_at_fit FROM user_weights WHERE user_id = %s",
                (user_id,),
            ).fetchone()
    with _sqlite_lock:
        row = _sqlite().execute(
            "SELECT weights, rating_count_at_fit FROM user_weights WHERE user_id = ?",
            (str(user_id),),
        ).fetchone()
    return (
        {"weights": json.loads(row["weights"]), "rating_count_at_fit": row["rating_count_at_fit"]}
        if row
        else None
    )


def upsert_weights(user_id: UUID, weights: Dict[str, float], rating_count_at_fit: int) -> None:
    if _driver == "postgres":
        with _pool_or_raise().connection() as conn:
            _touch_user(conn, user_id)
            conn.execute(
                "INSERT INTO user_weights (user_id, weights, rating_count_at_fit) VALUES (%s, %s, %s) "
                "ON CONFLICT (user_id) DO UPDATE SET weights = EXCLUDED.weights, "
                "rating_count_at_fit = EXCLUDED.rating_count_at_fit, updated_at = now()",
                (user_id, _pg_jsonb(weights), rating_count_at_fit),
            )
        return
    with _sqlite_lock:
        conn = _sqlite()
        with conn:
            _touch_user(conn, user_id)
            conn.execute(
                "INSERT INTO user_weights (user_id, weights, rating_count_at_fit) VALUES (?, ?, ?) "
                "ON CONFLICT (user_id) DO UPDATE SET weights = excluded.weights, "
                "rating_count_at_fit = excluded.rating_count_at_fit, updated_at = datetime('now')",
                (str(user_id), json.dumps(weights), rating_count_at_fit),
            )


def get_batch_size(user_id: UUID) -> int:
    if _driver == "postgres":
        with _pool_or_raise().connection() as conn:
            row = conn.execute(
                "SELECT batch_size FROM users WHERE id = %s", (user_id,)
            ).fetchone()
        return row["batch_size"] if row else DEFAULT_BATCH_SIZE
    with _sqlite_lock:
        row = _sqlite().execute(
            "SELECT batch_size FROM users WHERE id = ?", (str(user_id),)
        ).fetchone()
    return row["batch_size"] if row else DEFAULT_BATCH_SIZE


def set_batch_size(user_id: UUID, batch_size: int) -> int:
    if _driver == "postgres":
        with _pool_or_raise().connection() as conn:
            return conn.execute(
                "INSERT INTO users (id, batch_size) VALUES (%s, %s) "
                "ON CONFLICT (id) DO UPDATE SET batch_size = EXCLUDED.batch_size, "
                "last_seen_at = now() RETURNING batch_size",
                (user_id, batch_size),
            ).fetchone()["batch_size"]
    with _sqlite_lock:
        conn = _sqlite()
        with conn:
            row = conn.execute(
                "INSERT INTO users (id, batch_size) VALUES (?, ?) "
                "ON CONFLICT (id) DO UPDATE SET batch_size = excluded.batch_size, "
                "last_seen_at = datetime('now') RETURNING batch_size",
                (str(user_id), batch_size),
            ).fetchone()
    return row["batch_size"]


# --------------------------------------------------------------------------
# Boards
#
# A board is one canvas: its metadata (name/icon) plus the serialized React
# Flow nodes and edges. localStorage stays the fast, offline copy in the
# browser; this table is the durable copy that survives a cleared cache or a
# different device.
# --------------------------------------------------------------------------

_BOARD_META_COLUMNS = "board_id, name, icon, created_at, updated_at"


def _board_meta(row) -> Dict[str, Any]:
    return {
        "id": row["board_id"],
        "name": row["name"],
        "icon": row["icon"],
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
    }


def list_boards(user_id: UUID) -> List[Dict[str, Any]]:
    if _driver == "postgres":
        with _pool_or_raise().connection() as conn:
            rows = conn.execute(
                f"SELECT {_BOARD_META_COLUMNS} FROM boards WHERE user_id = %s "
                "ORDER BY updated_at DESC",
                (user_id,),
            ).fetchall()
        return [_board_meta(row) for row in rows]
    with _sqlite_lock:
        rows = _sqlite().execute(
            f"SELECT {_BOARD_META_COLUMNS} FROM boards WHERE user_id = ? "
            "ORDER BY updated_at DESC",
            (str(user_id),),
        ).fetchall()
    return [_board_meta(row) for row in rows]


def get_board(user_id: UUID, board_id: str) -> Optional[Dict[str, Any]]:
    if _driver == "postgres":
        with _pool_or_raise().connection() as conn:
            row = conn.execute(
                "SELECT board_id, name, icon, data, created_at, updated_at "
                "FROM boards WHERE user_id = %s AND board_id = %s",
                (user_id, board_id),
            ).fetchone()
        if row is None:
            return None
        board = _board_meta(row)
        board["data"] = row["data"] or {}
        return board
    with _sqlite_lock:
        row = _sqlite().execute(
            "SELECT board_id, name, icon, data, created_at, updated_at "
            "FROM boards WHERE user_id = ? AND board_id = ?",
            (str(user_id), board_id),
        ).fetchone()
    if row is None:
        return None
    board = _board_meta(row)
    board["data"] = json.loads(row["data"]) if row["data"] else {}
    return board


def upsert_board(
    user_id: UUID,
    board_id: str,
    name: Optional[str] = None,
    icon: Optional[str] = None,
    data: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """Create or patch one board. Omitted fields keep their stored value."""
    if _driver == "postgres":
        with _pool_or_raise().connection() as conn:
            _touch_user(conn, user_id)
            row = conn.execute(
                "INSERT INTO boards (user_id, board_id, name, icon, data) "
                "VALUES (%s, %s, COALESCE(%s, 'New Canvas'), COALESCE(%s, 'lightbulb'), %s) "
                "ON CONFLICT (user_id, board_id) DO UPDATE SET "
                "name = COALESCE(%s, boards.name), "
                "icon = COALESCE(%s, boards.icon), "
                "data = COALESCE(%s, boards.data), "
                "updated_at = now() "
                f"RETURNING {_BOARD_META_COLUMNS}",
                (
                    user_id,
                    board_id,
                    name,
                    icon,
                    _pg_jsonb(data or {}),
                    name,
                    icon,
                    _pg_jsonb(data) if data is not None else None,
                ),
            ).fetchone()
        return _board_meta(row)

    with _sqlite_lock:
        conn = _sqlite()
        with conn:
            _touch_user(conn, user_id)
            row = conn.execute(
                "INSERT INTO boards (user_id, board_id, name, icon, data) "
                "VALUES (?, ?, COALESCE(?, 'New Canvas'), COALESCE(?, 'lightbulb'), ?) "
                "ON CONFLICT (user_id, board_id) DO UPDATE SET "
                "name = COALESCE(?, name), "
                "icon = COALESCE(?, icon), "
                "data = COALESCE(?, data), "
                "updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') "
                f"RETURNING {_BOARD_META_COLUMNS}",
                (
                    str(user_id),
                    board_id,
                    name,
                    icon,
                    json.dumps(data or {}),
                    name,
                    icon,
                    json.dumps(data) if data is not None else None,
                ),
            ).fetchone()
    return _board_meta(row)


def delete_board(user_id: UUID, board_id: str) -> bool:
    if _driver == "postgres":
        with _pool_or_raise().connection() as conn:
            row = conn.execute(
                "DELETE FROM boards WHERE user_id = %s AND board_id = %s RETURNING board_id",
                (user_id, board_id),
            ).fetchone()
        return row is not None
    with _sqlite_lock:
        conn = _sqlite()
        with conn:
            cur = conn.execute(
                "DELETE FROM boards WHERE user_id = ? AND board_id = ?",
                (str(user_id), board_id),
            )
    return cur.rowcount > 0


# --------------------------------------------------------------------------
# Generation cache
#
# Model calls are expensive and rate-limited; the same prompt is often retried.
# The cache lives in the database (not process memory) so it survives restarts
# and is shared by every worker, and it prunes itself by age and by row count so
# it can never grow without bound. Only generated text is cached - cards, links
# and boards stay per visitor.
# --------------------------------------------------------------------------

def cache_get(cache_key: str, ttl_seconds: float) -> Optional[Any]:
    cutoff = time.time() - ttl_seconds
    if _driver == "postgres":
        with _pool_or_raise().connection() as conn:
            conn.execute("DELETE FROM generation_cache WHERE accessed_at < %s", (cutoff,))
            row = conn.execute(
                "SELECT payload FROM generation_cache WHERE cache_key = %s", (cache_key,)
            ).fetchone()
            if row is not None:
                conn.execute(
                    "UPDATE generation_cache SET accessed_at = %s WHERE cache_key = %s",
                    (time.time(), cache_key),
                )
        return json.loads(row["payload"]) if row else None

    with _sqlite_lock:
        conn = _sqlite()
        with conn:
            conn.execute("DELETE FROM generation_cache WHERE accessed_at < ?", (cutoff,))
            row = conn.execute(
                "SELECT payload FROM generation_cache WHERE cache_key = ?", (cache_key,)
            ).fetchone()
            if row is not None:
                conn.execute(
                    "UPDATE generation_cache SET accessed_at = ? WHERE cache_key = ?",
                    (time.time(), cache_key),
                )
    return json.loads(row["payload"]) if row else None


def cache_set(
    cache_key: str,
    payload: Any,
    ttl_seconds: float,
    max_entries: int,
) -> None:
    now = time.time()
    encoded = json.dumps(payload)
    cutoff = now - ttl_seconds

    if _driver == "postgres":
        with _pool_or_raise().connection() as conn:
            conn.execute(
                "INSERT INTO generation_cache (cache_key, payload, created_at, accessed_at) "
                "VALUES (%s, %s, %s, %s) "
                "ON CONFLICT (cache_key) DO UPDATE SET payload = EXCLUDED.payload, "
                "accessed_at = EXCLUDED.accessed_at",
                (cache_key, encoded, now, now),
            )
            conn.execute("DELETE FROM generation_cache WHERE accessed_at < %s", (cutoff,))
            _trim_cache(
                conn,
                "SELECT cache_key FROM generation_cache ORDER BY accessed_at DESC LIMIT %s",
                (max_entries,),
                "%s",
                max_entries,
            )
        return

    with _sqlite_lock:
        conn = _sqlite()
        with conn:
            conn.execute(
                "INSERT INTO generation_cache (cache_key, payload, created_at, accessed_at) "
                "VALUES (?, ?, ?, ?) "
                "ON CONFLICT (cache_key) DO UPDATE SET payload = excluded.payload, "
                "accessed_at = excluded.accessed_at",
                (cache_key, encoded, now, now),
            )
            conn.execute("DELETE FROM generation_cache WHERE accessed_at < ?", (cutoff,))
            _trim_cache(
                conn,
                "SELECT cache_key FROM generation_cache ORDER BY accessed_at DESC LIMIT ?",
                (max_entries,),
                "?",
                max_entries,
            )


def _trim_cache(conn, keep_sql: str, keep_params, placeholder: str, max_entries: int) -> None:
    """Delete every cache row outside the most recently used ``max_entries``."""
    rows = conn.execute(keep_sql, keep_params).fetchall()
    if len(rows) >= max_entries:
        kept = {row["cache_key"] for row in rows}
        # The bound is small (a few hundred), so the marker list stays tiny.
        marks = ", ".join(placeholder for _ in kept)
        if kept:
            conn.execute(
                f"DELETE FROM generation_cache WHERE cache_key NOT IN ({marks})",
                tuple(kept),
            )
