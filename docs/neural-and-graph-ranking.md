# Nautilus neural and graph-ranking pipeline

## What runs now

- **Bi-encoder embeddings:** `all-MiniLM-L6-v2` encodes each of a card's nine linking fields into a normalized 384-dimensional vector. The same encoder is applied independently to both cards, which is the bi-encoder pattern: fast comparisons without cross-encoding every pair.
- **Relationship scoring:** per-field cosine similarities are combined with Nautilus's field weights. This remains the production baseline.
- **Personalization:** non-negative least squares (NNLS) learns field weights from a visitor's 0–100 link ratings. NNLS is constrained linear regression, not a neural network.
- **Decision model:** OpenRouter's `perplexity/pplx-decider-flash-v1.3:free` handles the typed Flowchart topology choice (`sequential`, `branching`, or `cyclical`) through `/api/alpha/decisions`.
- **Text model:** OpenRouter's `nvidia/nemotron-3.5-lightning:free` generates cards, flowchart content, chat replies, Kanban tasks, and explanations through `/api/v1/chat/completions`.

The decision model never writes card prose or fabricates graph nodes. Nemotron reasoning is disabled for these bounded generation requests so hidden reasoning cannot consume the entire output budget before content is returned. Provider failures are returned as useful API errors; Nautilus does not insert a demo graph when AI is unavailable.

## Graph-aware evaluation

`backend/graph_ranking.py` adds a leave-one-out evaluation over existing ratings. For each held-out rated link, it predicts from the fixed weighted-embedding baseline, then compares a second prediction that propagates ratings from other evaluated links sharing a card. This is a lightweight graph-neighborhood baseline, not a trained GNN.

`GET /graph-ranking/evaluation` reports baseline MAE, graph-neighborhood MAE, relative improvement, and whether the graph approach is recommended. At least 20 ratings are required, and an improvement of at least 2% is required before recommendation. Evaluation does not change production ranking.

## Measured path to a GNN

A future GraphSAGE or LightGCN experiment can use cards as nodes, semantic links as edges, field scores as edge features, and ratings as supervision. A cross-encoder is also a useful comparison for only the small set of borderline candidate pairs, because it can read both cards jointly; it would be too expensive to run against every pair.

Before enabling any of these models by default:

1. Keep the current MiniLM/weighted-cosine result as the baseline.
2. Split ratings by time or leave one rating out so training never sees the evaluation target.
3. Compare MAE and ranking quality on each visitor's real ratings, with a minimum sample requirement.
4. Check calibration and false-link rate, not just average score.
5. Enable only when the new approach beats the baseline consistently; otherwise retain the current pipeline.

This avoids adding encoder, cross-encoder, or GNN complexity merely for its own sake.
