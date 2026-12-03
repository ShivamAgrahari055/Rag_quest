"""Merger: combine extracted Documents into one unified list.

All extractors already emit LangChain Documents with source metadata, so the
merger simply concatenates them and (optionally) removes exact duplicates while
preserving source attribution.
"""
from __future__ import annotations

from langchain_core.documents import Document


def merge_documents(doc_lists: list) -> list:
    merged = []
    seen = set()
    for docs in doc_lists:
        for d in docs:
            key = (d.metadata.get("source_type"), d.metadata.get("source_file"),
                   d.metadata.get("citation"), d.page_content[:200])
            if key in seen:
                continue
            seen.add(key)
            merged.append(d)
    return merged
