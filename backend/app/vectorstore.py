"""Embeddings helper for on-demand retrieval.

No persistent ChromaDB index is built upfront. When a question arrives,
only the sources relevant to that question are extracted, chunked, and
embedded into a temporary in-memory ChromaDB for similarity search.
"""
from __future__ import annotations

from langchain_google_genai import GoogleGenerativeAIEmbeddings

from app.config import EMBEDDING_MODEL, GEMINI_API_KEY, require_gemini_key


def get_embeddings():
    require_gemini_key()
    return GoogleGenerativeAIEmbeddings(model=EMBEDDING_MODEL, google_api_key=GEMINI_API_KEY)
