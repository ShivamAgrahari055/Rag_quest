"""Extraction package: load every dataset source into LangChain Documents.

load_all() runs every extractor and merges the results into a single list of
Documents, each carrying source metadata and a citation string.
"""
from __future__ import annotations

from app.config import (
    DOCUMENTS_DIR, EMAILS_DIR, SLACK_DIR, LOGS_DIR, SQLITE_DB,
)
from app.extractors.pdf_loader import load_pdfs
from app.extractors.docx_loader import load_docx
from app.extractors.csv_loader import load_csvs
from app.extractors.email_loader import load_emails
from app.extractors.slack_loader import load_slack
from app.extractors.log_loader import load_logs
from app.extractors.sqlite_loader import load_sqlite


def load_all() -> list:
    """Extract from all sources and return one merged list of Documents."""
    all_docs = []
    all_docs += load_pdfs(DOCUMENTS_DIR)
    all_docs += load_docx(DOCUMENTS_DIR)
    all_docs += load_csvs(LOGS_DIR)
    all_docs += load_emails(EMAILS_DIR)
    all_docs += load_slack(SLACK_DIR)
    all_docs += load_logs(LOGS_DIR)
    all_docs += load_sqlite(SQLITE_DB)
    return all_docs
