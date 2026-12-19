from contextlib import asynccontextmanager
from typing import Any

import numpy as np
from fastapi import FastAPI, HTTPException, status
from pydantic import BaseModel, Field, model_validator

from app.config import settings
from app.text_utils import normalize_text

model_state: dict[str, Any] = {
    "model": None,
    "loaded": False,
    "error": None,
}


def load_minilm_model() -> None:
    if model_state["loaded"] and model_state["model"] is not None:
        return
    try:
        from sentence_transformers import SentenceTransformer

        model_state["model"] = SentenceTransformer(settings.model_name, device="cpu")
        model_state["loaded"] = True
        model_state["error"] = None
    except Exception as exc:  # pragma: no cover - defensive startup handling
        model_state["model"] = None
        model_state["loaded"] = False
        model_state["error"] = str(exc)


def get_loaded_model() -> Any:
    model = model_state.get("model")
    if not model_state.get("loaded") or model is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={
                "code": "MODEL_UNAVAILABLE",
                "message": "AI embedding model is not loaded.",
                "error": model_state.get("error"),
            },
        )
    return model


def compute_cosine_similarities(
    query_vec: np.ndarray, candidate_matrix: np.ndarray
) -> tuple[list[float], list[float]]:
    if query_vec.ndim != 1:
        raise ValueError("query_embedding must be a 1D vector")
    if candidate_matrix.ndim != 2:
        raise ValueError("candidate_embeddings must be a 2D matrix")
    if candidate_matrix.shape[1] != query_vec.shape[0]:
        raise ValueError(
            f"Dimension mismatch: query has {query_vec.shape[0]} dims, candidates have {candidate_matrix.shape[1]}"
        )
    if not np.all(np.isfinite(query_vec)) or not np.all(np.isfinite(candidate_matrix)):
        raise ValueError("Embeddings must contain only finite numbers")

    query_norm = float(np.linalg.norm(query_vec))
    cand_norms = np.linalg.norm(candidate_matrix, axis=1)
    if query_norm == 0.0 or np.any(cand_norms == 0.0):
        raise ValueError("Embeddings must be non-zero vectors")

    raw_cosines = (candidate_matrix @ query_vec) / (cand_norms * query_norm)
    raw_cosines = np.clip(raw_cosines, -1.0, 1.0)
    bounded_scores = np.clip(raw_cosines, 0.0, 1.0)
    return [float(x) for x in bounded_scores], [float(x) for x in raw_cosines]


@asynccontextmanager
async def lifespan(_app: FastAPI):
    if settings.load_model_on_startup:
        load_minilm_model()
    yield
    model_state["model"] = None
    model_state["loaded"] = False


app = FastAPI(
    title="SmartFind AI Service",
    version="1.0.0",
    description="Internal CPU-based embedding and semantic similarity microservice.",
    lifespan=lifespan,
)


class HealthResponse(BaseModel):
    status: str
    service: str
    model_name: str
    model_version: str
    model_loaded: bool
    device: str
    embedding_dimension: int


class EmbedRequest(BaseModel):
    text: str | None = None
    texts: list[str] | None = None

    @model_validator(mode="after")
    def validate_inputs(self) -> "EmbedRequest":
        if self.text is None and self.texts is None:
            raise ValueError("Either 'text' or 'texts' must be provided.")
        if self.text is not None and self.texts is not None:
            raise ValueError("Provide either 'text' or 'texts', not both.")
        items = [self.text] if self.text is not None else (self.texts or [])
        if len(items) == 0:
            raise ValueError("'texts' cannot be empty.")
        if len(items) > settings.max_batch_size:
            raise ValueError(f"Batch size exceeds maximum of {settings.max_batch_size}.")
        for idx, item in enumerate(items):
            cleaned = normalize_text(item)
            if not cleaned:
                raise ValueError(f"Text at index {idx} cannot be empty or whitespace.")
            if len(cleaned) > settings.max_text_length:
                raise ValueError(
                    f"Text at index {idx} exceeds maximum length of {settings.max_text_length} characters."
                )
        return self


class EmbedResponse(BaseModel):
    model_version: str
    device: str
    dimension: int
    normalized_texts: list[str]
    embeddings: list[list[float]]
    embedding: list[float] | None = None


class SimilarityRequest(BaseModel):
    query_embedding: list[float] | None = None
    candidate_embeddings: list[list[float]] | None = Field(default=None)
    query_text: str | None = None
    candidate_texts: list[str] | None = Field(default=None)

    @model_validator(mode="after")
    def validate_mode(self) -> "SimilarityRequest":
        vector_mode = self.query_embedding is not None or self.candidate_embeddings is not None
        text_mode = self.query_text is not None or self.candidate_texts is not None
        if vector_mode == text_mode:
            raise ValueError(
                "Provide either (query_embedding + candidate_embeddings) or (query_text + candidate_texts)."
            )
        if vector_mode:
            if not self.query_embedding or not self.candidate_embeddings:
                raise ValueError("Both query_embedding and candidate_embeddings are required.")
            if len(self.candidate_embeddings) > settings.max_batch_size * 4:
                raise ValueError("Too many candidate embeddings in one request.")
        if text_mode:
            if self.query_text is None or not self.candidate_texts:
                raise ValueError("Both query_text and non-empty candidate_texts are required.")
            if len(self.candidate_texts) > settings.max_batch_size:
                raise ValueError(
                    f"candidate_texts exceeds maximum batch size of {settings.max_batch_size}."
                )
            if not normalize_text(self.query_text):
                raise ValueError("query_text cannot be empty or whitespace.")
            for idx, txt in enumerate(self.candidate_texts):
                if not normalize_text(txt):
                    raise ValueError(f"candidate_texts[{idx}] cannot be empty or whitespace.")
        return self


class SimilarityResponse(BaseModel):
    model_version: str
    device: str
    scores: list[float]
    raw_cosines: list[float]


@app.get("/health", response_model=HealthResponse)
def health_check() -> HealthResponse:
    return HealthResponse(
        status="ok" if model_state["loaded"] else "degraded",
        service="smartfind-ai-service",
        model_name=settings.model_name,
        model_version=settings.model_version,
        model_loaded=bool(model_state["loaded"]),
        device="cpu",
        embedding_dimension=settings.embedding_dimension,
    )


@app.post("/embed", response_model=EmbedResponse)
def embed_texts(payload: EmbedRequest) -> EmbedResponse:
    model = get_loaded_model()
    raw_items = [payload.text] if payload.text is not None else (payload.texts or [])
    normalized_items = [normalize_text(item) for item in raw_items]

    vectors = model.encode(
        normalized_items,
        normalize_embeddings=True,
        convert_to_numpy=True,
        show_progress_bar=False,
    )
    vectors_np = np.asarray(vectors, dtype=np.float32)
    embeddings_list = vectors_np.tolist()
    dimension = int(vectors_np.shape[1]) if vectors_np.ndim == 2 else settings.embedding_dimension

    return EmbedResponse(
        model_version=settings.model_version,
        device="cpu",
        dimension=dimension,
        normalized_texts=normalized_items,
        embeddings=embeddings_list,
        embedding=embeddings_list[0] if payload.text is not None else None,
    )


@app.post("/similarity", response_model=SimilarityResponse)
def calculate_similarity(payload: SimilarityRequest) -> SimilarityResponse:
    if payload.query_embedding is not None and payload.candidate_embeddings is not None:
        try:
            q_vec = np.asarray(payload.query_embedding, dtype=np.float32)
            c_mat = np.asarray(payload.candidate_embeddings, dtype=np.float32)
            scores, raw_cosines = compute_cosine_similarities(q_vec, c_mat)
        except ValueError as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail={"code": "INVALID_EMBEDDINGS", "message": str(exc)},
            ) from exc
        return SimilarityResponse(
            model_version=settings.model_version,
            device="cpu",
            scores=scores,
            raw_cosines=raw_cosines,
        )

    model = get_loaded_model()
    assert payload.query_text is not None and payload.candidate_texts is not None
    norm_query = normalize_text(payload.query_text)
    norm_cands = [normalize_text(text) for text in payload.candidate_texts]
    encoded = model.encode(
        [norm_query, *norm_cands],
        normalize_embeddings=True,
        convert_to_numpy=True,
        show_progress_bar=False,
    )
    encoded_np = np.asarray(encoded, dtype=np.float32)
    scores, raw_cosines = compute_cosine_similarities(encoded_np[0], encoded_np[1:])

    return SimilarityResponse(
        model_version=settings.model_version,
        device="cpu",
        scores=scores,
        raw_cosines=raw_cosines,
    )
