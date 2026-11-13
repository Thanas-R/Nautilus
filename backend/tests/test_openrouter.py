import json
import os
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from openrouter import (  # noqa: E402
    DECISION_MODEL,
    TEXT_MODEL,
    OpenRouterError,
    call_decider,
    call_text,
    decide_flowchart_structure,
)


class FakeResponse:
    def __init__(self, payload):
        self.payload = payload

    def __enter__(self):
        return self

    def __exit__(self, *_args):
        return False

    def read(self):
        return json.dumps(self.payload).encode("utf-8")


class OpenRouterRoutingTests(unittest.TestCase):
    def test_text_uses_requested_nemotron_chat_endpoint(self):
        with patch.dict(os.environ, {"OPENROUTER_API_KEY": "test-key"}), patch(
            "urllib.request.urlopen",
            return_value=FakeResponse({"choices": [{"message": {"content": "Hello"}}]}),
        ) as request:
            self.assertEqual(call_text("Say hello"), "Hello")
            sent = request.call_args.args[0]
            payload = json.loads(sent.data)
            self.assertEqual(sent.full_url, "https://openrouter.ai/api/v1/chat/completions")
            self.assertEqual(payload["model"], TEXT_MODEL)
            self.assertEqual(payload["reasoning"], {"enabled": False, "exclude": True})
            self.assertNotIn("response_format", payload)

    def test_decision_uses_requested_decider_and_typed_answer(self):
        answer = {
            "answers": {
                "structure": {
                    "type": "choice",
                    "choice": "branching",
                    "confidence": 0.82,
                }
            }
        }
        with patch.dict(os.environ, {"OPENROUTER_API_KEY": "test-key"}), patch(
            "urllib.request.urlopen", return_value=FakeResponse(answer)
        ) as request:
            result = decide_flowchart_structure("Compare databases and caches")
            sent = request.call_args.args[0]
            payload = json.loads(sent.data)
            self.assertEqual(sent.full_url, "https://openrouter.ai/api/alpha/decisions")
            self.assertEqual(payload["model"], DECISION_MODEL)
            self.assertEqual(payload["questions"]["structure"]["type"], "choice")
            self.assertEqual(result, {"structure": "branching", "confidence": 0.82})

    def test_decider_rejects_unknown_structure_instead_of_fabricating_one(self):
        answer = {"answers": {"structure": {"choice": "random"}}}
        with patch.dict(os.environ, {"OPENROUTER_API_KEY": "test-key"}), patch(
            "urllib.request.urlopen", return_value=FakeResponse(answer)
        ):
            with self.assertRaises(OpenRouterError) as error:
                decide_flowchart_structure("Anything")
            self.assertEqual(error.exception.status_code, 502)

    def test_missing_key_has_clear_service_error(self):
        with patch.dict(os.environ, {}, clear=True):
            with self.assertRaises(OpenRouterError) as error:
                call_decider({}, {})
            self.assertEqual(error.exception.status_code, 503)
            self.assertIn("OPENROUTER_API_KEY", error.exception.detail)


if __name__ == "__main__":
    unittest.main()
