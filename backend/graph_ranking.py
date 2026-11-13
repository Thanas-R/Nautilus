"""Measured graph-aware ranking built on existing ratings.

This is deliberately an evaluation layer, not an always-on GNN. Leave-one-out
predictions compare the current weighted-embedding baseline with a small
neighborhood-propagation score. A future GraphSAGE/LightGCN model must beat the
same baseline on a visitor's real held-out ratings before it becomes default.
"""

from typing import Any, Dict, List, Sequence

MIN_EVALUATION_RATINGS = 20
MIN_RECOMMENDED_IMPROVEMENT = 0.02
MAX_GRAPH_BLEND = 0.35


def _baseline_score(field_scores: Dict[str, float], weights: Dict[str, float]) -> float:
    total = sum(weights.values())
    if total <= 0:
        return 0.0
    return sum(weights.get(field, 0.0) * value for field, value in field_scores.items()) / total


def _shared_card(left: Dict[str, Any], right: Dict[str, Any]) -> bool:
    return bool(
        {left["card_a_id"], left["card_b_id"]}
        & {right["card_a_id"], right["card_b_id"]}
    )


def evaluate_graph_ranking(
    ratings: Sequence[Dict[str, Any]],
    weights: Dict[str, float],
    min_ratings: int = MIN_EVALUATION_RATINGS,
) -> Dict[str, Any]:
    """Compare baseline and graph-smoothed MAE without training on the held-out rating."""
    count = len(ratings)
    if count < min_ratings:
        return {
            "eligible": False,
            "recommended": False,
            "rating_count": count,
            "ratings_required": min_ratings,
            "reason": f"At least {min_ratings} ratings are required for evaluation.",
            "baseline_mae": None,
            "graph_mae": None,
            "improvement": None,
        }

    baselines = [
        _baseline_score(item.get("field_scores", {}), weights) for item in ratings
    ]
    baseline_error = 0.0
    graph_error = 0.0
    evaluated_with_neighbors = 0

    for index, held_out in enumerate(ratings):
        target = float(held_out["rating"]) / 100.0
        baseline = baselines[index]
        neighbors = [
            (position, other)
            for position, other in enumerate(ratings)
            if position != index and _shared_card(held_out, other)
        ]

        prediction = baseline
        if neighbors:
            weighted_ratings = []
            for position, neighbor in neighbors:
                neighbor_score = baselines[position]
                weight = max(0.05, min(1.0, neighbor_score))
                weighted_ratings.append((weight, float(neighbor["rating"]) / 100.0))
            graph_signal = sum(w * value for w, value in weighted_ratings) / sum(
                w for w, _value in weighted_ratings
            )
            blend = min(MAX_GRAPH_BLEND, 0.1 * len(neighbors))
            prediction = (1.0 - blend) * baseline + blend * graph_signal
            evaluated_with_neighbors += 1

        baseline_error += abs(target - baseline)
        graph_error += abs(target - prediction)

    baseline_mae = baseline_error / count
    graph_mae = graph_error / count
    improvement = (
        (baseline_mae - graph_mae) / baseline_mae if baseline_mae > 1e-12 else 0.0
    )
    recommended = (
        evaluated_with_neighbors >= min_ratings // 2
        and improvement >= MIN_RECOMMENDED_IMPROVEMENT
    )
    return {
        "eligible": True,
        "recommended": recommended,
        "rating_count": count,
        "ratings_required": min_ratings,
        "evaluated_with_neighbors": evaluated_with_neighbors,
        "reason": (
            "Graph-aware ranking beat the held-out baseline."
            if recommended
            else "Keep the embedding baseline; graph-aware ranking has not shown a sufficient held-out improvement."
        ),
        "baseline_mae": baseline_mae,
        "graph_mae": graph_mae,
        "improvement": improvement,
    }
