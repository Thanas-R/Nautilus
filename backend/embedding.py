"""Card-field embeddings and field scoring.

Primary path: ``sentence-transformers`` running ``all-MiniLM-L6-v2`` locally
(384 dimensions). If torch / sentence-transformers are not installed, a small
deterministic hashing embedder with the same 384-d output is used instead, so
the backend still runs (and links still form) on a machine that only installed
the light requirements. Set ``NAUTILUS_EMBEDDINGS=hashing`` to force the
lightweight path, or ``=minilm`` to require the real model.
"""

import hashlib
import math
import os
import re
from collections import Counter
from typing import Dict, List, Optional

import numpy as np

EMBEDDING_DIM = 384
EMBEDDING_BACKEND = "hashing"

_model = None


def _load_minilm():
    global _model
    if _model is not None:
        return _model
    import torch
    from sentence_transformers import SentenceTransformer

    device = "cuda" if torch.cuda.is_available() else "cpu"
    _model = SentenceTransformer("all-MiniLM-L6-v2", device=device)
    print(f"Embedding model running on: {device}")
    return _model


_requested = (os.getenv("NAUTILUS_EMBEDDINGS") or "").strip().lower()
if _requested == "minilm":
    _load_minilm()
    EMBEDDING_BACKEND = "minilm"
elif _requested != "hashing":
    try:
        _load_minilm()
        EMBEDDING_BACKEND = "minilm"
    except Exception as exc:  # torch/sentence-transformers missing or model unavailable
        print(f"MiniLM embeddings unavailable ({exc.__class__.__name__}: {exc}).")
        print("Falling back to the built-in hashing embedder (no download required).")
        EMBEDDING_BACKEND = "hashing"

_TOKEN_RE = re.compile(r"[a-z0-9]+")

# Function words carry no topical signal and otherwise dominate short fields.
_STOPWORDS = frozenset(
    """a an the and or but if then than that this these those of in on at to for from by with without
    into over under is are was were be been being it its as not no do does did can could should would may
    might will just also more most some such very their they them there here which who whom what when where
    why how all any each both few many other same so only own too via per using use used uses between within
    across during before after above below up down out off again further once about against because while
    one two three first second next last through""".split()
)

# Bumped whenever the fallback algorithm changes. Stored vectors from an older
# version are rebuilt at startup instead of being compared against new ones.
EMBEDDING_VERSION = 2


def _stem(token: str) -> str:
    """Very light suffix stripping so "plates" and "plate" meet in the middle."""
    for suffix in ("ing", "edly", "ed", "es", "s"):
        if len(token) > 4 and token.endswith(suffix):
            return token[: -len(suffix)]
    return token


def _hashing_embedding(text: str) -> np.ndarray:
    """Deterministic bag-of-words projection: same idea as a hashing vectorizer.

    Not as semantic as MiniLM, but stable across runs and processes. Counts are
    unsigned and sublinear: two cards that talk about the same things keep a
    real positive similarity, which signed hashing (mixing +1 and -1) destroys.
    """
    vector = np.zeros(EMBEDDING_DIM, dtype=np.float32)
    tokens = [
        _stem(token)
        for token in _TOKEN_RE.findall((text or "").lower())
        if len(token) > 2 and token not in _STOPWORDS
    ]
    for token, count in Counter(tokens).items():
        digest = hashlib.blake2b(token.encode("utf-8"), digest_size=8).digest()
        index = int.from_bytes(digest[:4], "little") % EMBEDDING_DIM
        vector[index] += 1.0 + math.log(count)
    norm = float(np.linalg.norm(vector))
    if norm == 0.0:
        # An empty field still needs a unit vector to compare against.
        vector[0] = 1.0
        return vector
    return vector / norm


def get_embedding(text: str):
    if EMBEDDING_BACKEND == "minilm":
        embedding = _load_minilm().encode(
            text,
            convert_to_numpy=True,
            normalize_embeddings=True,
        )
        return embedding.tolist()
    return _hashing_embedding(text).tolist()


def _as_text(value) -> str:
    if isinstance(value, (list, tuple)):
        return " ".join(str(item) for item in value)
    return str(value or "")


def _card_prose(card_data: dict) -> str:
    """Title and prose of a card, the part that says what it is about.

    Structured fields are compared field-to-field; this extra vector lets the
    fallback embedder notice that two cards are about the same topic even when
    they describe it in different fields.
    """
    parts = [
        _as_text(card_data.get("title")),
        _as_text(card_data.get("previewSummary")),
        _as_text(card_data.get("details")),
    ]
    for field in ("previewBullets", "mechanism", "corePrinciples", "applications", "examples", "analogy"):
        parts.append(_as_text(card_data.get(field)))
    return " ".join(part for part in parts if part)


def embed_card_fields(card_data: dict) -> dict:
    embeddings = {
        "applications": get_embedding(_as_text(card_data.get("applications"))),
        "analogy": get_embedding(_as_text(card_data.get("analogy"))),
        "corePrinciples": get_embedding(_as_text(card_data.get("corePrinciples"))),
        "mechanism": get_embedding(_as_text(card_data.get("mechanism"))),
        "examples": get_embedding(_as_text(card_data.get("examples"))),
        "misconceptions": get_embedding(_as_text(card_data.get("misconceptions"))),
        "constraints": get_embedding(_as_text(card_data.get("constraints"))),
        "problemPatterns": get_embedding(_as_text(card_data.get("problemPatterns"))),
        "formalStructure": get_embedding(_as_text(card_data.get("formalStructure"))),
    }
    # MiniLM already captures topical meaning per field; the lexical fallback
    # needs the prose vector to recognise unrelated wording for the same topic.
    if EMBEDDING_BACKEND == "hashing":
        embeddings["text"] = get_embedding(_card_prose(card_data))
    return embeddings


def embedding_signature() -> str:
    """Identifies the exact vector recipe behind stored embeddings."""
    return f"{EMBEDDING_BACKEND}-v{EMBEDDING_VERSION}"


def cosine_similarity(a, b) -> float:
    a = np.array(a)
    b = np.array(b)
    denominator = np.linalg.norm(a) * np.linalg.norm(b)
    if denominator == 0:
        return 0.0
    return float(np.dot(a, b) / denominator)


WEIGHTS: Dict[str, float] = {
    "corePrinciples": 0.25,
    "mechanism": 0.25,
    "formalStructure": 0.15,
    "problemPatterns": 0.10,
    "applications": 0.10,
    "constraints": 0.05,
    "examples": 0.04,
    "misconceptions": 0.03,
    "analogy": 0.03,
}


FIELD_NAMES: List[str] = sorted(WEIGHTS.keys())


# MiniLM's cosine scores and the lexical fallback live on different scales, so
# each embedder carries its own calibrated cut-off. Calibrated from real cards:
# related topics score ~0.2-0.35 on the fallback, unrelated ones ~0.1-0.17.
LINK_THRESHOLD = 0.4 if EMBEDDING_BACKEND == "minilm" else 0.19


BOUNDARY_BAND = 0.15 if EMBEDDING_BACKEND == "minilm" else 0.06


def field_cosine_scores(e1: dict, e2: dict) -> Dict[str, float]:

    return {field: cosine_similarity(e1.get(field, ()), e2.get(field, ())) for field in WEIGHTS}


def default_score(field_scores: Dict[str, float]) -> float:

    total = sum(WEIGHTS.values()) or 1.0
    score = sum(WEIGHTS[field] * v for field, v in field_scores.items())
    return float(score / total)


def personalized_score(field_scores: Dict[str, float], weights: Dict[str, float]) -> float:

    return float(sum(weights.get(field, 0.0) * v for field, v in field_scores.items()))


def pair_score(
    e1: dict,
    e2: dict,
    weights: Dict[str, float],
) -> tuple:
    """Similarity of two cards plus the per-field breakdown behind it.

    MiniLM scores the weighted fields directly. The lexical fallback also reads
    the prose vector and the strongest single field, because a shared topic can
    hide in one field while the others use unrelated wording.
    """
    field_scores = field_cosine_scores(e1, e2)
    base = personalized_score(field_scores, weights)
    if EMBEDDING_BACKEND != "hashing" or "text" not in e1 or "text" not in e2:
        return base, field_scores

    text_score = cosine_similarity(e1["text"], e2["text"])
    best_field = max(field_scores.values()) if field_scores else 0.0
    blended = 0.5 * text_score + 0.3 * base + 0.2 * best_field
    return float(blended), field_scores


def top_contributing_fields(
    field_scores: Dict[str, float],
    weights: Optional[Dict[str, float]] = None,
    n: int = 3,
) -> List[str]:
    weights = weights or WEIGHTS
    contributions = {field: weights.get(field, 0.0) * v for field, v in field_scores.items()}
    return sorted(contributions, key=contributions.get, reverse=True)[:n]
