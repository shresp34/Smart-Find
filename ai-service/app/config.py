import os


class Settings:
    model_name: str = os.getenv("AI_MODEL_NAME", "sentence-transformers/all-MiniLM-L6-v2")
    model_version: str = os.getenv("AI_MODEL_VERSION", "all-MiniLM-L6-v2")
    load_model_on_startup: bool = os.getenv("AI_LOAD_MODEL_ON_STARTUP", "true").lower() == "true"
    max_text_length: int = int(os.getenv("AI_MAX_TEXT_LENGTH", "4000"))
    max_batch_size: int = int(os.getenv("AI_MAX_BATCH_SIZE", "64"))
    embedding_dimension: int = 384


settings = Settings()
