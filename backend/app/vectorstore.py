"""Embeddings + ChromaDB vector store.

Uses Google's text-embedding-004 API (no local models). ChromaDB persists
the vectors to disk so the index survives restarts.
"""
from __future__ import annotations

import shutil
from pathlib import Path

from langchain_google_genai import GoogleGenerativeAIEmbeddings
from langchain_chroma import Chroma

from app.config import VECTOR_DIR, EMBEDDING_MODEL, GEMINI_API_KEY, require_gemini_key


def get_embeddings():
    require_gemini_key()
    return GoogleGenerativeAIEmbeddings(model=EMBEDDING_MODEL, google_api_key=GEMINI_API_KEY)


def build_vectorstore(docs, persist_dir=VECTOR_DIR, reset: bool = True):
    """Embed documents and store them in ChromaDB.

    reset=True wipes any previous index so re-ingestion does not duplicate vectors.
    """
    require_gemini_key()
    persist_dir = Path(persist_dir)
    if reset and persist_dir.exists():
        shutil.rmtree(persist_dir)
    persist_dir.mkdir(parents=True, exist_ok=True)

    embeddings = get_embeddings()
    vs = Chroma.from_documents(
        docs,
        embedding=embeddings,
        persist_directory=str(persist_dir),
    )
    vs.persist()
    return vs


def load_vectorstore(persist_dir=VECTOR_DIR):
    """Load an existing ChromaDB index from disk."""
    require_gemini_key()
    embeddings = get_embeddings()
    return Chroma(
        persist_directory=str(persist_dir),
        embedding_function=embeddings,
    )
