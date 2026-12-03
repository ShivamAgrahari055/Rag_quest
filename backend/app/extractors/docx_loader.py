"""DOCX document loader using python-docx (pure Python, no ML deps)."""
from __future__ import annotations

from pathlib import Path
from docx import Document as DocxDocument

from app.extractors.base import doc


def load_docx(documents_dir) -> list:
    docs = []
    for path in sorted(Path(documents_dir).glob("*.docx")):
        d = DocxDocument(str(path))
        parts = [p.text for p in d.paragraphs if p.text.strip()]
        for table in d.tables:
            for row in table.rows:
                parts.append(" | ".join(cell.text for cell in row.cells))
        text = "\n".join(parts)
        if text.strip():
            docs.append(
                doc(
                    text=text,
                    source_type="docx",
                    source_file=path.name,
                )
            )
    return docs
