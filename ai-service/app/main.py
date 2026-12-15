from contextlib import asynccontextmanager
from typing import Any

from fastapi import FastAPI
from pydantic import BaseModel

from app.config import settings

model_state: dict[str, Any] = {
    "model": None,
    "loaded": False,
    "error": None,
}


def load_minilm_model() -> None:
    if model_state["loaded"]:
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


@app.get("/health", response_model=HealthResponse)
def health_check() -> HealthResponse:
    return HealthResponse(
        status="ok",
        service="smartfind-ai-service",
        model_name=settings.model_name,
        model_version=settings.model_version,
        model_loaded=bool(model_state["loaded"]),
        device="cpu",
    )

