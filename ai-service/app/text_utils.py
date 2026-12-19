import re
import unicodedata


def normalize_text(raw: str) -> str:
    """Normalize report text consistently before MiniLM embedding generation."""
    normalized = unicodedata.normalize("NFKC", raw)
    normalized = re.sub(r"\s+", " ", normalized).strip()
    return normalized
