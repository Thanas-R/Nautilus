"""OpenRouter transport and typed model routing for Nautilus.

Decider Flash answers classification/choice questions through the Decisions API.
Nemotron generates prose and JSON through Chat Completions. Neither function
fabricates a fallback response when the provider is unavailable.
"""

import json
import os
import socket
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any, Dict

from dotenv import load_dotenv

# Load the backend/.env (or cwd .env), then the repository-root .env, so one
# file at the repo root configures both the Docker stack and a local run.
load_dotenv()
load_dotenv(Path(__file__).resolve().parent.parent / ".env")

OPENROUTER_BASE_URL = "https://openrouter.ai"
# Model roles are fixed by design; the exact ids are overridable from the
# environment so a free-tier rename does not break the whole app.
DECISION_MODEL = os.getenv("OPENROUTER_DECISION_MODEL", "perplexity/pplx-decider-flash-v1.3:free")
TEXT_MODEL = os.getenv("OPENROUTER_TEXT_MODEL", "nvidia/nemotron-3.5-lightning:free")
# Thinking mode swaps the text model for Nemotron Super VL, a larger model that
# reasons before answering. Free-tier speed, richer output.
REASONING_MODEL = os.getenv("OPENROUTER_REASONING_MODEL", "nvidia/nemotron-3.5-super-vl:free")
FLOW_STRUCTURES = ("sequential", "branching", "cyclical")


class OpenRouterError(RuntimeError):
    def __init__(self, status_code: int, detail: str):
        super().__init__(detail)
        self.status_code = status_code
        self.detail = detail


def _post(path: str, payload: Dict[str, Any], timeout: float = 90.0) -> Dict[str, Any]:
    api_key = os.getenv("OPENROUTER_API_KEY")
    if not api_key:
        raise OpenRouterError(
            503,
            "OPENROUTER_API_KEY is not configured for the FastAPI service.",
        )

    request = urllib.request.Request(
        f"{OPENROUTER_BASE_URL}{path}",
        data=json.dumps(payload).encode("utf-8"),
        method="POST",
        headers={
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
            "X-Title": "Nautilus",
        },
    )

    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            raw = response.read().decode("utf-8")
    except urllib.error.HTTPError as exc:
        raw = exc.read().decode("utf-8", errors="replace")
        detail = f"OpenRouter request failed with status {exc.code}."
        try:
            error = json.loads(raw).get("error", {})
            if isinstance(error, dict) and error.get("message"):
                detail = str(error["message"])
        except (json.JSONDecodeError, AttributeError):
            pass
        raise OpenRouterError(exc.code, detail) from None
    except (urllib.error.URLError, TimeoutError, socket.timeout):
        raise OpenRouterError(
            503,
            "OpenRouter is unreachable. Check the backend connection and try again.",
        ) from None

    try:
        result = json.loads(raw)
    except json.JSONDecodeError:
        raise OpenRouterError(502, "OpenRouter returned an invalid JSON response.") from None
    if not isinstance(result, dict):
        raise OpenRouterError(502, "OpenRouter returned an unexpected response shape.")
    return result


def call_text(
    prompt: str,
    max_tokens: int = 1024,
    json_mode: bool = False,
    deep: bool = False,
) -> str:
    """Generate text with Nemotron; JSON is prompt-enforced and parsed by llm.py.

    The free Nemotron endpoint does not guarantee structured-output support, so
    json_mode adds an explicit system instruction rather than response_format.

    deep=True routes to the Nemotron Super VL reasoning model instead: the caller
    has opted into a slower call in exchange for a much more thorough answer.
    """
    model = REASONING_MODEL if deep else TEXT_MODEL
    messages = []
    if json_mode:
        messages.append({
            "role": "system",
            "content": (
                "Return only valid JSON. Do not use Markdown fences or add commentary."
                if not deep
                else "Think the topic through carefully, then return only valid JSON. "
                     "No Markdown fences, no commentary, no trailing text."
            ),
        })
    messages.append({"role": "user", "content": prompt})

    payload = {
        "model": model,
        "messages": messages,
        "temperature": 0.35 if deep else 0.2,
        "max_tokens": max_tokens,
    }
    try:
        result = _post(
            "/api/v1/chat/completions",
            {
                **payload,
                # Reasoning models think first unless told otherwise. Thinking
                # mode wants that; the fast path must not spend its whole
                # budget on hidden reasoning and return an empty answer.
                "reasoning": (
                    {"enabled": True} if deep else {"enabled": False, "exclude": True}
                ),
            },
            # Super VL spends a long time reasoning before it writes anything.
            timeout=300.0 if deep else 90.0,
        )
    except OpenRouterError as exc:
        # A model/endpoint that rejects the reasoning switch would otherwise
        # fail every generation; retry once with the plain request body.
        if exc.status_code in (400, 404, 422):
            print(f"Retrying {model} without the reasoning switch: {exc.detail}")
            result = _post(
                "/api/v1/chat/completions",
                payload,
                timeout=300.0 if deep else 90.0,
            )
        else:
            raise
    content = _extract_text(result)
    if not content and deep:
        # Nemotron Super VL can spend the whole completion budget on hidden
        # reasoning and return no visible text. A second pass without the
        # reasoning switch always writes the answer, so a generation never
        # fails just because the model thought too long.
        print(f"{model} returned no visible text; retrying without reasoning.")
        result = _post(
            "/api/v1/chat/completions",
            {**payload, "reasoning": {"enabled": False, "exclude": True}},
            timeout=180.0,
        )
        content = _extract_text(result)
    if not content:
        raise OpenRouterError(502, f"{model} returned an empty response.")
    return content


def _extract_text(result: Dict[str, Any]) -> str:
    """Visible assistant text from one Chat Completions response."""
    try:
        content = result["choices"][0]["message"]["content"]
    except (KeyError, IndexError, TypeError):
        return ""
    if isinstance(content, list):
        content = "".join(
            str(part.get("text", "")) for part in content if isinstance(part, dict)
        )
    if not isinstance(content, str):
        return ""
    return content.strip()


def call_decider(questions: Dict[str, Any], state: Any) -> Dict[str, Any]:
    """Ask typed questions with Decider Flash and return its answers map."""
    result = _post(
        "/api/alpha/decisions",
        {
            "model": DECISION_MODEL,
            "questions": questions,
            "state": state,
        },
        timeout=45.0,
    )
    answers = result.get("answers")
    if not isinstance(answers, dict):
        raise OpenRouterError(502, "Decider Flash returned no typed answers.")
    return answers


def _heuristic_structure(user_prompt: str) -> Dict[str, Any]:
    """Local topology guess, used only when the Decisions API is unavailable."""
    text = (user_prompt or "").lower()
    cyclical = (
        "cycle", "loop", "feedback", "iteration", "iterative", "recurring",
        "circuit", "homeostasis", "oscillat", "self-sustain",
    )
    branching = (
        "compare", "comparison", "difference", "versus", " vs ", "types of",
        "kinds of", "categories", "classification", "alternatives", "options",
        "pros and cons", "taxonomy",
    )
    if any(hint in text for hint in cyclical):
        return {"structure": "cyclical", "confidence": 0.35}
    if any(hint in text for hint in branching):
        return {"structure": "branching", "confidence": 0.35}
    return {"structure": "sequential", "confidence": 0.4}


def decide_flowchart_structure(user_prompt: str, canvas: str = "") -> Dict[str, Any]:
    """Choose graph topology only; Nemotron remains responsible for all content.

    If the Decider endpoint/model is unavailable, fall back to a local keyword
    guess so flowchart generation still works with a plain OpenRouter key. A
    missing API key is still raised, because that is a setup error the user
    must see.
    """
    try:
        answers = call_decider(
            {
                "structure": {
                    "type": "choice",
                    "instructions": (
                        "Which structure best represents the requested topic? Choose sequential "
                        "for ordered steps, branching for alternatives or categories, and cyclical "
                        "for a process whose final stage feeds back into an earlier stage."
                    ),
                    "criteria": {
                        "sequential": "A primarily ordered process, timeline, or chain of causes.",
                        "branching": "A hierarchy, comparison, set of alternatives, or diverging causes.",
                        "cyclical": "A loop with meaningful feedback from later steps to earlier steps.",
                    },
                }
            },
            {"task": "Choose the topology for a learning flowchart.", "prompt": user_prompt, "canvas": canvas or "unknown"},
        )
    except OpenRouterError as exc:
        if "is not configured" in exc.detail:
            raise
        print(f"Decider Flash unavailable ({exc.status_code}: {exc.detail}); using local topology guess.")
        return _heuristic_structure(user_prompt)

    answer = answers.get("structure", {})
    structure = answer.get("choice")
    if structure not in FLOW_STRUCTURES:
        # A typed answer that violates the contract is a provider bug, not an
        # outage: fail loudly instead of inventing a topology.
        raise OpenRouterError(502, "Decider Flash returned an unknown flowchart structure.")
    try:
        confidence = float(answer.get("confidence", 0.0))
    except (TypeError, ValueError):
        confidence = 0.0
    return {"structure": structure, "confidence": max(0.0, min(confidence, 1.0))}
