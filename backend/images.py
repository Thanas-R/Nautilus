"""Resolve real, viewable images for a topic.

Free text models happily invent Wikimedia file paths, so an `imageUrl` coming
out of a prompt is broken more often than not. Instead of trusting the link,
this module checks it and, when it does not load, asks the MediaWiki API for the
lead image of the topic. That always returns a live thumbnail URL - or nothing,
which is better than a broken picture on the canvas.
"""

import json
import re
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed, TimeoutError as FuturesTimeoutError
from typing import Dict, List, Optional, Tuple

from netguard import open_public

_USER_AGENT = "Nautilus/1.0 (local study canvas; contact: local user)"
_WIKI_API = "https://en.wikipedia.org/w/api.php"
_CACHE: Dict[str, Optional[str]] = {}
_CACHE_LOCK = threading.Lock()

# Image lookup is a nicety, never a hard dependency: every request is short and
# the whole pass is bounded, so a slow or offline network cannot stall a
# generation for long. Lookups run in parallel, but the MediaWiki API answers
# anonymous bursts with 429, so API calls share one small global rate gate.
_TIMEOUT = 3.0
_API_TIMEOUT = 4.0
_BUDGET_SECONDS = 12.0
_MAX_WORKERS = 4

_WIKI_GATE = threading.Lock()
_WIKI_NEXT_AT = 0.0
_WIKI_BLOCKED_UNTIL = 0.0
# Roughly one and a half requests per second: enough for a handful of cards
# without tripping Wikimedia's anonymous rate limit.
_WIKI_INTERVAL = 0.65


def _wiki_wait() -> None:
    """Serialise API calls and honour a cooldown after a 429."""
    global _WIKI_NEXT_AT
    with _WIKI_GATE:
        now = time.monotonic()
        if now < _WIKI_BLOCKED_UNTIL:
            raise RuntimeError("Wikipedia rate limit is cooling down")
        wait = max(0.0, _WIKI_NEXT_AT - now)
        _WIKI_NEXT_AT = max(now, _WIKI_NEXT_AT) + _WIKI_INTERVAL
    if wait > 0:
        time.sleep(wait)


def _wiki_block(seconds: float) -> None:
    global _WIKI_BLOCKED_UNTIL
    with _WIKI_GATE:
        _WIKI_BLOCKED_UNTIL = max(_WIKI_BLOCKED_UNTIL, time.monotonic() + seconds)


def _wiki_json(params: Dict[str, str]) -> Optional[dict]:
    """One rate-gated MediaWiki API call. Returns None instead of raising."""
    try:
        _wiki_wait()
        with _request(f"{_WIKI_API}?{urllib.parse.urlencode(params)}", _API_TIMEOUT) as res:
            return json.loads(res.read().decode("utf-8", "replace"))
    except urllib.error.HTTPError as error:
        if error.code == 429:
            try:
                retry = float(error.headers.get("Retry-After") or 4)
            except (TypeError, ValueError):
                retry = 4.0
            # Back off globally: the next cards should not hammer the same wall.
            _wiki_block(min(30.0, max(2.0, retry)))
        return None
    except Exception:
        return None


def _request(url: str, timeout: float, method: str = "GET", extra_headers: Optional[dict] = None):
    headers = {"User-Agent": _USER_AGENT}
    if extra_headers:
        headers.update(extra_headers)
    return open_public(
        urllib.request.Request(url, headers=headers, method=method), timeout=timeout
    )


def _looks_like_image(url: str) -> bool:
    return isinstance(url, str) and url.lower().startswith(("http://", "https://"))


def is_reachable_image(url: str, timeout: float = _TIMEOUT) -> bool:
    """True only when the link really answers with an image."""
    if not _looks_like_image(url):
        return False
    try:
        with _request(url, timeout, method="HEAD") as res:
            ctype = res.headers.get("Content-Type", "")
            if res.status == 200 and ctype.startswith("image/"):
                return True
    except Exception:
        pass
    # Some hosts reject HEAD; a ranged GET is enough to prove the bytes exist.
    try:
        with _request(url, timeout, extra_headers={"Range": "bytes=0-1023"}) as res:
            ctype = res.headers.get("Content-Type", "")
            return res.status in (200, 206) and ctype.startswith("image/")
    except Exception:
        return False


def _file_thumb_from_url(url: str, width: int = 640) -> Optional[str]:
    """Same picture, in a thumbnail size Wikimedia currently serves.

    Wikimedia only serves pre-rendered thumbnail widths now, so a perfectly good
    file link can still answer 400. Asking the API for that file's current
    thumbnail keeps the user's own image instead of swapping it for another.
    """
    path = url.split("?", 1)[0]
    match = re.search(r"/thumb/(.+?)/\d+px-[^/]+$", path)
    if not match:
        return None
    file_name = "File:" + match.group(1).rsplit("/", 1)[-1]
    payload = _wiki_json({
        "action": "query",
        "format": "json",
        "formatversion": "2",
        "titles": file_name,
        "prop": "imageinfo",
        "iiprop": "url",
        "iiurlwidth": str(width),
    })
    if not payload:
        return None
    pages = ((payload.get("query") or {}).get("pages")) or []
    if pages:
        info = (pages[0].get("imageinfo") or [{}])[0]
        candidate = info.get("thumburl") or info.get("url")
        if _looks_like_image(candidate):
            return candidate
    return None


_STOPWORDS = {
    "the", "and", "for", "with", "from", "into", "over", "about", "that", "this",
    "what", "when", "where", "which", "how", "why", "its", "his", "her", "their",
    "our", "your", "are", "was", "were", "been", "being", "have", "has", "had",
    "will", "would", "could", "should", "can", "may", "might", "must", "not",
    "all", "any", "each", "every", "some", "such", "than", "then", "also",
    "overview", "introduction", "basics", "guide", "notes", "part", "types",
    "to", "of", "in", "on", "at", "by", "or", "an", "as", "it", "is", "be",
    "do", "if", "no", "so", "up", "we", "us", "my", "me", "vs",
}

# Pictures that are nearly always the wrong pick for a topical card: crests,
# flags, logos and locator maps. The topic itself may legitimately ask for one.
_GENERIC_IMAGE_WORDS = ("logo", "icon", "emblem", "seal", "crest", "wordmark", "flag_of", "locator")

# "Build (song)" is an article about a work, not about building. A parenthesised
# media qualifier is only acceptable when the topic itself asks for that medium.
_MEDIA_QUALIFIERS = ("song", "album", "film", "band", "soundtrack", "episode", "single", "novel", "video game")

# Words that describe a card rather than name its subject. Sharing only one of
# these with a Wikipedia title ("working principle" -> "Principle of least
# action") is not evidence that the picture belongs on the card. Modifiers like
# "evolution" are just as weak: a MacBook card must not borrow the lead image of
# the Evolution article.
_WEAK_TOPIC_WORDS = {
    "working", "principle", "principles", "process", "processes", "system",
    "systems", "structure", "function", "functions", "overview", "introduction",
    "history", "types", "type", "parts", "part", "example", "examples", "uses",
    "use", "forms", "form", "effects", "effect", "causes", "cause", "cycle",
    "model", "models", "theory", "basic", "basics", "main", "important",
    "evolution", "timeline", "future", "modern", "origins", "origin",
    "development", "impact", "benefits", "benefit", "advantages", "advantage",
    "disadvantages", "disadvantage", "challenges", "challenge", "applications",
    "application", "comparison", "comparisons", "versus", "vs", "key", "today",
    "review", "summary", "explained", "explainer", "work", "works",
    "design", "factor", "performance", "portability", "ecosystem", "software",
    "hardware", "feature", "features", "price", "pricing", "quality", "pros",
    "cons", "changes", "change", "shift", "shifts", "era", "eras", "years",
    "generations", "generation", "transition", "early", "late", "modern",
    "controversies", "controversy", "issues", "issue", "problems", "problem",
    "criticism", "durability", "reliability", "failures", "failure", "trends",
    "trend", "directions", "direction", "input", "output", "connectivity", "life",
    "efficiency", "tier", "tiers", "tech", "technology", "technologies",
    "lineup", "lineups", "build", "builds", "trade", "offs", "tradeoffs",
    "selection", "positioning",
}

# A component word on its own ("Keyboard", "Battery", "Display") finds a generic
# article whose lead image may belong to a different product. When the board has
# a concrete subject, the component is searched together with that subject.
_GENERIC_COMPONENT_WORDS = {
    "keyboard", "display", "screen", "battery", "port", "ports", "camera",
    "chip", "processor", "memory", "storage", "design", "body", "case", "hinge",
    "trackpad", "speaker", "speakers", "fan", "cooling", "charging", "charger",
    "adapter", "life", "capacity", "speed", "power", "weight", "size", "color",
    "colour", "price", "feature", "features", "performance", "pro", "air",
    "mini", "max", "plus", "line", "series", "efficiency", "tier",
}

# A sentence that asks for pictures is a strong signal that several relevant
# images are welcome. The budget still stays small: a board should read like a
# diagram with a few good photographs, not a photo album.
_PICTURE_REQUEST_RE = re.compile(
    r"\b(images?|pictures?|photos?|diagrams?|illustrations?|visuals?|screenshots?)\b",
    re.IGNORECASE,
)


def _word_key(word: str) -> str:
    return word.lower().strip("'&.+-")


def _clean_query(query: str) -> str:
    """Remove modifiers that pull a picture away from the card's real subject.

    "MacBook Evolution" must search for a MacBook, not for the lead image of the
    Evolution article. When every word is a modifier ("Evolution") the original
    phrase is kept, because the topic itself may genuinely be that article.
    """
    text = " ".join((query or "").split())
    if not text:
        return ""
    words = re.findall(r"[A-Za-z0-9][A-Za-z0-9'&.+-]*", text)
    kept = [
        word for word in words
        if _word_key(word) not in _STOPWORDS
        and _word_key(word) not in _WEAK_TOPIC_WORDS
    ]
    if not kept:
        kept = [word for word in words if _word_key(word) not in _STOPWORDS]
    return " ".join(kept).strip(" -&")[:80]


def _tokens(text: str) -> set:
    # Two-character tokens are kept for names like M1, M3 and AI; the stopword
    # set removes the ordinary short words.
    words = re.findall(r"[a-z0-9]{2,}", (text or "").lower().replace("_", " "))
    return {word for word in words if word not in _STOPWORDS}


def _contextual_query(query: str, topic: str) -> str:
    """Add the board subject when a query names only a generic component.

    A card about "Keyboard" or "Battery" on a MacBook board must not search the
    generic article, whose lead image may be a different product entirely.
    Prefixing the subject ("MacBook Keyboard") keeps the picture in context.
    Queries that already name a concrete subject ("MacBook Air", "M1 chip") are
    left alone, because adding the board subject would only blur them.
    """
    cleaned = _clean_query(query)
    if not cleaned:
        return cleaned
    wanted = _tokens(cleaned)
    topic_clean = _clean_query(topic)
    topic_tokens = _tokens(topic_clean) - _WEAK_TOPIC_WORDS
    if not wanted or not topic_tokens:
        return cleaned
    # Long descriptive topics make awkward prefixes ("Internal combustion
    # engine Battery"); only a short, product-like subject is worth combining.
    if len(topic_tokens) > 3:
        return cleaned
    if wanted - _WEAK_TOPIC_WORDS - _GENERIC_COMPONENT_WORDS:
        return cleaned
    if wanted & topic_tokens:
        return cleaned
    components = [
        word for word in re.findall(r"[A-Za-z0-9][A-Za-z0-9'&.+-]*", cleaned)
        if _word_key(word) in _GENERIC_COMPONENT_WORDS
    ]
    # One component is enough: "Pro Line" becomes "MacBook Pro", not
    # "MacBook Pro Line", and "Battery Life" becomes "MacBook Battery".
    modifiers = [word for word in components if _word_key(word) in {"pro", "air", "mini", "max", "plus"}]
    suffix = (modifiers or components or [cleaned])[0]
    return f"{topic_clean} {suffix}".strip()[:80]


def _board_subject(nodes, topic: str) -> str:
    """The sentence the board is about, not the instruction that asked for it.

    A prompt can be a full request ("make a board about the MacBook with 8
    cards"). Prefixing that text to an image query would search nonsense, so a
    long prompt falls back to the root card title, which is the real subject.
    """
    subject = " ".join((topic or "").split())
    if len(_tokens(_clean_query(subject))) <= 4:
        return subject
    for node in nodes or []:
        data = node.get("data") if isinstance(node, dict) else None
        title = str((data or {}).get("title") or "").strip()
        if title:
            return title
    return subject


def image_budget(prompt: str, node_count: int) -> int:
    """How many pictures this board may receive.

    A single picture is usually enough: it makes the subject concrete while the
    cards stay the focus. The root card gets it. Only a large board earns one
    more for a genuinely different sub topic, and an explicit request for
    visuals can fill a few cards.
    """
    if node_count <= 0:
        return 0
    if node_count == 1:
        return 1
    if _PICTURE_REQUEST_RE.search(prompt or ""):
        return max(2, min(3, node_count // 4))
    return 1 if node_count < 10 else 2


def _overlap(a: set, b: set) -> float:
    if not a or not b:
        return 0.0
    return len(a & b) / len(a)


def _is_generic_image(title: str, topic: str) -> bool:
    lowered = (title or "").lower()
    topic_lowered = (topic or "").lower()
    return any(word in lowered and word not in topic_lowered for word in _GENERIC_IMAGE_WORDS)


def _is_media_title(title: str, topic: str) -> bool:
    """True for "Build (song)" style titles unless the topic asks for that kind of work."""
    match = re.search(r"\(([^)]+)\)", title or "")
    if not match:
        return False
    qualifier = match.group(1).lower()
    topic_lowered = (topic or "").lower()
    return any(word in qualifier and word not in topic_lowered for word in _MEDIA_QUALIFIERS)


def _page_thumbnail(params: Dict[str, str]) -> Optional[dict]:
    query = dict(params)
    query.setdefault("action", "query")
    query.setdefault("format", "json")
    query.setdefault("formatversion", "2")
    query.setdefault("prop", "pageimages|pageprops")
    query.setdefault("piprop", "thumbnail")
    query.setdefault("pithumbsize", "640")
    query.setdefault("redirects", "1")
    payload = _wiki_json(query)
    if not payload:
        return None
    pages = ((payload.get("query") or {}).get("pages")) or []
    return pages


def _best_page(pages: list, query: str) -> Optional[str]:
    """Picks the article whose title actually matches the topic.

    Asking Wikipedia for the *lead* image of a search result is not enough:
    a query like "solar system overview" can land on an unrelated article and
    happily return its logo. Every candidate is scored on title overlap and
    generic-image words before its thumbnail is accepted.
    """
    cleaned = _clean_query(query) or query
    wanted = _tokens(cleaned)
    if not wanted:
        return None
    phrase = " ".join(cleaned.lower().split())
    # The first meaningful word names the subject. A result that only shares a
    # trailing modifier is not about that subject: "Pro Line" must not accept
    # the "President pro tempore of the Senate" article.
    ordered = [word for word in re.findall(r"[a-z0-9]{2,}", cleaned.lower()) if word not in _STOPWORDS]
    first_token = ordered[0] if ordered else ""
    best_score = 0.0
    best_url: Optional[str] = None
    for page in pages:
        if not isinstance(page, dict):
            continue
        pageprops = page.get("pageprops") or {}
        if pageprops.get("disambiguation") is not None:
            continue
        title = str(page.get("title") or "")
        thumbnail = (page.get("thumbnail") or {}).get("source")
        if not _looks_like_image(thumbnail):
            continue
        title_tokens = _tokens(title)
        if not title_tokens:
            continue
        shared = wanted & title_tokens
        # A shared word like "system", "working" or "evolution" says nothing
        # about the subject. When the topic has a distinctive word, the title
        # must contain at least one of those; a pure modifier match is not
        # enough. A topic made only of weak words still matches its own title.
        distinctive_wanted = wanted - _WEAK_TOPIC_WORDS
        distinctive_shared = shared - _WEAK_TOPIC_WORDS
        if distinctive_wanted:
            if not distinctive_shared:
                continue
        elif not shared:
            continue
        score = _overlap(wanted, title_tokens)
        title_lower = title.lower()
        # The article title containing the full query (or vice versa) is the
        # strongest possible match, even when the token ratio is small.
        exact_phrase = bool(phrase) and (
            phrase in title_lower
            # A short title ("Keyboard") contained in a longer query
            # ("MacBook Keyboard") is not an exact match for the product.
            or (title_lower in phrase and first_token in title_tokens)
        )
        # A query made only of generic words ("Build", "Design") must match the
        # article title exactly. A longer title that merely starts with the word
        # is a guess: "Build" must not become "Build Me Up Buttercup".
        if not distinctive_wanted and title_lower.strip() != phrase:
            continue
        if exact_phrase:
            score = max(score, 0.95)
        elif first_token and first_token not in title_tokens:
            continue
        # Require a majority of the meaningful words to match. This keeps
        # "internal combustion engine" away from a generic "Engine" article
        # while still allowing a precise subtitle match.
        if score < 0.5:
            continue
        if _is_generic_image(title, cleaned) or _is_generic_image(thumbnail, cleaned):
            continue
        if _is_media_title(title, cleaned):
            continue
        if score > best_score:
            best_score = score
            best_url = thumbnail
    return best_url


def search_image(query: str, size: int = 640) -> Optional[str]:
    """Lead image of the closest English Wikipedia article for `query`."""
    q = _clean_query(query)
    if not q:
        return None
    key = f"{q.lower()}|{size}"
    with _CACHE_LOCK:
        if key in _CACHE:
            return _CACHE[key]

    url: Optional[str] = None
    # 1. An exact article title is the strongest signal for the right picture.
    exact = _page_thumbnail({
        "titles": q,
        "pithumbsize": str(size),
    })
    url = _best_page(exact or [], q)

    # 2. Otherwise search a handful of articles and score their titles.
    if not url:
        found = _page_thumbnail({
            "generator": "search",
            "gsrsearch": q,
            "gsrlimit": "6",
            "pithumbsize": str(size),
        })
        url = _best_page(found or [], q)

    with _CACHE_LOCK:
        _CACHE[key] = url
    return url


def _wikimedia_file_matches(url: str, topic: str) -> bool:
    """A Wikimedia file is only trusted when its filename echoes the topic."""
    match = re.search(r"/(?:thumb/)?[0-9a-f]/[0-9a-f]{2}/([^/?#]+)", url, re.IGNORECASE)
    filename = match.group(1) if match else url.rsplit("/", 1)[-1]
    wanted = _tokens(_clean_query(topic) or topic)
    return not wanted or bool(wanted & _tokens(filename))


def resolve_image(model_url: Optional[str], topic: str) -> Optional[str]:
    """Keep a working link, otherwise repair it, otherwise find a real one.

    A reachable link is not automatically the *right* picture: models invent
    plausible Wikimedia filenames that resolve to an unrelated file. On
    Wikimedia the filename must share a word with the topic, otherwise the
    lead image of the topic's article wins.
    """
    if model_url and is_reachable_image(model_url):
        is_wikimedia = "wikimedia.org" in model_url or "wikipedia.org" in model_url
        if not is_wikimedia or _wikimedia_file_matches(model_url, topic):
            return model_url
    repaired = _file_thumb_from_url(model_url) if _looks_like_image(model_url) else None
    if repaired and is_reachable_image(repaired) and _wikimedia_file_matches(repaired, topic):
        return repaired
    return search_image(topic)


def _resolve_queries(queries: List[str], budget: float) -> Dict[str, Optional[str]]:
    """Search several titles in parallel, once per distinct title.

    Returns a lowercased title -> URL map. Anything that misses the deadline is
    simply absent, which lets the caller keep the model's own link untouched.
    """
    unique: Dict[str, str] = {}
    for query in queries:
        text = " ".join((query or "").split())
        if text:
            unique.setdefault(text.lower(), text)
    if not unique or budget <= 0:
        return {}

    deadline = time.monotonic() + budget
    results: Dict[str, Optional[str]] = {}
    workers = min(_MAX_WORKERS, len(unique))
    pool = ThreadPoolExecutor(max_workers=workers)
    futures = {
        pool.submit(search_image, text): key
        for key, text in unique.items()
    }
    try:
        for future in as_completed(futures, timeout=max(0.1, deadline - time.monotonic())):
            key = futures[future]
            try:
                results[key] = future.result()
            except Exception:
                results[key] = None
    except FuturesTimeoutError:
        # The calls that did finish are still useful. Do not wait for the rest:
        # the response must stay bounded even when Wikipedia is slow.
        for future in futures:
            future.cancel()
    finally:
        pool.shutdown(wait=False, cancel_futures=True)
    return results


def ensure_topic_images(nodes, topic: str = "", max_images: int = 1, deadline: Optional[float] = None) -> None:
    """Give a board a few real pictures when no card asked for one.

    Text models often skip the optional `imageQuery`, which made generations
    look image-free even when a useful Wikipedia picture existed. This fallback
    tries the concrete card titles in parallel, attaches distinct images only,
    and stops at the contextual budget. `search_image` still requires a title
    match, so an unrelated lead image is not attached just to decorate a board.
    """
    if max_images <= 0:
        return
    if deadline is None:
        deadline = time.monotonic() + _BUDGET_SECONDS
    budget = deadline - time.monotonic()
    if budget <= 0.5:
        return
    entries = [node for node in (nodes or []) if isinstance(node, dict)]
    subject = _board_subject(entries, topic)
    used = {
        str(node["data"]["imageUrl"])
        for node in entries
        if isinstance(node.get("data"), dict) and node["data"].get("imageUrl")
    }
    if len(used) >= max_images:
        return

    candidates: List[Tuple[dict, str, str]] = []
    for node in entries:
        data = node.get("data")
        if not isinstance(data, dict) or data.get("imageUrl"):
            continue
        title = str(data.get("title") or "").strip()
        if not title:
            continue
        # An abstract heading ("Overview", "Design & Ecosystem") rarely has a
        # picture of its own and should not borrow a nearby article's image.
        if not (_tokens(title) - _WEAK_TOPIC_WORDS):
            continue
        query = _contextual_query(title, subject)
        if query:
            candidates.append((data, title, query))
    if not candidates:
        return
    # A board only gets one picture by default, so only the first titles (the
    # root card comes first) are worth a lookup. This keeps MediaWiki traffic
    # minimal and avoids rate limits.
    candidates = candidates[: max_images + 1]

    queries = [query for _, _, query in candidates]
    results = _resolve_queries(queries, budget)
    topic_key = " ".join(subject.split()).lower()
    topic_resolved: Optional[str] = None

    for data, title, query in candidates:
        if len(used) >= max_images:
            break
        resolved = results.get(query.lower())
        if not resolved and topic_key and title.lower() not in topic_key:
            # The card title may be too narrow for an article; the board topic
            # is a safe second attempt, and search_image still validates it.
            if topic_resolved is None:
                topic_resolved = _resolve_queries(
                    [subject], max(0.1, min(2.0, deadline - time.monotonic()))
                ).get(topic_key)
            resolved = topic_resolved
        if resolved and resolved not in used:
            data["imageUrl"] = resolved
            used.add(resolved)


def resolve_images_in_nodes(nodes, topic: str = "", deadline: Optional[float] = None) -> None:
    """In place: every node that asked for an image ends up with a valid link.

    Models may answer with `imageQuery` (a search phrase) instead of a URL.
    That is the safer contract: the server looks the picture up by topic
    instead of trusting an invented file path. Requests run in parallel so a
    board with several picture cards does not pay for them one at a time.
    """
    if deadline is None:
        deadline = time.monotonic() + _BUDGET_SECONDS
    if deadline - time.monotonic() <= 0.5:
        return

    # The prompt can be a full sentence ("make a board about the MacBook with
    # 8 cards"). In that case the root card title is the cleaner subject, so
    # component queries are contextualised against what the board is actually
    # about rather than against the instruction text.
    subject = _board_subject(nodes, topic)

    requests: List[Tuple[dict, Optional[str], str]] = []
    for node in nodes or []:
        if not isinstance(node, dict):
            continue
        data = node.get("data")
        if not isinstance(data, dict):
            continue
        wanted = data.pop("imageQuery", None)
        if not data.get("imageUrl") and not wanted:
            continue
        title = data.get("title") or data.get("label") or subject
        query = str(wanted).strip() if wanted else str(title or "")
        requests.append((data, data.get("imageUrl"), _contextual_query(query, subject)))

    if not requests:
        return
    # The board gets one picture unless it is large or the prompt asks for
    # visuals. The root card comes first in the node list, so a model that
    # marked every card for a photo still cannot turn the canvas into a gallery.
    limit = image_budget(topic or subject, len(nodes or []))
    if len(requests) > limit:
        requests = requests[:limit]

    # Identical (url, query) pairs share one lookup.
    groups: Dict[Tuple[str, str], List[int]] = {}
    for index, (_, url, query) in enumerate(requests):
        groups.setdefault((str(url or ""), query.lower()), []).append(index)

    resolved_by_index: Dict[int, Optional[str]] = {}
    workers = min(_MAX_WORKERS, len(groups))
    pool = ThreadPoolExecutor(max_workers=workers)
    futures = {
        pool.submit(resolve_image, requests[indexes[0]][1], requests[indexes[0]][2]): indexes
        for indexes in groups.values()
    }
    try:
        for future in as_completed(futures, timeout=max(0.1, deadline - time.monotonic())):
            indexes = futures[future]
            try:
                value = future.result()
            except Exception:
                value = None
            for index in indexes:
                resolved_by_index[index] = value
    except FuturesTimeoutError:
        for future in futures:
            future.cancel()
    finally:
        pool.shutdown(wait=False, cancel_futures=True)

    for index, (data, model_url, _) in enumerate(requests):
        # A timed-out lookup did not disprove the model's link, so leave it.
        if index not in resolved_by_index:
            continue
        resolved = resolved_by_index[index]
        if resolved:
            data["imageUrl"] = resolved
        elif not model_url:
            data.pop("imageUrl", None)
