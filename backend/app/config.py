"""Configuration for the MWI RAG Quest application.

Stateless question-answering system. All AI calls go through the Gemini API
(no local models, no Transformers/PyTorch/TensorFlow, no Hugging Face).

Set GEMINI_API_KEY in a .env file or your environment before running.
"""
from __future__ import annotations

import os
from pathlib import Path
from dotenv import load_dotenv

# Load .env from the project root if present
load_dotenv()

# ---------------------------------------------------------------------------
# Paths
# ---------------------------------------------------------------------------
ROOT = Path(__file__).resolve().parents[2]            # C:\Users\HP\Rag Quest
DATA_DIR = ROOT / "data" / "mwi_dataset"              # cloned dataset
SQLITE_DB = DATA_DIR / "database" / "mwi_enterprise.db"
DOCUMENTS_DIR = DATA_DIR / "documents"
EMAILS_DIR = DATA_DIR / "emails"
SLACK_DIR = DATA_DIR / "slack"
LOGS_DIR = DATA_DIR / "logs"

VECTOR_DIR = ROOT / "backend" / "chroma_db"           # persisted ChromaDB

# ---------------------------------------------------------------------------
# Gemini (API only - no local models)
# ---------------------------------------------------------------------------
GEMINI_API_KEY = os.getenv("GEMINI_API_KEY", "")
EMBEDDING_MODEL = os.getenv("EMBEDDING_MODEL", "models/embedding-001")
CHAT_MODEL = os.getenv("CHAT_MODEL", "gemini-3.5-flash-lite")

# ---------------------------------------------------------------------------
# Chunking / retrieval
# ---------------------------------------------------------------------------
CHUNK_SIZE = 1000
CHUNK_OVERLAP = 150
TOP_K = 8

# Citation formats (match the dataset README)
CITE_DOC = "[DOC: {file}#p{page}]"
CITE_SQL = "[SQL: {table}:{pk}]"
CITE_LOG = "[LOG: {file}:{line}]"
CITE_EMAIL = "[EMAIL: {email_id}]"
CITE_SLACK = "[SLACK: {msg_id}]"


def require_gemini_key() -> None:
    if not GEMINI_API_KEY:
        raise RuntimeError(
            "GEMINI_API_KEY is not set. Create a .env file (see .env.example) "
            "or export GEMINI_API_KEY=... before running the app."
        )
