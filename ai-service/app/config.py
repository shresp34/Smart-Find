import os


def _default_model_version(model_name: str) -> str:
    slug = model_name.strip().split("/")[-1]
    return slug or "all-MiniLM-L6-v2"


class Settings:
    model_name: str = os.getenv("AI_MODEL_NAME", "sentence-transformers/all-MiniLM-L6-v2").strip()
    # Derive version from model_name when AI_MODEL_VERSION is omitted so changing AI_MODEL_NAME never silently keeps an old version label.
    model_version: str = (
        os.getenv("AI_MODEL_VERSION", "").strip() or _default_model_version(model_name)
    )
    load_model_on_startup: bool = os.getenv("AI_LOAD_MODEL_ON_STARTUP", "true").lower() == "true"
    max_text_length: int = int(os.getenv("AI_MAX_TEXT_LENGTH", "4000"))
    max_batch_size: int = int(os.getenv("AI_MAX_BATCH_SIZE", "64"))
    embedding_dimension: int = 384


settings = Settings()
