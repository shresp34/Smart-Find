import os


class Settings:
    model_name: str = os.getenv("AI_MODEL_NAME", "sentence-transformers/all-MiniLM-L6-v2")
    model_version: str = os.getenv("AI_MODEL_VERSION", "all-MiniLM-L6-v2")
    load_model_on_startup: bool = os.getenv("AI_LOAD_MODEL_ON_STARTUP", "true").lower() == "true"


settings = Settings()

