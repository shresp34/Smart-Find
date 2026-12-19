from typing import Any

import numpy as np


def precision_at_k(ranked_ids: list[str], relevant_ids: set[str], k: int = 5) -> float:
    if k <= 0:
        raise ValueError("k must be positive")
    top_k = ranked_ids[:k]
    if not top_k:
        return 0.0
    hits = sum(1 for item_id in top_k if item_id in relevant_ids)
    return hits / min(k, len(top_k))


def recall_at_k(ranked_ids: list[str], relevant_ids: set[str], k: int = 5) -> float:
    if k <= 0:
        raise ValueError("k must be positive")
    if not relevant_ids:
        return 0.0
    top_k = ranked_ids[:k]
    hits = sum(1 for item_id in top_k if item_id in relevant_ids)
    return hits / len(relevant_ids)


def evaluate_retrieval(
    queries: list[dict[str, Any]],
    candidates: list[dict[str, Any]],
    encode_fn: Any,
    k: int = 5,
) -> dict[str, Any]:
    cand_texts = [f"{c['title']}. {c['description']}" for c in candidates]
    cand_vecs = np.asarray(encode_fn(cand_texts), dtype=np.float32)

    query_texts = [f"{q['title']}. {q['description']}" for q in queries]
    query_vecs = np.asarray(encode_fn(query_texts), dtype=np.float32)

    # Embeddings are L2-normalized; dot product equals cosine similarity.
    sim_matrix = query_vecs @ cand_vecs.T

    precisions: list[float] = []
    recalls: list[float] = []
    per_query: list[dict[str, Any]] = []

    for q_idx, query in enumerate(queries):
        scores = sim_matrix[q_idx]
        order = np.argsort(-scores)
        ranked_ids = [candidates[int(i)]["id"] for i in order]
        relevant_ids = set(query["relevant_candidate_ids"])

        p_at_k = precision_at_k(ranked_ids, relevant_ids, k=k)
        r_at_k = recall_at_k(ranked_ids, relevant_ids, k=k)
        precisions.append(p_at_k)
        recalls.append(r_at_k)
        per_query.append(
            {
                "query_id": query["id"],
                "precision_at_k": p_at_k,
                "recall_at_k": r_at_k,
                "top_k_ids": ranked_ids[:k],
            }
        )

    return {
        "k": k,
        "num_queries": len(queries),
        "num_candidates": len(candidates),
        "mean_precision_at_k": float(np.mean(precisions)) if precisions else 0.0,
        "mean_recall_at_k": float(np.mean(recalls)) if recalls else 0.0,
        "per_query": per_query,
    }
