import os
import re
import threading
import time
import urllib.parse
import urllib.request
from collections import OrderedDict
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any, Dict, List, Optional
from uuid import UUID

from fastapi import Depends, FastAPI, Header, HTTPException, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

import database
from netguard import is_public_url, open_public
from security import install_security
from calibration import (
    get_effective_weights,
    get_user_weights,
    is_personalized,
    maybe_refit,
    ratings_until_next_refit,
)
from graph_ranking import evaluate_graph_ranking
from openrouter import DECISION_MODEL, REASONING_MODEL, TEXT_MODEL
from embedding import (
    BOUNDARY_BAND,
    LINK_THRESHOLD,
    WEIGHTS,
    embed_card_fields,
    embedding_signature,
    pair_score,
    personalized_score,
    top_contributing_fields,
)
from llm import (
    generate_card_data,
    generate_flowchart_data,
    generate_link_details,
    generate_link_suggestions,
    generate_path_explanation,
)
from validation import (
    BoardUpsert,
    Card,
    FlowchartRequest,
    GenerateCardResponse,
    InferLinkRequest,
    LinkRecord,
    LinkRecordPersonalized,
    PathExplainRequest,
    PromptRequest,
    RatingRequest,
    SettingsUpdate,
    StoredCard,
)


def _refresh_embeddings_if_needed() -> None:
    """Rebuilds stored vectors when the embedding recipe changes.

    Vectors are derived data, so re-embedding every card is always safe; it just
    costs a little startup time. Without this, old and new vectors would be
    compared to each other and every similarity would be meaningless.
    """
    signature = embedding_signature()
    try:
        if database.get_meta("embedding_signature") == signature:
            return
    except Exception as error:
        print(f"Embedding version check skipped ({error.__class__.__name__}: {error}).")
        return

    cards = database.list_all_card_data()
    for entry in cards:
        database.replace_card_embeddings(entry["id"], embed_card_fields(entry["data"]))
    database.set_meta("embedding_signature", signature)
    print(f"Re-embedded {len(cards)} card(s) for {signature}.")


LINK_LABEL_SIGNATURE = "shared-phrase-v4"


def _refresh_link_labels_if_needed() -> None:
    """Rebuild stored link captions when the caption recipe changes.

    Captions are derived from the two cards, so an old row can be refreshed
    without touching the similarity score or the ratings. This runs once per
    signature, which keeps a restart cheap on a large board.
    """
    try:
        if database.get_meta("link_label_signature") == LINK_LABEL_SIGNATURE:
            return
    except Exception as error:
        print(f"Link label check skipped ({error.__class__.__name__}: {error}).")
        return

    cards = {entry["id"]: entry["data"] for entry in database.list_all_card_data()}
    links = database.list_all_links()
    updated = 0
    for link in links:
        card_a = cards.get(link["card_a_id"])
        card_b = cards.get(link["card_b_id"])
        if not card_a or not card_b:
            continue
        details = generate_link_details(card_a, card_b, link.get("top3_fields") or [])
        database.update_link_details(link["id"], details["short_label"], details["reason"])
        updated += 1
    database.set_meta("link_label_signature", LINK_LABEL_SIGNATURE)
    print(f"Refreshed {updated} link caption(s) for {LINK_LABEL_SIGNATURE}.")


@asynccontextmanager
async def lifespan(_app: FastAPI):
    database.open_pool()
    print(f"Storage: {database.describe()}")
    _refresh_embeddings_if_needed()
    _refresh_link_labels_if_needed()
    if not os.getenv("OPENROUTER_API_KEY"):
        print(
            "AI disabled: OPENROUTER_API_KEY is empty. Add your key to the repository-root "
            ".env and restart; until then /generate-* returns 503."
        )
    yield
    database.close_pool()


app = FastAPI(lifespan=lifespan)


_origins = os.getenv("CORS_ORIGINS", "http://localhost:8080,http://localhost:5173,http://127.0.0.1:8080,http://127.0.0.1:5173")
app.add_middleware(
    CORSMiddleware,
    # Browsers never send a trailing slash in Origin, so normalize it away.
    allow_origins=[o.strip().rstrip("/") for o in _origins.split(",") if o.strip()],
    # Vite sometimes picks another local port. Any localhost origin is fine in
    # development; production is same-origin, so this never widens the hosted app.
    allow_origin_regex=r"http://(localhost|127\.0\.0\.1)(:\d+)?",
    allow_credentials=False,
    allow_methods=["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allow_headers=["Content-Type", "X-Visitor-Id"],
    max_age=600,
)

install_security(app)





def visitor_id(x_visitor_id: str = Header(default="")) -> UUID:
    try:
        return UUID(x_visitor_id)
    except ValueError:
        raise HTTPException(status_code=400, detail="Missing or invalid X-Visitor-Id header")


#locks to prevent race condition
_user_locks: Dict[UUID, threading.Lock] = {}
_user_locks_guard = threading.Lock()

def _lock_for(user_id: UUID) -> threading.Lock:
    with _user_locks_guard:
        return _user_locks.setdefault(user_id, threading.Lock())


_LID_RE = re.compile(r"^(\d+) <-> (\d+)$")


# --- Generation cache --------------------------------------------------------
# Wrapper over the database-backed cache in database.py: it survives restarts,
# is shared by every worker and prunes itself by age and row count.
# Bump this when the prompt or image recipe changes: it retires every cached
# generation from the previous recipe in one step, without a database migration.
_GEN_CACHE_NAMESPACE = "v11"
_GEN_CACHE_TTL = 15 * 60
_GEN_CACHE_MAX = 512


def _cache_get(key: str) -> Optional[Any]:
    try:
        return database.cache_get(key, _GEN_CACHE_TTL)
    except Exception as error:
        # The cache is an optimisation, never a dependency: a database hiccup
        # must not stop generation from running.
        print(f"Cache read skipped ({error.__class__.__name__}: {error}).")
        return None


def _cache_set(key: str, value: Any) -> None:
    try:
        database.cache_set(key, value, _GEN_CACHE_TTL, _GEN_CACHE_MAX)
    except Exception as error:
        print(f"Cache write skipped ({error.__class__.__name__}: {error}).")



def _parse_lid(lid: str):
    match = _LID_RE.match(lid)
    if not match:
        raise HTTPException(status_code=404, detail=f"Link {lid} not found")
    return int(match.group(1)), int(match.group(2))

@app.get("/ping")
@app.get("/health")
def ping():
    try:
        database.ping()
    except Exception as e:
        print("DB health check failed:", repr(e))
        raise HTTPException(status_code=503, detail="Database unavailable")
    # Surfaced so the UI / a human can tell at a glance whether generation is
    # wired up: the backend runs fine without a key, but every AI call 503s.
    return {
        "status": "ok",
        "storage": database.describe(),
        "ai_configured": bool(os.getenv("OPENROUTER_API_KEY")),
        "text_model": TEXT_MODEL,
        "reasoning_model": REASONING_MODEL,
        "decision_model": DECISION_MODEL,
    }


_IMAGE_MAX_BYTES = 8_000_000
_IMAGE_TIMEOUT = 12
_IMAGE_CACHE_TTL = 3600
_IMAGE_CACHE_MAX_BYTES = 48_000_000

# A card image is small and reused by every redraw, export and screenshot, so a
# bounded in-process cache removes almost all upstream traffic. Entries expire
# and the cache evicts oldest-first once the byte budget is reached.
_image_cache: "OrderedDict[str, tuple[bytes, str, float]]" = OrderedDict()
_image_cache_bytes = 0
_image_cache_lock = threading.Lock()


def _image_cache_get(url: str):
    now = time.monotonic()
    with _image_cache_lock:
        entry = _image_cache.get(url)
        if not entry:
            return None
        data, content_type, stored = entry
        if now - stored > _IMAGE_CACHE_TTL:
            _image_cache.pop(url, None)
            return None
        _image_cache.move_to_end(url)
        return data, content_type


def _image_cache_set(url: str, data: bytes, content_type: str) -> None:
    global _image_cache_bytes
    with _image_cache_lock:
        previous = _image_cache.pop(url, None)
        if previous:
            _image_cache_bytes -= len(previous[0])
        _image_cache[url] = (data, content_type, time.monotonic())
        _image_cache_bytes += len(data)
        while _image_cache and _image_cache_bytes > _IMAGE_CACHE_MAX_BYTES:
            _, (old, _, _) = _image_cache.popitem(last=False)
            _image_cache_bytes -= len(old)


@app.get("/image-proxy")
def image_proxy(url: str):
    """Same image bytes, fetched server-side.

    Every remote picture a card shows goes through here. Two reasons:
    hot-link protection (Wikimedia and many CDNs refuse a browser referer), and
    PNG export: a cross-origin <img> taints the export canvas, while these
    same-origin bytes do not.

    Arbitrary hosts are allowed because generated cards can link any picture,
    but private/loopback addresses, credentials and non-web ports are rejected
    so the proxy cannot be used to reach the machine's own network.
    """
    if len(url) > 2048:
        raise HTTPException(status_code=400, detail="Image URL is too long")
    if not is_public_url(url):
        raise HTTPException(status_code=403, detail="Image host is not allowed")

    cached = _image_cache_get(url)
    if cached:
        data, content_type = cached
    else:
        host = (urllib.parse.urlparse(url).hostname or "").lower()
        headers = {
            "User-Agent": "Mozilla/5.0 (compatible; Nautilus/1.0; image preview)",
            "Accept": "image/avif,image/webp,image/png,image/jpeg,image/*",
        }
        if host.endswith("wikimedia.org") or host.endswith("wikipedia.org"):
            headers["Referer"] = "https://en.wikipedia.org/"
        request = urllib.request.Request(url, headers=headers)
        try:
            with open_public(request, timeout=_IMAGE_TIMEOUT) as response:
                content_type = response.headers.get("Content-Type", "")
                if not content_type.startswith("image/"):
                    raise HTTPException(status_code=415, detail="URL did not return an image")
                data = response.read(_IMAGE_MAX_BYTES + 1)
                if len(data) > _IMAGE_MAX_BYTES:
                    raise HTTPException(status_code=413, detail="Image is too large to proxy")
        except HTTPException:
            raise
        except ValueError as error:
            raise HTTPException(status_code=403, detail="Image host is not allowed") from error
        except Exception as error:
            raise HTTPException(status_code=502, detail=f"Image fetch failed: {error}") from error
        _image_cache_set(url, data, content_type)

    return Response(
        content=data,
        media_type=content_type,
        headers={
            "Cache-Control": "public, max-age=86400",
            # The frontend reads these bytes with fetch() when it inlines images
            # for a PNG export, so the response must be readable cross-origin.
            "Access-Control-Allow-Origin": "*",
            "Cross-Origin-Resource-Policy": "cross-origin",
        },
    )


@app.post("/generate-card", response_model=GenerateCardResponse)
def generate_card(req: PromptRequest, user_id: UUID = Depends(visitor_id)):
    with _lock_for(user_id):
        # 1. Slow work first, holding no database transaction: LLM call, then embeddings.
        cache_key = f"{_GEN_CACHE_NAMESPACE}:card:" + ("deep:" if req.thinking else "") + " ".join(req.prompt.lower().split())
        cached = _cache_get(cache_key)
        if cached is not None:
            card_value = cached
        else:
            card_value = generate_card_data(req.prompt, deep=req.thinking)
            _cache_set(cache_key, card_value)
        card_data = Card(**card_value).model_dump()
        embeddings = embed_card_fields(card_data)

        # 2. Score against this visitor's existing cards (one query for all their vectors),
        weights = get_effective_weights(user_id)
        new_links: List[Dict[str, Any]] = []
        card_data_by_id = {c["id"]: c["data"] for c in database.list_cards(user_id)}
        for existing in database.list_card_embeddings(user_id):
            score, field_scores = pair_score(embeddings, existing["embeddings"], weights)
            if score > LINK_THRESHOLD:
                top_fields = top_contributing_fields(field_scores, weights)
                link_details = generate_link_details(
                    card_data_by_id[existing["id"]], card_data, top_fields
                )
                print(f"Link {existing['id']} ({existing['title']}) <- new card ({score:.3f})")
                new_links.append({
                    "other_card_id": existing["id"],
                    "similarity": score,
                    "field_scores": field_scores,
                    "is_boundary": score <= LINK_THRESHOLD + BOUNDARY_BAND,
                    "top3_fields": top_fields,
                    "short_label": link_details["short_label"],
                    "reason": link_details["reason"],
                })
        new_links.sort(key=lambda l: l["similarity"], reverse=True)

        # 3. One short transaction writes the card, its nine vectors and its links together.
        card_id = database.create_card_with_links(user_id, card_data, embeddings, new_links)

    links_out = [
        {
            "lid": f"{l['other_card_id']} <-> {card_id}",
            "card_a_id": l["other_card_id"],
            "card_b_id": card_id,
            **{k: l[k] for k in (
                "similarity", "field_scores", "is_boundary",
                "top3_fields", "short_label", "reason",
            )},
        }
        for l in new_links
    ]
    return {"card": {"id": card_id, "data": card_data}, "links": links_out}


@app.get("/cards", response_model=List[StoredCard])
def get_cards(user_id: UUID = Depends(visitor_id)):
    return database.list_cards(user_id)


@app.get("/links", response_model=List[LinkRecordPersonalized])
def get_links(user_id: UUID = Depends(visitor_id)):
    weights = get_effective_weights(user_id)
    personalized = is_personalized(user_id)
    result = []
    for link in database.list_links(user_id):
        item = dict(link)
        item["user_similarity"] = (
            personalized_score(link["field_scores"], weights) if personalized else link["similarity"]
        )
        result.append(item)
    return result


@app.get("/links/candidates", response_model=List[LinkRecord])
def get_rating_candidates(limit: int = 8, user_id: UUID = Depends(visitor_id)):
    return database.list_link_candidates(user_id, LINK_THRESHOLD, max(1, min(limit, 50)))


@app.get("/card/{card_id}", response_model=StoredCard)
def get_card(card_id: int, user_id: UUID = Depends(visitor_id)):
    card = database.get_card(user_id, card_id)
    if card is None:
        raise HTTPException(status_code=404, detail=f"Card {card_id} not found")
    return card


@app.delete("/card/{card_id}")
def delete_card(card_id: int, user_id: UUID = Depends(visitor_id)):
    if not database.delete_card(user_id, card_id):
        raise HTTPException(status_code=404, detail=f"Card {card_id} not found")
    return {"message": f"Card {card_id} deleted"}


@app.delete("/canvas")
def delete_canvas(user_id: UUID = Depends(visitor_id)):
    database.clear_canvas(user_id)
    return {"message": "Canvas cleared. Personalized weights and settings were preserved."}


# --- Boards -----------------------------------------------------------------
# Durable canvas storage. The frontend keeps localStorage as its fast/offline
# copy and mirrors boards here, so a cleared browser cache or another device
# still opens the same canvases.

_BOARD_ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,64}$")


def _valid_board_id(board_id: str) -> str:
    if not _BOARD_ID_RE.match(board_id):
        raise HTTPException(status_code=400, detail="Invalid board id")
    return board_id


@app.get("/boards")
def get_boards(user_id: UUID = Depends(visitor_id)):
    return database.list_boards(user_id)


@app.get("/boards/{board_id}")
def get_board(board_id: str, user_id: UUID = Depends(visitor_id)):
    board = database.get_board(user_id, _valid_board_id(board_id))
    if board is None:
        raise HTTPException(status_code=404, detail=f"Board {board_id} not found")
    return board


@app.put("/boards/{board_id}")
def put_board(board_id: str, patch: BoardUpsert, user_id: UUID = Depends(visitor_id)):
    return database.upsert_board(
        user_id,
        _valid_board_id(board_id),
        name=patch.name,
        icon=patch.icon,
        data=patch.data,
    )


@app.delete("/boards/{board_id}")
def remove_board(board_id: str, user_id: UUID = Depends(visitor_id)):
    if not database.delete_board(user_id, _valid_board_id(board_id)):
        raise HTTPException(status_code=404, detail=f"Board {board_id} not found")
    return {"message": f"Board {board_id} deleted"}


@app.post("/rating")
def submit_rating(req: RatingRequest, user_id: UUID = Depends(visitor_id)):
    card_a_id, card_b_id = _parse_lid(req.lid)
    link = database.get_link(user_id, card_a_id, card_b_id)
    if link is None:
        raise HTTPException(status_code=404, detail=f"Link {req.lid} not found")

    database.upsert_rating(user_id, link, round(req.rating))
    refit_happened = maybe_refit(user_id)

    return {
        "message": "Rating recorded",
        "refit_triggered": refit_happened,
        "ratings_until_next_refit": ratings_until_next_refit(user_id),
    }


@app.get("/weights")
def read_user_weights(user_id: UUID = Depends(visitor_id)):
    return {
        "user": str(user_id),
        "weights": get_user_weights(user_id),
        "is_personalized": is_personalized(user_id),
        "total_ratings": database.count_ratings(user_id),
        "ratings_until_next_refit": ratings_until_next_refit(user_id),
        "batch_size": database.get_batch_size(user_id),
    }


@app.get("/settings")
def read_settings(user_id: UUID = Depends(visitor_id)):
    return {"batch_size": database.get_batch_size(user_id)}


@app.put("/settings")
def write_settings(patch: SettingsUpdate, user_id: UUID = Depends(visitor_id)):
    if patch.batch_size is None:
        return {"batch_size": database.get_batch_size(user_id)}
    return {"batch_size": database.set_batch_size(user_id, patch.batch_size)}


@app.get("/graph-ranking/evaluation")
def graph_ranking_evaluation(user_id: UUID = Depends(visitor_id)):
    """Evaluate graph propagation without changing the production ranking."""
    return evaluate_graph_ranking(database.list_ratings(user_id), WEIGHTS)


@app.post("/generate-flowchart")
def generate_flowchart(req: FlowchartRequest):
    """Flowchart graph planning, chat replies and kanban tasks - one endpoint, three actions."""
    existing_nodes = [n.model_dump() for n in req.existingNodes]
    # Only a fresh graph is cacheable: a graph that must attach to existing
    # cards depends on their live titles and positions.
    cache_key = None
    if req.action in ("flowchart", "chat") and not existing_nodes:
        # Thinking answers are longer, so they are cached separately.
        cache_key = (
            f"{_GEN_CACHE_NAMESPACE}:{req.action}:{req.layoutDirection}:{'deep:' if req.thinking else ''}"
            f"{' '.join(req.prompt.lower().split())}"
        )
        cached = _cache_get(cache_key)
        if cached is not None:
            return cached

    result = generate_flowchart_data(
        req.prompt,
        layout_direction=req.layoutDirection,
        existing_nodes=existing_nodes,
        action=req.action,
        deep=req.thinking,
    )
    if cache_key:
        _cache_set(cache_key, result)
    return result


@app.post("/explain-path")
def explain_path(req: PathExplainRequest):
    return generate_path_explanation(req.path)


@app.post("/infer-link")
def infer_link(req: InferLinkRequest):
    return generate_link_suggestions(req.sourceTitle, req.targetTitle)


# --- Static frontend (single-container deployment) ---------------------------
# The Docker image copies the Vite build to backend/static, so one process
# serves the API and the SPA on one port. During
# local development the folder is absent and Vite serves the frontend instead.
_STATIC_DIR = Path(__file__).resolve().parent / "static"

if (_STATIC_DIR / "index.html").is_file():
    _ASSETS_DIR = _STATIC_DIR / "assets"
    if _ASSETS_DIR.is_dir():
        app.mount("/assets", StaticFiles(directory=str(_ASSETS_DIR)), name="assets")

    @app.get("/{full_path:path}", include_in_schema=False)
    def serve_spa(full_path: str):
        candidate = (_STATIC_DIR / full_path).resolve()
        if full_path and candidate.is_file() and _STATIC_DIR in candidate.parents:
            return FileResponse(candidate)
        # Client-side routes (/canvas, etc.) and deep links get the SPA shell.
        return FileResponse(_STATIC_DIR / "index.html")