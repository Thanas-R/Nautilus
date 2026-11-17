# Storage and server load

This note explains what Nautilus stores today, where the server actually spends
its time, and a concrete plan for cutting that load. Items marked **done** are
already in the repository; the rest are ordered so each step can ship on its own.

---

## 1. What the server stores

| Table | One row per | Grows with | Typical row size |
|---|---|---|---|
| `users` | visitor (`X-Visitor-Id`) | visitors | ~100 B |
| `cards` | generated card | prompts | 2–8 KB (JSON text) |
| `card_embeddings` | card × 9 fields | prompts | 9 × 384 floats |
| `links` | card pair above the threshold | prompts² (bounded by threshold) | ~300 B |
| `ratings` | rated link | user activity | ~200 B |
| `user_weights` | visitor | visitors | ~200 B |
| `boards` | canvas | boards | 20 KB – 2 MB (all nodes + edges) |
| `generation_cache` | model answer | unique prompts | 2–8 KB |

SQLite (default) lives at `backend/data/nautilus.db`; the same schema runs on
Postgres + `pgvector` when `DATABASE_URL` points there.

### The two rows that dominate traffic

1. **`boards.data`** - the whole canvas (nodes, edges, sticky notes, documents)
   is one JSON blob. The frontend saves it on a debounce after any change, so a
   busy editing session sends the *entire* board repeatedly.
2. **`generation_cache`** - every cache hit avoids a paid model call, so it is
   both a storage cost and the biggest saving.

---

## 2. Where the load comes from

| Source | Cost | Frequency |
|---|---|---|
| `PUT /boards/{id}` with the full board | JSON serialise + write + fsync | several per editing minute |
| `GET /boards` (sidebar) | read every board's metadata | every page load / board switch |
| `POST /generate-card`, `/generate-flowchart` | LLM tokens, seconds of latency | per prompt (cache miss) |
| `/image-proxy` | outbound HTTP + bytes | per image, per redraw if uncached |
| Static SPA bundle | 1.2 MB (≈380 KB gzip) | per cold visit |

Embedding work is local and cheap (MiniLM on CPU, or the hashing fallback). The
expensive parts are the model calls and the repeated full-board writes.

---

## 3. Already in place (done)

### Database

- **SQLite tuned for a single writer**: WAL journal mode, `synchronous=NORMAL`,
  busy timeout, and one lock around writes (`backend/database.py`).
- **Index for the sidebar query**: `boards (user_id, updated_at DESC)`, so
  `GET /boards` never scans the table.
- **Generation cache in the database, not process memory** (`cache_get` /
  `cache_set`): TTL 15 minutes, capped at 512 rows, oldest-touched evicted
  first. It survives restarts, so a redeploy does not throw away paid answers.
- **One atomic write per prompt**: card + 9 vectors + links are committed in a
  single transaction after the LLM/embedding work finishes, so no transaction is
  held open during a model call.
- **Per-visitor lock** (`_lock_for`) serialises a visitor's generation, which
  prevents duplicate cards for double-submits.

### HTTP

- **Compressed board JSON** is not implemented yet, but the API already returns
  small metadata responses for `GET /boards` (only id/name/icon/timestamps).
- **Image proxy cache** (done): bounded 48 MB in-process LRU with a 1-hour TTL,
  `Cache-Control: public, max-age=86400`, and an SSRF guard. The same picture is
  fetched once no matter how often a card redraws.
- **API timeouts and single retry** (done, `frontend/src/lib/api.ts`): read
  requests retry once on a network error or 502/503/504; generation calls get a
  long deadline and *no* retry, so a retry can never produce two cards.

### Client

- **Local-first saves** (done): the browser copy paints immediately, then the
  network write is debounced (`flushSave` also runs on board switch and unload).
- **Missing config is a fast 503**, not a hanging request.

---

## 4. Plan

Ordered by (impact ÷ effort). Each item is independent.

### Step 1 - Conditional `GET /boards/{id}` (ETag) - small, high value

- Derive a strong validator from the board row: `ETag: "<updated_at>-<row_version>"`.
- Reply `304 Not Modified` when `If-None-Match` matches, and let the client keep
  its `localStorage` copy.
- Effect: a board switch or a reload stops downloading the whole board when
  nothing changed. Saves bandwidth and JSON parsing, not just server CPU.

### Step 2 - Delta saves instead of full blobs - medium, highest value

- Keep `PUT /boards/{id}` as the "replace everything" path (used on import and
  by older clients), and add `PATCH /boards/{id}` accepting
  `{ nodes: {upsert: [...], delete: [id]}, edges: {...} }`.
- The frontend already knows which nodes changed (`onNodesChange`), so it can
  send only those.
- Server applies the patch to the stored JSON. On SQLite, read-modify-write is
  safe under the existing writer lock; on Postgres use `jsonb_set` or a single
  `UPDATE ... SET data = data || $patch`.
- Effect: moving one card writes a few hundred bytes instead of megabytes. This
  is the single biggest reduction for long editing sessions.

### Step 3 - Gzip JSON + compressed storage - small, high value

- Add `GZipMiddleware(minimum_size=1024)` in `backend/main.py`.
- Store `boards.data` compressed (`zlib.compress` → BLOB/BYTEA) with a small
  header flag; decompress on read.
- Effect: 5–10× fewer bytes over the wire and on disk for large boards, with
  almost no code.

### Step 4 - Hard limits and request guards - small, protects the box

- Reject boards over a size limit (e.g. 8 MB) and over N nodes with a clear 413.
- Cap request bodies in the proxy/`uvicorn` (`--limit-request-line`,
  `--limit-request-field_size`) and in the SPA upload path.
- Add a per-visitor token bucket for `/generate-*` (e.g. 10/minute) so one
  visitor cannot exhaust the shared model quota.
- Effect: predictable memory use; a malicious or buggy client cannot make the
  server hold a 200 MB JSON string in RAM.

### Step 5 - Cache keys and sharing - small, multiplies model savings

- Include everything that changes the answer in the key: model id, mode
  (`flowchart` / `knowledge`), prompt text normalised (trim, collapse spaces,
  lowercase), `thinking`, layout direction.
- For prompts that do not depend on the visitor's board, allow a **shared**
  cache namespace: the same public prompt gets the same answer for everyone.
  Board-aware prompts stay per-visitor.
- Effect: a demo with many visitors reuses answers instead of paying per visitor.

### Step 6 - Board pruning and history - small

- Keep the board row plus the last N snapshots (or none) - no unbounded history.
- Run a startup/periodic sweep: delete `generation_cache` rows past TTL, prune
  `boards` older than X days for visitors inactive for Y days.
- Effect: the database stays small enough for SQLite to stay fast.

### Step 7 - Serve images and exports from storage/CDN, not FastAPI - medium

- Optional object storage (S3-compatible, R2, or the Space's persistent volume
  served by a static handler) for board PNG exports and cached images.
- FastAPI returns a redirect or a short-lived signed URL; the browser fetches
  bytes directly.
- Effect: Python workers never stream megabytes; the CDN absorbs repeats.

### Step 8 - Static assets - small

- Vite already emits hashed filenames. Serve `/assets/*` with
  `Cache-Control: public, max-age=31536000, immutable` and `index.html` with
  `no-cache`.
- Pre-compress with Brotli at build time and let the proxy pick `.br` / `.gz`.
- Effect: repeat visits download almost nothing.

### Step 9 - Postgres path (when the demo outgrows SQLite)

- Keep `boards.data` as `JSONB`; add `GIN` indexes only if the server ever
  queries inside the JSON (today it does not - it reads the whole document).
- Size the connection pool to the worker count (pool ≤ workers × 2) and use
  `pgbouncer` in transaction mode if the VM is small.
- For similarity search, `pgvector` with an HNSW index on the nine field vectors
  instead of scanning per card.
- Effect: horizontal headroom without changing the API.

---

## 5. Suggested order for this repository

1. ETag + `304` on `GET /boards/{id}`.
2. Gzip middleware + compressed board storage.
3. Limits and per-visitor rate limiting on generation.
4. `PATCH /boards/{id}` with node/edge deltas and a client that sends them.
5. Shared generation-cache namespace for visitor-independent prompts.

Steps 1–3 are a few dozen lines each and cut both bandwidth and memory. Step 4
is the real fix for editing-heavy boards. Steps 5–9 are scale work that can wait
for traffic.

---

## 6. How to verify the improvement

- **Bytes per save**: log `Content-Length` on `PUT/PATCH /boards/{id}` before and
  after step 4; expect a 10–100× drop while dragging cards.
- **Cache hit rate**: count `_cache_get` hits vs misses on `/generate-*`.
- **Board load latency**: p95 of `GET /boards/{id}`, and how often it returns
  `304`.
- **Image proxy**: ratio of cache hits to upstream fetches.
- **DB size**: `boards` and `generation_cache` bytes per week.

Keep an eye on SQLite `-wal` size: if it grows without bound, a long-running
read transaction is holding the checkpoint back.
