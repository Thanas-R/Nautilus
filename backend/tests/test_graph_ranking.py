from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from graph_ranking import evaluate_graph_ranking  # noqa: E402


WEIGHTS = {"mechanism": 1.0}


def rating(pair, score, value):
    return {
        "card_a_id": pair[0],
        "card_b_id": pair[1],
        "field_scores": {"mechanism": score},
        "rating": value,
    }


class GraphRankingEvaluationTests(unittest.TestCase):
    def test_default_requires_twenty_real_ratings(self):
        result = evaluate_graph_ranking([rating((1, 2), 0.5, 50)], WEIGHTS)
        self.assertFalse(result["eligible"])
        self.assertEqual(result["ratings_required"], 20)
        self.assertIsNone(result["graph_mae"])

    def test_leave_one_out_excludes_the_held_out_rating(self):
        ratings = [
            rating((1, 2), 0.0, 100),
            rating((2, 3), 0.0, 100),
            rating((4, 5), 0.0, 0),
        ]
        result = evaluate_graph_ranking(ratings, WEIGHTS, min_ratings=3)
        self.assertTrue(result["eligible"])
        self.assertEqual(result["evaluated_with_neighbors"], 2)
        # The two connected rows move from 0 to 0.1 using only the other
        # row's rating; the isolated row remains at its zero baseline.
        self.assertAlmostEqual(result["baseline_mae"], 2 / 3)
        self.assertAlmostEqual(result["graph_mae"], 0.6)
        self.assertAlmostEqual(result["improvement"], 0.1)
        self.assertTrue(result["recommended"])

    def test_graph_method_is_not_recommended_without_neighbors(self):
        ratings = [
            rating((1, 2), 0.2, 20),
            rating((3, 4), 0.2, 100),
            rating((5, 6), 0.2, 20),
        ]
        result = evaluate_graph_ranking(ratings, WEIGHTS, min_ratings=3)
        self.assertEqual(result["evaluated_with_neighbors"], 0)
        self.assertEqual(result["graph_mae"], result["baseline_mae"])
        self.assertFalse(result["recommended"])


if __name__ == "__main__":
    unittest.main()
