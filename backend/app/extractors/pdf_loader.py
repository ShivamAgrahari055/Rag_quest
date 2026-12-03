"""PDF document loader using LangChain's PyPDFLoader (pypdf backend)."""
from __future__ import annotations

from pathlib import Path
from langchain_community.document_loaders import PyPDFLoader

from app.extractors.base import doc


def load_pdfs(documents_dir) -> list:
    docs = []
    for pdf_path in sorted(Path(documents_dir).glob("*.pdf")):
        loader = PyPDFLoader(str(pdf_path))
        pages = loader.load()
        for page in pages:
            meta = page.metadata or {}
            page_num = int(meta.get("page", 0)) + 1  # pypdf is 0-indexed
            docs.append(
                doc(
                    text=page.page_content,
                    source_type="pdf",
                    source_file=pdf_path.name,
                    page=page_num,
                    source_path=str(pdf_path),
                )
            )
    return docs
