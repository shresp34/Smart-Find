import os

os.environ["AI_LOAD_MODEL_ON_STARTUP"] = "false"

from fastapi.testclient import TestClient

from app.main import app


def test_health_endpoint() -> None:
    with TestClient(app) as client:
        response = client.get("/health")

    assert response.status_code == 200
    payload = response.json()
    assert payload["status"] == "ok"
    assert payload["service"] == "smartfind-ai-service"
    assert payload["model_version"] == "all-MiniLM-L6-v2"
    assert payload["device"] == "cpu"

