"""Shared helpers for building LangChain Documents with citation metadata.

Every extractor returns a list of langchain_core.documents.Document objects.
Each Document carries:
  page_content  - the extracted text
  metadata      - source_type, source_file, plus source-specific fields
                  and a prebuilt `citation` string the graph can cite verbatim.
"""
from __future__ import annotations

from langchain_core.documents import Document
from app.config import (
    CITE_DOC, CITE_SQL, CITE_LOG, CITE_EMAIL, CITE_SLACK,
)


def doc(text: str, source_type: str, source_file: str, **extra) -> Document:
    """Build a Document with normalized metadata and a citation string."""
    metadata = {
        "source_type": source_type,
        "source_file": source_file,
    }
    metadata.update(extra)
    metadata["citation"] = build_citation(source_type, source_file, **extra)
    return Document(page_content=text, metadata=metadata)


def build_citation(source_type: str, source_file: str, **extra) -> str:
    """Build the citation format described in the dataset README."""
    if source_type == "pdf":
        page = extra.get("page", 0)
        return CITE_DOC.format(file=source_file, page=page)
    if source_type == "sqlite":
        return CITE_SQL.format(table=extra.get("table", "?"), pk=extra.get("primary_key", "?"))
    if source_type == "log":
        return CITE_LOG.format(file=source_file, line=extra.get("line_number", "?"))
    if source_type == "email":
        return CITE_EMAIL.format(email_id=extra.get("email_id", "?"))
    if source_type == "slack":
        return CITE_SLACK.format(msg_id=extra.get("message_id", "?"))
    return source_file
