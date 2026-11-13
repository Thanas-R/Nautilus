import json
import re
import time
from typing import Dict, List, Optional

from dotenv import load_dotenv
from fastapi import HTTPException

from openrouter import OpenRouterError, call_text, decide_flowchart_structure
from images import ensure_topic_images, image_budget, resolve_image, resolve_images_in_nodes


load_dotenv()

# A deliberately small, topic-neutral symbol set. Every name matches an icon in
# the frontend registry (src/lib/cardIcons.tsx); an unknown name falls back to a
# colour dot, so the model can never break a card by inventing one.
CARD_ICONS = [
    "atom", "flask", "dna", "brain", "cpu", "rocket", "globe", "compass",
    "map", "book", "graduation-cap", "lightbulb", "microscope", "telescope",
    "leaf", "tree", "droplet", "flame", "snowflake", "cloud", "sun", "moon",
    "star", "zap", "waves", "wind", "mountain", "volcano", "activity",
    "heartbeat", "pill", "stethoscope", "shield", "lock", "key", "scale",
    "coins", "trending-up", "pie-chart", "table", "file-text", "folder",
    "database", "server", "code", "terminal", "git-branch", "network",
    "layers", "box", "cog", "wrench", "hammer", "palette", "brush", "pen",
    "music", "headphones", "video", "camera", "image", "film", "message",
    "users", "user", "heart", "eye", "footprints", "sprout", "wheat",
    "apple", "home", "building", "factory", "truck", "plane", "train",
    "ship", "anchor", "hourglass", "calendar", "clock", "search", "sparkles",
    "target", "flag", "trophy", "puzzle", "gamepad", "crown", "gem",
]
ICON_LIST = ", ".join(CARD_ICONS)

CARD_ACCENTS = {
    "green", "blue", "purple", "orange", "pink", "mint", "coral", "yellow", "red", "gray",
}
CARD_LAYOUTS = {"cover", "split", "stack", "gallery"}
CARD_STYLES = {"glass", "plain", "outline", "quote", "film", "compact"}


def call_llm(prompt: str, max_tokens: int = 1024, json_mode: bool = False, deep: bool = False) -> str:
    """Text-generation path: prose and JSON use Nemotron (Super VL when thinking)."""
    try:
        return call_text(prompt, max_tokens=max_tokens, json_mode=json_mode, deep=deep)
    except OpenRouterError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.detail) from None


def call_structure_decision(prompt: str, canvas: str = "") -> Dict[str, object]:
    """Decision path: typed classification uses Decider Flash, never Nemotron."""
    try:
        return decide_flowchart_structure(prompt, canvas)
    except OpenRouterError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.detail) from None


def _clean_image_url(value) -> Optional[str]:
    """Keep only direct http(s) links; drop javascript:, data: and other junk."""
    if not isinstance(value, str):
        return None
    url = value.strip()
    if len(url) > 2048:
        return None
    if not url.lower().startswith(("http://", "https://")):
        return None
    return url


_URL_RE = re.compile(r"https?://[^\s)\]\"'<>]+", re.IGNORECASE)
_IMAGE_SUFFIXES = (".png", ".jpg", ".jpeg", ".webp", ".gif", ".svg", ".avif", ".bmp")


def _user_image_links(prompt: str) -> List[str]:
    """Direct image links the user typed/pasted into the prompt."""
    links: List[str] = []
    for raw in _URL_RE.findall(prompt or ""):
        url = raw.rstrip(".,;:")
        if not url.lower().split("?", 1)[0].endswith(_IMAGE_SUFFIXES):
            continue
        if url not in links:
            links.append(url)
    return links[:8]


def _image_context_note(prompt: str) -> str:
    """Tells the text model it may attach the user's own image links to cards."""
    links = _user_image_links(prompt)
    if not links:
        return ""
    listing = "\n".join(f"- {link}" for link in links)
    return (
        "\nImage links the user supplied (copy them verbatim, never rewrite or shorten them):\n"
        f"{listing}\n"
        "- You may set a node's \"imageUrl\" to one of these links.\n"
        "- A picture can stand alone as the example for an idea: keep that node's text\n"
        "  to a short caption and let the image carry the rest.\n"
    )


def _normalize_card_image(card: dict) -> None:
    """Cards carry imageUrl at the root; keep it only when it is a safe link."""
    image = _clean_image_url(card.get("imageUrl"))
    if image:
        card["imageUrl"] = image
    else:
        card.pop("imageUrl", None)


def _normalize_card_presentation(card: dict) -> None:
    """Keep only presentation hints the frontend actually understands."""
    icon = card.get("icon")
    if isinstance(icon, str):
        icon = icon.strip().lower()
        if icon in CARD_ICONS:
            card["icon"] = icon
        else:
            card.pop("icon", None)
    else:
        card.pop("icon", None)

    accent = card.get("accent")
    if isinstance(accent, str) and accent.strip().lower() in CARD_ACCENTS:
        card["accent"] = accent.strip().lower()
    else:
        card.pop("accent", None)

    layout = card.get("layout")
    if isinstance(layout, str) and layout.strip().lower() in CARD_LAYOUTS:
        card["layout"] = layout.strip().lower()
    else:
        card.pop("layout", None)

    style = card.get("cardStyle")
    if isinstance(style, str) and style.strip().lower() in CARD_STYLES:
        card["cardStyle"] = style.strip().lower()
    else:
        card.pop("cardStyle", None)



def _normalize_node_images(nodes) -> None:
    """Accept imageUrl at the node root or inside data, and store it in data.

    Models sometimes put the key next to `data` instead of inside it. The client
    reads `data.imageUrl`, so both shapes are collapsed into that one place.
    """
    for entry in nodes or []:
        if not isinstance(entry, dict):
            continue
        data = entry.get("data")
        if not isinstance(data, dict):
            data = {}
            entry["data"] = data
        image = _clean_image_url(entry.pop("imageUrl", None)) or _clean_image_url(data.get("imageUrl"))
        if image:
            data["imageUrl"] = image
        else:
            data.pop("imageUrl", None)


_DEEP_CARD_RULES = """
- THINKING MODE: this is the deep reference version of the card. Go far past the minimum.
- details: 250-450 words in one string with \\n line breaks. Open with a 2-3 sentence
  lead, then 3-4 "## " subsections with 2-4 bullets each, then one compact markdown
  table that compares the important cases or trade-offs. Close with one real
  limitation or open question.
- previewBullets: 5-6 points, each adding a different fact; never restate details.
- applications, examples, misconceptions, constraints: 3-5 concrete entries each,
  every one a full sentence with a specific name, number, mechanism or consequence.
- corePrinciples: 4-6 entries written as principles, not restated preview bullets.
- mechanism: a 4-6 step causal chain, one step per entry.
- problemPatterns: 1-3 sentences describing the recurring shape of this problem.
- formalStructure: name the actual mathematical or structural form and say why it fits.
"""


def build_prompt(user_prompt: str, deep: bool = False) -> str:
    details_words = "250-450" if deep else "under 140"
    details_shape = "2-4 markdown bullets"
    if deep:
        details_shape = '2-4 markdown bullets, then 3-4 "## " subsections and one compact markdown table'
    token_cap = 9000 if deep else 700
    return f"""
You must return ONLY valid JSON. No explanation. No markdown fences.

Format:
{{
  "title": "<max 5 words>",
  "icon": "<optional: one icon name from the list below, only when it genuinely fits>",
  "accent": "<one of: green, blue, purple, orange, pink, mint, coral, yellow, red, gray>",
  "layout": "<one of: cover, split, stack, gallery>",
  "previewSummary": "<25-40 words, extremely clear>",
  "previewBullets": [
    "<short point 8-14 words, bold the key noun with **...**>",
    "<short point 8-14 words, a concrete detail or example>",
    "<short point 8-14 words, a consequence or contrast>",
    "<short point 8-14 words>"
  ],

  "details": "<{details_words} words. A single string with \\n line breaks. Use a short lead, then {details_shape}. Markdown is welcome.>",
  "applications": [],
  "analogy": "<simple intuitive analogy>",
  "corePrinciples": [<Do not reuse previewBullets; make these more mathematical, physical or chemical>],
  "mechanism": [<A leads to B leads to C>],
  "examples": [],
  "misconceptions": [],
  "constraints": [],
  "problemPatterns": "",
  "formalStructure": [<Identify the abstract mathematical form: linear relationship, exponential decay, threshold effect, equilibrium system, feedback loop, ...>],
  "imageQuery": "<optional: exact English Wikipedia article title about this card's own subject, e.g. 'MacBook Air' or 'Plate tectonics'. Never a phrase with history, evolution, overview, future or timeline.>"
}}

Rules:
- preview = concise, scannable front of the card; bullets should teach, not decorate
- details = structured deep-dive; use a short lead, then bullets, and a compact table when the topic compares categories, options or trade-offs
- details MUST be a single string, never an object or array
- No fluff. Do NOT repeat ideas. Do NOT exceed {token_cap} tokens
{_DEEP_CARD_RULES if deep else ''}- Rich does not mean dense: every bullet must add a new fact, example or contrast
- NEVER put actual newlines inside strings, ALWAYS use \\n
- "icon" and "imageQuery" are OPTIONAL. Leave them out when they would be decorative rather than meaningful. A picture must show the card's actual subject, not a nearby idea. If the user explicitly asks for pictures, diagrams or a visual example, include imageQuery for the most relevant card.
- imageQuery must be the exact title of a real English Wikipedia article that has a picture of the subject itself ("MacBook Air", "M1 chip", "Internal combustion engine"). For a part or feature, include the subject noun ("MacBook Keyboard", not "Keyboard"). Never write "MacBook Evolution", "History of the MacBook" or a generic category like "Technology": those pull an unrelated lead image. If no exact article exists, leave imageQuery out.
- Tables and pictures are teaching tools, not decoration: add a compact table only when it makes a comparison easier to scan, and a picture only when it shows something words cannot.
- "layout" explains how the card should present itself: cover = image or lead idea on top, split = two columns, stack = plain text list, gallery = several small visuals. Choose what fits the topic, not always "stack".
- ACCENT carries meaning, not decoration. Use the colour the subject is known by:
  Mars/combustion/blood = red; Jupiter/Sun/engines/fuel = yellow or orange;
  Earth/oceans/water/ice/space = blue; plants/photosynthesis/biology = green;
  health/oxygen/water cycle = mint; history/culture = coral; abstract ideas =
  purple. Use gray only for metal, stone or machinery. A different colour is
  fine when the subject genuinely suggests it, but never pick at random.
{_image_context_note(user_prompt)}
Icons (pick at most one, exact spelling):
{ICON_LIST}

Topic: {user_prompt}
"""


def _field_snippet(card: dict, field: str) -> str:
    value = card.get(field, "")
    if isinstance(value, list):
        return "; ".join(value)
    return str(value)


def link_prompt(card_a: dict, card_b: dict, top_fields: List[str]) -> str:
    shared = "\n".join(
        f"- {field}:\n  A: {_field_snippet(card_a, field)}\n  B: {_field_snippet(card_b, field)}"
        for field in top_fields
    )

    return f"""
You must return ONLY valid JSON. No explanation. No markdown.

Format:
{{
  "short_label": "<max 5 words, no punctuation>",
  "reason": "<7-8 short, sentences with no filler>"
}}

Two topics were flagged as related by an embedding similarity model.

Card: "{card_a.get('title', '')}"
{card_a.get('previewSummary', '')}

Card: "{card_b.get('title', '')}"
{card_b.get('previewSummary', '')}

They matched most strongly on these fields:
{shared}

Rules for "short_label":
- Less than 5 words, concise, no punctuation, no trailing period.
- This is the ONLY text shown directly on the line drawn between the two
  cards on the canvas - a tiny caption someone reads at a glance before
  deciding whether to open the full explanation. It is not a summary of
  the fields above and not a sentence fragment.
- Describe the shared idea itself, in plain language a non-expert would
  understand - never field names, never the words "similarity" or
  "embedding".
- Example shape: "shared feedback loop", "both rely on pressure gradients".

Rules for "reason":
- Explain the specific connection between the cards.
- Be concrete, not generic, and skip filler.
- Do not restate the titles.
- 7-8 short, dense sentences.
- Refer to the cards by their titles.
- If there is no connection, say there is no connection.
- Assume the reader does not know the fields above, so explain the link without referring to those field names.
- The reader knows nothing about similarity embeddings, so never mention them.
"""


# --- JSON handling -----------------------------------------------------------
# The text model sometimes drifts from strict JSON: it wraps the object in a
# fence, leaves a trailing comma, forgets to quote a key, or emits Python
# literals. Every generated payload funnels through these helpers so a small
# formatting slip is repaired locally (or by one repair round-trip) instead of
# reaching the user as a 500.

_FENCE_RE = re.compile(r"^\s*```[A-Za-z]*\s*|\s*```\s*$")
_TRAILING_COMMA_RE = re.compile(r",(\s*[}\]])")
_UNQUOTED_KEY_RE = re.compile(r'([{,]\s*)([A-Za-z_][A-Za-z0-9_]*)(\s*:)')
_LINE_COMMENT_RE = re.compile(r"//[^\n]*")
_BLOCK_COMMENT_RE = re.compile(r"/\*.*?\*/", re.DOTALL)
_PY_LITERAL_RE = re.compile(r"\b(True|False|None|NaN|Infinity)\b")
_PY_LITERALS = {"True": "true", "False": "false", "None": "null", "NaN": "null", "Infinity": "null"}
_SMART_QUOTES = str.maketrans({"\u201c": '"', "\u201d": '"', "\u2018": "'", "\u2019": "'", "\u00a0": " "})


def _strip_code_fence(text: str) -> str:
    return _FENCE_RE.sub("", text or "").strip()


def _json_span(text: str) -> str:
    """Return the outermost {...} or [...] block, ignoring braces inside strings."""
    start = -1
    for index, char in enumerate(text):
        if char in "{[":
            start = index
            break
    if start == -1:
        return text
    opening = text[start]
    closing = "}" if opening == "{" else "]"
    depth = 0
    in_string = False
    escaped = False
    for index in range(start, len(text)):
        char = text[index]
        if in_string:
            if escaped:
                escaped = False
            elif char == "\\":
                escaped = True
            elif char == '"':
                in_string = False
            continue
        if char == '"':
            in_string = True
        elif char == opening:
            depth += 1
        elif char == closing:
            depth -= 1
            if depth == 0:
                return text[start:index + 1]
    return text[start:]


def _split_json_strings(text: str):
    """Split into (is_string_literal, chunk) pairs so repairs skip quoted text."""
    parts = []
    start = 0
    index = 0
    length = len(text)
    while index < length:
        if text[index] != '"':
            index += 1
            continue
        end = index + 1
        while end < length:
            if text[end] == "\\":
                end += 2
                continue
            if text[end] == '"':
                break
            end += 1
        parts.append((False, text[start:index]))
        parts.append((True, text[index:end + 1]))
        index = end + 1
        start = index
    parts.append((False, text[start:]))
    return parts


def _repair_json(text: str) -> str:
    """Best-effort fixes for the slips models actually make. Never touches the
    inside of a string, so URLs and prose survive untouched."""
    repaired = []
    for is_string, chunk in _split_json_strings(text.translate(_SMART_QUOTES)):
        if is_string:
            repaired.append(chunk)
            continue
        chunk = _BLOCK_COMMENT_RE.sub("", chunk)
        chunk = _LINE_COMMENT_RE.sub("", chunk)
        chunk = _TRAILING_COMMA_RE.sub(r"\1", chunk)
        chunk = _UNQUOTED_KEY_RE.sub(r'\1"\2"\3', chunk)
        chunk = _PY_LITERAL_RE.sub(lambda match: _PY_LITERALS[match.group(1)], chunk)
        repaired.append(chunk)
    return "".join(repaired).strip()


def _loads(text: str):
    # strict=False allows raw newlines/tabs inside strings, a common slip when
    # the model tries to write "details" as multi-line prose.
    return json.loads(text, strict=False)


def parse_model_json(text: str) -> dict:
    """Parse a model response into a dict, repairing common formatting slips."""
    cleaned = _strip_code_fence(text)
    candidates = [cleaned, _json_span(cleaned)]
    seen = set()
    for candidate in candidates:
        for variant in (candidate, _repair_json(candidate)):
            if not variant or variant in seen:
                continue
            seen.add(variant)
            try:
                data = _loads(variant)
            except (ValueError, TypeError):
                continue
            if isinstance(data, str):
                # Some providers double-encode the payload as a JSON string.
                try:
                    data = _loads(_json_span(data))
                except (ValueError, TypeError):
                    continue
            if isinstance(data, dict):
                return data
    raise ValueError("model response was not a JSON object")


def _looks_truncated(text: str) -> bool:
    span = _json_span(_strip_code_fence(text)).rstrip()
    return bool(span) and span[-1] not in "}]"


def request_json(prompt: str, max_tokens: int, deep: bool = False) -> dict:
    """One model call, local repair, then one targeted recovery call.

    A formatting slip is repaired in place. A response that was cut off before
    its JSON closed is not repairable, so the model is asked for a shorter,
    complete version of the same answer instead.
    """
    text = call_llm(prompt, max_tokens=max_tokens, json_mode=True, deep=deep)
    try:
        return parse_model_json(text)
    except ValueError:
        print("Invalid JSON from LLM, asking for a recovery:\n", text[:2000])

    if _looks_truncated(text):
        recovery_prompt = (
            f"{prompt}\n\n"
            "IMPORTANT: your previous answer was cut off before the JSON closed.\n"
            "Return a complete, valid JSON object for the SAME request, but make it\n"
            "noticeably shorter: fewer words per card, at most 3 bullets each, and no\n"
            "extra explanation. Every required key must still be present."
        )
    else:
        recovery_prompt = (
            "The JSON below could not be parsed. Return exactly the same content as VALID JSON.\n"
            "Rules: double quotes for every key and string, no trailing commas, no markdown,\n"
            "no comments, no explanation. Keep every key and value intact.\n\n"
            f"{text}"
        )

    repaired = call_llm(recovery_prompt, max_tokens=max_tokens, json_mode=True, deep=deep)
    try:
        return parse_model_json(repaired)
    except ValueError as error:
        print("Invalid JSON from LLM after recovery:\n", repaired[:2000])
        raise HTTPException(
            status_code=502,
            detail="The model returned malformed JSON twice. Please try again.",
        ) from error


def generate_card_data(user_prompt: str, deep: bool = False) -> dict:
    data = request_json(build_prompt(user_prompt, deep=deep), max_tokens=9000 if deep else 2500, deep=deep)

    _normalize_card_presentation(data)
    _normalize_card_image(data)
    _normalize_node_images([{"data": data}])
    title = str(data.get("title") or user_prompt)
    query = data.pop("imageQuery", None)
    image = data.get("imageUrl")

    # Resolve exactly one link per card. A URL returned by the search is already
    # verified, so it must not be checked a second time (that wasted a request
    # on every generated card).
    if image:
        image = resolve_image(str(image), title)
    elif query:
        image = resolve_image(None, str(query))
    if not image:
        # A card with no requested picture can still benefit from the topic's
        # lead image; search_image only returns a title-matched result.
        image = resolve_image(None, title)

    if image:
        data["imageUrl"] = image
    else:
        data.pop("imageUrl", None)
    return data


# --- Link labels -------------------------------------------------------------
# Link labels used to cost one extra model call per connected card. A canvas
# with ten related cards therefore fired ten calls (and ten chances to hit a
# rate limit) *after* the card was already generated. The label only needs to
# name the shared idea in a few words, which the two cards' own text already
# contains, so it is derived locally instead. Fast, free, and never 429s.

_WORD_RE = re.compile(r"[a-z0-9][a-z0-9'-]{1,}")
# Only function words are dropped when building phrases. Generic nouns such as
# "system" stay, because they are useful inside a real phrase ("solar system").
_LINK_FUNCTION_WORDS = {
    "the", "a", "an", "and", "or", "but", "if", "of", "to", "in", "on", "at",
    "by", "for", "with", "from", "into", "onto", "over", "under", "about",
    "that", "this", "these", "those", "what", "when", "where", "which", "how",
    "why", "its", "it", "is", "are", "was", "were", "be", "been", "being",
    "have", "has", "had", "do", "does", "did", "will", "would", "could",
    "should", "can", "may", "might", "must", "not", "as", "than", "then",
    "also", "so", "such", "each", "every", "some", "any", "all", "more",
    "most", "other", "between", "through", "via", "per", "while", "because",
    "using", "used", "use",
}
# Single words too vague to carry a link caption on their own.
_LINK_STOPWORDS = {
    "the", "and", "for", "with", "from", "into", "over", "about", "that", "this",
    "these", "those", "what", "when", "where", "which", "how", "why", "its",
    "their", "there", "are", "was", "were", "been", "being", "have", "has",
    "had", "will", "would", "could", "should", "can", "may", "might", "must",
    "not", "all", "any", "each", "every", "some", "such", "than", "then",
    "also", "more", "most", "other", "between", "through", "using", "used",
    "use", "one", "two", "both", "same", "different", "process", "system",
    "overview", "introduction", "types", "type", "main", "key", "core",
}

_FIELD_LABELS = {
    "previewSummary": "shared idea",
    "previewBullets": "key points",
    "details": "underlying detail",
    "applications": "overlapping applications",
    "analogy": "shared analogy",
    "corePrinciples": "same core principle",
    "mechanism": "shared mechanism",
    "examples": "shared examples",
    "misconceptions": "shared misconceptions",
    "constraints": "shared limits",
    "problemPatterns": "similar problem shape",
    "formalStructure": "same structure",
}

_FIELD_REASONS = {
    "previewSummary": "the main idea",
    "previewBullets": "the key points",
    "details": "the underlying detail",
    "applications": "real-world applications",
    "analogy": "the shared analogy",
    "corePrinciples": "the core principle",
    "mechanism": "how each one works",
    "examples": "the examples",
    "misconceptions": "the common misconceptions",
    "constraints": "the limits",
    "problemPatterns": "the kind of problem it solves",
    "formalStructure": "the formal structure",
}


def _link_segments(card: dict, key: str):
    value = card.get(key)
    if isinstance(value, list):
        return [str(item) for item in value if item]
    return [str(value)] if value else []


def _link_phrases(card: dict):
    """Content unigrams and weighted adjacent-word phrases for one card.

    Phrases are taken inside a single field, never across two fields, so a
    caption cannot join the end of one sentence to the start of another.
    """
    unigrams: set = set()
    phrases: Dict[str, int] = {}
    fields = (
        ("title", 3),
        ("previewSummary", 2),
        ("previewBullets", 1),
        ("corePrinciples", 1),
        ("mechanism", 1),
        ("details", 1),
        ("applications", 1),
        ("examples", 1),
    )
    for key, weight in fields:
        for segment in _link_segments(card, key):
            words = [word for word in _WORD_RE.findall(segment.lower()) if word not in _LINK_FUNCTION_WORDS]
            unigrams.update(words)
            for first, second in zip(words, words[1:]):
                if len(first) < 3 or len(second) < 3:
                    continue
                if first.isdigit() or second.isdigit():
                    continue
                if first in _LINK_STOPWORDS and second in _LINK_STOPWORDS:
                    continue
                phrase = f"{first} {second}"
                phrases[phrase] = phrases.get(phrase, 0) + weight
    return unigrams, phrases


def _shared_link_phrase(card_a: dict, card_b: dict) -> Optional[str]:
    """The most specific adjacent-word phrase both cards use, if any."""
    _, phrases_a = _link_phrases(card_a)
    _, phrases_b = _link_phrases(card_b)
    shared = set(phrases_a) & set(phrases_b)
    if not shared:
        return None
    return max(
        shared,
        key=lambda phrase: (
            phrases_a[phrase] + phrases_b[phrase],
            sum(len(word) for word in phrase.split()),
            phrase,
        ),
    )


def _shared_link_words(card_a: dict, card_b: dict) -> List[str]:
    """Distinctive single words the two cards share, most specific first."""
    words_a, _ = _link_phrases(card_a)
    words_b, _ = _link_phrases(card_b)
    shared = {
        word
        for word in words_a & words_b
        if len(word) >= 4 and not word.isdigit() and word not in _LINK_STOPWORDS
    }
    chosen: List[str] = []
    for word in sorted(shared, key=lambda value: (-len(value), value)):
        # "conversion" and "converting" are the same idea, not two signals.
        if any(
            word[:5] == other[:5] or word.startswith(other) or other.startswith(word)
            for other in chosen
        ):
            continue
        chosen.append(word)
        if len(chosen) == 2:
            break
    return chosen


def generate_link_details(card_a: dict, card_b: dict, top_fields: List[str]) -> Dict[str, str]:
    """Short label + reason derived from the two cards, without a model call.

    A caption reads best as a phrase the two cards genuinely share ("plate
    tectonics", "feedback loops") instead of two unrelated keywords joined by a
    separator. When no phrase overlaps, the dominant embedding field supplies a
    plain-language relationship name.
    """
    title_a = str(card_a.get("title") or "this card").strip()
    title_b = str(card_b.get("title") or "the new card").strip()

    phrase = _shared_link_phrase(card_a, card_b)
    shared_words = _shared_link_words(card_a, card_b)
    fields = [str(field) for field in (top_fields or []) if field][:2]
    field_label = _FIELD_LABELS.get(fields[0], "shared theme") if fields else "shared theme"
    field_reason = " and ".join(
        _FIELD_REASONS.get(field, "the shared idea") for field in fields
    )
    overlap = (
        f"The strongest overlap is in {field_reason}, which is what makes the link hold."
        if field_reason
        else "The wording differs, but both cards keep returning to the same idea."
    )

    if phrase:
        label = phrase
        reason = f"{title_a} and {title_b} both build on {phrase}. {overlap}"
    elif shared_words:
        label = "shared " + " and ".join(shared_words)
        reason = (
            f"{title_a} and {title_b} both keep returning to "
            f"{', '.join(shared_words)}. {overlap}"
        )
    else:
        label = field_label
        reason = (
            f"{title_a} and {title_b} approach the subject from different angles. "
            f"{overlap}"
        )

    words = label.split()
    if len(words) > 5:
        label = " ".join(words[:5])
    return {"short_label": label, "reason": reason}


def _existing_nodes_summary(existing_nodes: List[dict]) -> str:
    lines = []
    for node in existing_nodes:
        data = node.get("data") or {}
        title = data.get("title") or data.get("label") or ""
        pos = node.get("position") or {}
        geo = ""
        if pos:
            geo = f' | at x={int(pos.get("x", 0))}, y={int(pos.get("y", 0))}'
        if node.get("width") and node.get("height"):
            geo += f' | size {int(node["width"])}x{int(node["height"])}px'
        if data.get("type") or node.get("type"):
            geo += f' | kind {data.get("type") or node.get("type")}'
        # Existing pictures are listed so the model can reuse one instead of
        # inventing a new link, and so it knows a card already shows an image.
        image = _clean_image_url(data.get("imageUrl"))
        if image:
            geo += f' | image {image}'
        lines.append(f'- id: {node.get("id")} | title: {title}{geo}')
    return "\n".join(lines) if lines else "- (the canvas is empty)"


def _canvas_geometry_note(existing_nodes: List[dict], layout_direction: str) -> str:
    """Compact description of the canvas so the decider knows size and placement."""
    direction = "top-to-bottom" if layout_direction == "TB" else "left-to-right"
    if not existing_nodes:
        return f"Canvas is empty. New cards are ~340x230px and flow {direction}."
    boxes = []
    for n in existing_nodes:
        p = n.get("position") or {}
        w, h = n.get("width") or 340, n.get("height") or 230
        boxes.append((p.get("x", 0), p.get("y", 0), w, h))
    min_x = min(b[0] for b in boxes); min_y = min(b[1] for b in boxes)
    max_x = max(b[0] + b[2] for b in boxes); max_y = max(b[1] + b[3] for b in boxes)
    return (
        f"Canvas has {len(boxes)} cards occupying x {int(min_x)}..{int(max_x)}, y {int(min_y)}..{int(max_y)}. "
        f"New cards are ~340x230px, placed in free space and flowing {direction}."
    )


def generate_flowchart_data(
    user_prompt: str,
    layout_direction: str = "TB",
    existing_nodes: Optional[List[dict]] = None,
    action: str = "flowchart",
    deep: bool = False,
) -> dict:
    """One endpoint, three actions:
    - "flowchart": a multi-node graph, optionally connected to existing canvas nodes
    - "chat": a plain-text assistant reply
    - "kanban": a list of tasks for the kanban board

    deep=True is thinking mode: the reasoning model is used and every card is
    written as a full reference section instead of a summary.
    """
    existing_nodes = existing_nodes or []

    if action == "chat":
        answer_rule = (
            "Answer in 6-10 sentences of plain text with concrete detail: name the "
            "mechanisms, numbers or examples that matter, and end with the one "
            "takeaway a reader should keep."
            if deep
            else "Answer the user's question in 2-5 short sentences of plain text."
        )
        prompt = f"""You are Nautilus, a study assistant embedded in a knowledge canvas.
{answer_rule} No markdown headings.

You can also see the cards already on the canvas. When a card has an image link,
you may refer to that picture directly, or suggest putting it on its own card as
the example for the idea.

Cards on the canvas:
{_existing_nodes_summary(existing_nodes)}

Question: {user_prompt}
"""
        text = call_llm(prompt, max_tokens=2200 if deep else 800, deep=deep)
        return {"response": text}

    if action == "kanban":
        prompt = f"""You must return ONLY valid JSON. No explanation. No markdown.

Format:
{{
  "tasks": [
    {{"title": "<short actionable task>", "description": "<one sentence>", "priority": "low|medium|high"}}
  ]
}}

Rules:
- {"6 to 12" if deep else "4 to 8"} tasks that break the goal down
- {"each description names a concrete first step, tool or deliverable" if deep else "one sentence per task"}
- priority must be "low", "medium" or "high"

Goal: {user_prompt}
"""
        return request_json(prompt, max_tokens=3000 if deep else 2000, deep=deep)

    decision = call_structure_decision(user_prompt, _canvas_geometry_note(existing_nodes, layout_direction))
    if deep:
        content_shape = (
            "<lead sentence.\\n- **Point:** 12-18 words with a concrete fact\\n"
            "- **Point:** 12-18 words\\n- **Point:** 12-18 words\\n"
            "- **Point:** 12-18 words>"
        )
        depth_rules = """- THINKING MODE: every card is a reference section, not a label. Each card's
  content must be 120-220 words: a real lead sentence, 4-6 **bold** bullets with
  figures, names, dates or mechanisms, and one "## " subsection or a compact
  markdown table when the card compares options, stages or trade-offs.
- The word minimum is strict: a card under 120 words is a failed card. Leaves get
  120-160 words, branch cards 160-220, and the root 200-260 words.
- Bullets must carry new information every time: a number, a named example, a
  cause, or a consequence. Never write "important", "interesting" or "many".
- Do not pad. Depth means specific, checkable facts and causal detail, never
  restating the title or writing generic study advice.
"""
    else:
        content_shape = (
            "<lead sentence.\\n- **Point:** 8-14 words\\n- **Point:** 8-14 words\\n"
            "- **Point:** 8-14 words>"
        )
        depth_rules = ""
    prompt = f"""You must return ONLY valid JSON. No explanation. No markdown fences.

The decision model classified the best topology as: {decision['structure']}
Honor that topology while keeping the graph readable.

Format:
{{
  "layout": "mindmap|linear|tree",
  "nodes": [
    {{"id": "n1", "type": "documentCard|concept", "position": {{"x": 0, "y": 0}},
      "data": {{"title": "<2-5 words>", "content": "{content_shape}",
               "color": "blue", "icon": "<optional icon name>",
               "imageQuery": "<optional short Wikipedia article title>"}}}}
  ],
  "edges": [
    {{"source": "n1", "target": "n2", "label": "<max 4 words>",
      "explanation": "<1-2 sentences saying what passes from source to target>", "confidence": 0.8}}
  ],
  "connections": [
    {{"newNodeId": "n1", "existingNodeId": "<id from the existing list below>",
      "reason": "<short relationship name>", "explanation": "<1-2 sentences>", "confidence": 0.7}}
  ],
  "groups": [
    {{"label": "<2-3 words naming the cluster>", "nodeIds": ["n2", "n3", "n4"]}}
  ]
}}

Rules:
- 7 to 12 nodes that break the topic into a clear structure
{depth_rules}{"" if deep else "- COMPACT: keep every card under about 70 words (the root under 110). A complete JSON object matters more than extra prose.\n"}- The FIRST node is the root overview. Use type "documentCard" for it when the
  structure branches (mindmap/tree); use "concept" only for a strict sequence.
- layout: "mindmap" for a central idea with branches, "tree" for hierarchy,
  "linear" for a step-by-step process
- every node: color one of red, orange, yellow, green, mint, blue, purple, pink, coral
- COLOUR BY BRANCH: every child of the root starts a branch with its own colour,
  and all descendants of that branch reuse the same colour. A branch must read
  as one colour family, not a rainbow.
- BRANCHING: the root must have exactly 2-3 children. Do NOT connect every node
  directly to the root. At least two of those children must each fork again into
  2-4 sub-points, so the graph has multiple parents and real branches. When a
  branch holds several distinct ideas, let that card keep 3 or 4 children
  instead of turning the extra ideas into a single-child chain. A tree made
  only of single-child chains is also too flat.
- No card may have more than 4 children. Read the graph as root -> groups ->
  details, with at least two groups that split.
- A PURE STAR IS INVALID. If the topic is a list of parallel items, create
  2-3 named grouping cards (for example "Theoretical" and "Practical") and
  attach the items beneath those groups. Do not return one root with 5+ leaves.
- CARD MIX: keep the root and any genuinely long explanation as "documentCard";
  use "concept" for short branch and leaf ideas. Mix wide and compact cards
  instead of making every card the same size.
- CONTENT: every card must teach something. Write one clear lead sentence, then
  2-4 short markdown bullets with **bold** lead-ins. When a card compares
  options, categories or trade-offs, include one compact markdown table. A
  card with only one sentence is incomplete. Use a heading or a short quote only
  when it helps scanning. Do not force a table where a sentence is clearer.
- COLOUR: colour is a grouping cue, not decoration. Siblings in the same branch
  share one colour; different top-level branches use different colours. A named
  subject keeps its natural colour even when a branch would suggest another:
  Mars red, Jupiter/Sun/engine yellow, Earth/ocean blue or green, plants green,
  historical/cultural topics coral, abstract/space topics purple.
- icon: OPTIONAL. Add it only when a symbol genuinely names the topic (e.g.
  "volcano" for Volcanoes). Leave it out rather than decorate every card.
  Allowed names: {ICON_LIST}
- edges connect only node ids you created; keep the graph connected
- an edge label names the specific link ("causes", "requires", "feeds back",
  "is an example of"), never a generic "relates to". Its explanation says what
  actually changes or passes from the source card to the target card.
- groups: OPTIONAL. Add 0-3 groups only when the topic really splits into named
  clusters whose cards belong together, e.g. "Planets", "Moons", "Celestial
  bodies", "Engine parts". Each group needs a short label and 2-6 node ids from
  this response. Never put the root alone in a group, never reuse a node in two
  groups, and omit the key entirely when no cluster is obvious. Groups are drawn
  as labelled boxes around those cards, so they must match the branching.
- connections: OPTIONAL and usually empty. A new flowchart is normally its own
  independent graph. Add a connection only when a new node clearly depends on,
  continues, or directly explains a specific existing card listed below. Never
  add one just to keep the board joined, and never add one from a vague topic
  resemblance. Omit the key entirely when there is no such relation.
  When you do add one, use the existing node's exact id, name the concrete
  relationship in "reason", and write an "explanation" that says what the new
  node adds to that existing idea, not that the two are related.
- keep every position at 0,0 - the client lays the graph out itself
- imageQuery: exact English Wikipedia article title for a concrete object, place,
  organism, artwork, machine or process shown on that card. Write the article's
  own title ("MacBook Air", "M1 chip"), never a modifier or chapter title
  ("MacBook Evolution", "History of the MacBook", "Future of computing"). When the
  card is about a part or feature, include the subject noun: "MacBook Keyboard",
  not "Keyboard", and "MacBook Battery", not "Battery". Add it to the root card
  when one picture makes the topic concrete. Add a second only when a branch
  card shows a clearly different real object that the root picture cannot show.
  Add 2-3 only when the user asks for images, pictures, photos, diagrams or a
  visual example. Do not add a picture to an abstract card such as
  "Design", "Ecosystem" or "Portability vs Performance" unless that card's own
  title is an article with a real lead image. Do NOT invent imageUrl links; the
  server resolves imageQuery to a verified image.
- keep node text scannable: the root and branch cards need a lead plus 2-4
  bullets; leaves can use one sentence and one concrete example. Never return a
  card with an empty or single-sentence body when a bullet list would teach more.
- read naturally in the {"top-to-bottom" if layout_direction == "TB" else "left-to-right"} direction
- no duplicate ids, no markdown fences, no extra keys
{_image_context_note(user_prompt)}
Topic: {user_prompt}

Existing nodes on the canvas:
{_existing_nodes_summary(existing_nodes)}
"""
    data = request_json(prompt, max_tokens=9000 if deep else 5000, deep=deep)
    # Models still fall back to a flat star for "list of things" prompts (one
    # root with every branch directly attached). Repair that topology once so a
    # generated flowchart actually splits into a tree instead of a wheel. The
    # pass only rewrites the new graph, so it is safe on a board that already
    # has cards: existing nodes are never re-parented here.
    data = _repair_flat_flowchart(data, user_prompt, layout_direction, deep)
    # The model repair is allowed to fail, but the new graph must not ship as a
    # wheel. Rebalance its nodes deterministically as a last resort.
    data = _rebalance_flat_flowchart(data)
    data.setdefault("layoutDirection", layout_direction)
    data["decision"] = decision
    layout = data.get("layout")
    data["layout"] = layout if layout in ("mindmap", "linear", "tree") else (
        "mindmap" if decision.get("structure") == "branching" else "linear"
    )
    _normalize_flowchart_nodes(data.get("nodes"), user_prompt)
    _normalize_groups(data)
    # One shared image budget for the whole board: most of it goes to the cards
    # the model explicitly asked about, and the rest fills a few structural
    # gaps. Lookups run in parallel, so this is a ceiling rather than a delay.
    image_deadline = time.monotonic() + 9.0
    resolve_images_in_nodes(data.get("nodes"), user_prompt, deadline=image_deadline)
    ensure_topic_images(
        data.get("nodes"),
        user_prompt,
        max_images=image_budget(user_prompt, len(data.get("nodes") or [])),
        deadline=time.monotonic() + 4.5,
    )
    return data


def _normalize_groups(data: dict) -> None:
    """Keep only groups that name real, disjoint clusters of this response.

    Group boxes are a reading aid, not a requirement: anything malformed is
    dropped so a bad model answer never produces an empty or overlapping frame.
    """
    nodes = data.get("nodes") or []
    valid_ids = [str(node.get("id")) for node in nodes if isinstance(node, dict) and node.get("id")]
    valid = set(valid_ids)
    if not valid:
        data.pop("groups", None)
        return

    groups: List[dict] = []
    used: set = set()
    for raw in data.get("groups") or []:
        if not isinstance(raw, dict):
            continue
        label = " ".join(str(raw.get("label") or "").split())[:40]
        members: List[str] = []
        for member in raw.get("nodeIds") or raw.get("nodes") or []:
            member_id = str(member)
            if member_id in valid and member_id not in used and member_id not in members:
                members.append(member_id)
        # A frame around one card is noise; two is the smallest real cluster.
        if not label or len(members) < 2:
            continue
        used.update(members)
        groups.append({"label": label, "nodeIds": members[:6]})
        if len(groups) >= 3:
            break

    if groups:
        data["groups"] = groups
    else:
        data.pop("groups", None)


def _needs_topology_repair(data: dict) -> bool:
    """True for graphs that still read as one root fanning out to a list.

    The old check only caught a pure star (five leaves). That missed the common
    failure where four or five branches run straight from the root with only a
    single child each. If branches do not fork, the board still looks like a
    wheel, so treat that as a topology problem too. Strictly linear stories are
    left alone.
    """
    nodes = [node for node in (data.get("nodes") or []) if isinstance(node, dict) and node.get("id")]
    ids = {str(node["id"]) for node in nodes}
    edges = [
        edge for edge in (data.get("edges") or [])
        if isinstance(edge, dict)
        and str(edge.get("source")) in ids
        and str(edge.get("target")) in ids
    ]
    if len(ids) < 6 or not edges:
        return False
    incoming = {str(edge["target"]) for edge in edges}
    children: Dict[str, set] = {}
    for edge in edges:
        children.setdefault(str(edge["source"]), set()).add(str(edge["target"]))
    roots = [str(nodes[0]["id"])] if str(nodes[0]["id"]) not in incoming else [node_id for node_id in ids if node_id not in incoming]
    if len(roots) != 1:
        return False
    root_children = children.get(roots[0], set())
    if len(root_children) > 4:
        return True
    if any(len(kids) > 4 for kids in children.values()):
        return True
    forking_branches = sum(1 for child in root_children if len(children.get(child, set())) >= 2)
    # Two or three straight branches still read as a star. Require at least two
    # places where the tree actually splits.
    return len(root_children) >= 2 and forking_branches < 2


def _repair_flat_flowchart(data: dict, user_prompt: str, layout_direction: str, deep: bool = False) -> dict:
    """Ask for one topology repair when the model returned a flat wheel.

    The repair keeps the model responsible for names and meaning; it only asks
    for grouping cards and a second level. A failed or incomplete repair leaves
    the original answer intact so generation never fails because of this pass.
    """
    if not _needs_topology_repair(data):
        return data
    original_ids = {str(node.get("id")) for node in (data.get("nodes") or []) if isinstance(node, dict)}
    direction = "top-to-bottom" if layout_direction == "TB" else "left-to-right"
    repair_prompt = f"""You must return ONLY valid JSON. No explanation. No markdown fences.

The flowchart below is too flat: most branches run straight from the root, or
the root has too many direct children. Rewrite ONLY its graph structure so it
becomes a small branching tree.

Requirements:
- Keep every original node id and its existing title/content.
- Add 1-3 intermediate grouping cards when the topic is a list of parallel ideas.
- The root must have exactly 2-3 direct children.
- At least two of those children must each have 2-4 children of their own. When a
  branch has several distinct ideas, give it 3 or 4 children rather than a
  single-child chain.
- No card may have more than 4 children. Do not connect five or more cards
  directly to the root, and do not leave the tree as single-child chains.
- Keep the graph connected, keep the same JSON schema, and read naturally {direction}.
- Return the complete object with "layout": "tree" plus "nodes" and "edges".

Current JSON:
{json.dumps(data, ensure_ascii=False)}

Topic: {user_prompt}
"""
    try:
        repaired = request_json(repair_prompt, max_tokens=9000 if deep else 4000, deep=deep)
    except Exception as exc:  # a repair pass must never break a valid generation
        print(f"Flowchart topology repair skipped: {exc}")
        return data

    repaired_nodes = [node for node in (repaired.get("nodes") or []) if isinstance(node, dict) and node.get("id")]
    repaired_edges = [edge for edge in (repaired.get("edges") or []) if isinstance(edge, dict)]
    repaired_ids = {str(node["id"]) for node in repaired_nodes}
    if not original_ids.issubset(repaired_ids) or not repaired_edges:
        return data
    if _needs_topology_repair(repaired):
        return data
    repaired["layout"] = "tree"
    return repaired


def _rebalance_flat_flowchart(data: dict) -> dict:
    """Deterministically turn a flat root fan-out into a two-level tree.

    The LLM repair pass can fail or return another wheel. This fallback never
    invents topics: it promotes two of the root's existing children to branch
    heads and re-parents the remaining children under them. The result keeps
    every original card, title and edge label, but the root now has two children
    and at least two branches fork again.
    """
    if not _needs_topology_repair(data):
        return data

    nodes = [node for node in (data.get("nodes") or []) if isinstance(node, dict) and node.get("id")]
    ids = {str(node["id"]) for node in nodes}
    edges = [
        edge for edge in (data.get("edges") or [])
        if isinstance(edge, dict)
        and str(edge.get("source")) in ids
        and str(edge.get("target")) in ids
    ]
    if len(ids) < 6 or not edges:
        return data

    incoming = {str(edge["target"]) for edge in edges}
    root_id = str(nodes[0]["id"])
    if root_id in incoming:
        candidates = [node_id for node_id in ids if node_id not in incoming]
        if len(candidates) != 1:
            return data
        root_id = candidates[0]

    children: Dict[str, List[str]] = {}
    for edge in edges:
        children.setdefault(str(edge["source"]), []).append(str(edge["target"]))
    root_children = children.get(root_id, [])
    if len(root_children) <= 3:
        return data

    # Two heads are enough for up to eight children and guarantee both heads
    # fork. Larger wheels use three heads so no card ends up with a long list
    # of direct children.
    head_count = 2 if len(root_children) <= 8 else 3
    heads = root_children[:head_count]
    extras = root_children[head_count:]

    extra_set = set(extras)
    edge_by_target = {
        str(edge["target"]): edge
        for edge in edges
        if str(edge.get("source")) == root_id
    }
    kept_edges = [
        edge for edge in edges
        if not (str(edge.get("source")) == root_id and str(edge.get("target")) in extra_set)
    ]
    # Spread the re-parented children over the heads that currently have the
    # fewest children, so a branch can end up with three or four forks instead
    # of one head absorbing everything.
    load = {head_id: len(children.get(head_id, [])) for head_id in heads}
    for child_id in extras:
        head_id = min(heads, key=lambda candidate: load[candidate])
        load[head_id] += 1
        original = edge_by_target.get(child_id, {})
        kept_edges.append({
            **original,
            "source": head_id,
            "target": child_id,
        })

    data["edges"] = kept_edges
    data["layout"] = "tree"
    return data


def _normalize_flowchart_nodes(nodes, topic: str) -> None:
    """Keep only node fields the canvas understands; drop invented links."""
    for node in nodes or []:
        if not isinstance(node, dict):
            continue
        data = node.get("data")
        if not isinstance(data, dict):
            continue
        icon = data.get("icon")
        if isinstance(icon, str) and icon.strip().lower() in CARD_ICONS:
            data["icon"] = icon.strip().lower()
        else:
            data.pop("icon", None)

        node_type = node.get("type")
        if node_type not in ("concept", "documentCard"):
            node["type"] = "concept"



def generate_path_explanation(path: List[dict]) -> dict:
    """Explains the narrative connecting an ordered chain of selected nodes."""
    chain = "\n".join(
        f"{i + 1}. id: {node.get('id', '')} - title: {node.get('title', 'Untitled')}"
        for i, node in enumerate(path)
    )
    ids = ", ".join(str(node.get("id", "")) for node in path)
    prompt = f"""You must return ONLY valid JSON. No explanation. No markdown.

Format:
{{
  "summary": "<3-5 sentences explaining how these ideas connect when read in this order>",
  "conclusion": "<1-2 sentence takeaway>",
  "citations": [
    {{"id": "<an id from the path below>", "snippet": "<1 sentence restating that step's role in the path>"}}
  ],
  "confidence": 0.85
}}

Rules:
- citations may cover 2-4 steps; every id must be one of: {ids}
- no filler; assume the reader already knows the titles

The path, in order:
{chain}
"""
    return request_json(prompt, max_tokens=1500)


def generate_link_suggestions(source_title: str, target_title: str) -> dict:
    """Suggests relationship labels for a manually drawn link between two nodes."""
    prompt = f"""You must return ONLY valid JSON. No explanation. No markdown.

Format:
{{
  "suggestions": [
    {{"label": "<2-4 word relationship name>", "explanation": "<1-2 sentences>", "confidence": 0.8}}
  ],
  "sourceQuote": "",
  "targetQuote": ""
}}

Rules:
- exactly 3 suggestions naming different kinds of relationships between the two topics
- labels are short, no punctuation, no trailing period
- each explanation is 2-3 sentences and must say something the label cannot:
  name the mechanism, the direction of influence, or the specific detail the
  two topics share. Explain how A leads to, constrains, illustrates or differs
  from B instead of repeating that they are related.
- do not restate the two titles as a definition and do not use filler such as
  "both are important" or "they are connected"

Topic A: {source_title}
Topic B: {target_title}
"""
    return request_json(prompt, max_tokens=1200)