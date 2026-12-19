import json
import os
from pathlib import Path

from fastapi.testclient import TestClient

# Allow fast validation tests to control startup behavior explicitly; real model tests load MiniLM once.
os.environ["AI_LOAD_MODEL_ON_STARTUP"] = "false"

from app.config import _default_model_version
from app.evaluation import evaluate_retrieval
from app.main import app, load_minilm_model, model_state


def test_default_model_version_tracks_model_name() -> None:
    assert _default_model_version("sentence-transformers/all-MiniLM-L6-v2") == "all-MiniLM-L6-v2"
    assert _default_model_version("BAAI/bge-small-en-v1.5") == "bge-small-en-v1.5"


def test_embed_rejects_empty_and_invalid_inputs() -> None:
    prev_state = dict(model_state)
    model_state["loaded"] = True
    model_state["model"] = object()
    try:
        with TestClient(app) as client:
            empty_res = client.post("/embed", json={"text": "   \n\t  "})
            assert empty_res.status_code == 422

            neither_res = client.post("/embed", json={})
            assert neither_res.status_code == 422

            both_res = client.post("/embed", json={"text": "hello", "texts": ["hello"]})
            assert both_res.status_code == 422

            empty_batch = client.post("/embed", json={"texts": []})
            assert empty_batch.status_code == 422
    finally:
        model_state.update(prev_state)


def test_embed_returns_503_when_model_unloaded() -> None:
    model_state["model"] = None
    model_state["loaded"] = False
    model_state["error"] = "simulated unavailable"
    with TestClient(app) as client:
        res = client.post("/embed", json={"text": "black backpack"})
        assert res.status_code == 503
        assert res.json()["detail"]["code"] == "MODEL_UNAVAILABLE"


def test_similarity_rejects_dimension_mismatch_and_zero_vectors() -> None:
    with TestClient(app) as client:
        mismatch = client.post(
            "/similarity",
            json={"query_embedding": [1.0, 0.0], "candidate_embeddings": [[1.0, 0.0, 0.0]]},
        )
        assert mismatch.status_code == 400

        zero_vec = client.post(
            "/similarity",
            json={"query_embedding": [0.0, 0.0], "candidate_embeddings": [[1.0, 0.0]]},
        )
        assert zero_vec.status_code == 400


def test_minilm_cpu_embeddings_similarity_and_eval_metrics() -> None:
    from app.config import settings

    settings.load_model_on_startup = True
    with TestClient(app) as client:
        assert model_state["loaded"] is True, f"Model failed to load: {model_state.get('error')}"
        # 1. Health check shows loaded CPU model
        health = client.get("/health")
        assert health.status_code == 200
        assert health.json()["model_loaded"] is True
        assert health.json()["device"] == "cpu"

        # 2. Text normalization + embedding generation
        embed_res = client.post(
            "/embed",
            json={"text": "  Black   Sony\nwireless   headphones  "},
        )
        assert embed_res.status_code == 200
        embed_data = embed_res.json()
        assert embed_data["dimension"] == 384
        assert embed_data["normalized_texts"] == ["Black Sony wireless headphones"]
        assert len(embed_data["embedding"]) == 384

        # 3. Identical vs paraphrase vs unrelated similarity ordering
        sim_res = client.post(
            "/similarity",
            json={
                "query_text": "Black Sony wireless headphones left in library",
                "candidate_texts": [
                    "Black Sony wireless headphones left in library",
                    "Found dark Sony Bluetooth headset near the reading room",
                    "Red insulated plastic lunchbox with fork",
                ],
            },
        )
        assert sim_res.status_code == 200
        scores = sim_res.json()["scores"]
        assert scores[0] > 0.99  # identical
        assert scores[1] > 0.55  # semantically similar with different wording
        assert scores[1] > scores[2]  # clearly above unrelated description
        assert scores[2] < 0.35

        # 4. Evaluate Precision@5 and Recall@5 on labeled campus dataset
        dataset_path = Path(__file__).parent / "eval_dataset.json"
        dataset = json.loads(dataset_path.read_text(encoding="utf-8"))

        def encode_batch(texts: list[str]) -> list[list[float]]:
            resp = client.post("/embed", json={"texts": texts})
            assert resp.status_code == 200
            return resp.json()["embeddings"]

        metrics = evaluate_retrieval(
            queries=dataset["queries"],
            candidates=dataset["candidates"],
            encode_fn=encode_batch,
            k=5,
        )
        print(
            f"\nMiniLM Eval (n={metrics['num_queries']}): "
            f"Precision@5={metrics['mean_precision_at_k']:.3f}, "
            f"Recall@5={metrics['mean_recall_at_k']:.3f}"
        )
        # With 1 relevant candidate per query, max possible Precision@5 is 0.200 (1/5) and max Recall@5 is 1.000.
        assert metrics["mean_recall_at_k"] >= 0.85
        assert metrics["mean_precision_at_k"] >= 0.17
