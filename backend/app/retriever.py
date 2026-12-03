"""Hybrid retriever: vector similarity + keyword search + direct SQLite queries.

Combines results from multiple dataset sources so a single answer can cite
documents, emails, Slack messages, logs, and database rows together.

Keyword search catches exact names, IDs and amounts that vector search may miss.
"""
from __future__ import annotations

import re
from typing import List

from langchain_core.documents import Document

from app.config import TOP_K
from app.vectorstore import load_vectorstore
from app.sqlstore import query, rows_to_documents, TABLE_PK, find_ids


# Map a question keyword to a SQLite table for structured lookup.
TABLE_KEYWORDS = {
    "creators": ["creator", "handle", "tier", "kyc", "ad_split"],
    "payouts": ["payout", "net_inr", "gross_inr", "paid", "paid_at"],
    "transactions": ["transaction", "txn", "subscription", "super_crown", "viewer"],
    "employees": ["employee", "staff", "vp", "manager", "department", "emp_id"],
    "incidents": ["incident", "severity", "postmortem", "outage"],
    "agencies": ["agency", "commission"],
    "dmca_strikes": ["dmca", "copyright", "strike", "takedown"],
    "fraud_overrides": ["fraud", "override", "whitelist"],
    "projects": ["project", "target_date", "lead_emp"],
    "channel_status": ["is_live", "strike_count", "throttle"],
    "role_permissions": ["permission", "admin", "access"],
}

# Tokens worth exact keyword matching (IDs, amounts, currency).
ID_TOKEN_RE = re.compile(r"\b(?:CR|EMP|PAY|TXN|AG|INC|STR|OVR|PERM|VWR|PRJ|HDFC|AAG)-\w+\b", re.IGNORECASE)
AMOUNT_RE = re.compile(r"\b\d[\d,]*(?:\.\d+)?\b")


def _table_for(question: str):
    q = question.lower()
    for table, kws in TABLE_KEYWORDS.items():
        if any(k in q for k in kws):
            return table
    return None


def _rows_for_table(table: str, question: str) -> List[Document]:
    pk_col = TABLE_PK[table]
    ids = find_ids(question)
    if ids:
        rows = []
        for token in ids[:5]:
            try:
                rows += query(f"SELECT * FROM [{table}] WHERE [{pk_col}] = ?", (token,))
            except Exception:
                pass
        return rows_to_documents(rows, table)
    try:
        rows = query(f"SELECT * FROM [{table}] LIMIT 5")
    except Exception:
        rows = []
    return rows_to_documents(rows, table)


def _keyword_search(vs, keywords: List[str], per_keyword: int = 4) -> List[Document]:
    """ChromaDB where_document $contains search for exact keyword matches."""
    found: List[Document] = []
    seen = set()
    for kw in keywords:
        try:
            docs = vs.get(where_document={"$contains": kw}, limit=per_keyword)
        except Exception:
            continue
        for doc_text, meta in zip(docs.get("documents", []), docs.get("metadatas", [])):
            cite = meta.get("citation", meta.get("source_file", "unknown"))
            if cite in seen:
                continue
            seen.add(cite)
            found.append(Document(page_content=doc_text, metadata=meta or {}))
    return found


def retrieve(question: str, top_k: int = TOP_K) -> List[Document]:
    """Retrieve relevant Documents via vector search, keyword search, and SQLite."""
    vs = load_vectorstore()

    # 1) Vector similarity search across all unstructured sources.
    docs = vs.similarity_search(question, k=top_k)

    # 2) Keyword search for exact IDs / amounts / names.
    keywords = ID_TOKEN_RE.findall(question) + AMOUNT_RE.findall(question)
    # keep meaningful keywords (length > 1) and dedupe
    keywords = [k for k in dict.fromkeys(keywords) if len(k) > 1][:8]
    if keywords:
        docs += _keyword_search(vs, keywords)

    # 3) Direct SQLite lookup for structured questions.
    table = _table_for(question)
    if table:
        docs += _rows_for_table(table, question)

    # Deduplicate by citation while preserving order.
    seen = set()
    unique = []
    for d in docs:
        cite = d.metadata.get("citation", d.metadata.get("source_file", "unknown"))
        if cite in seen:
            continue
        seen.add(cite)
        unique.append(d)
    return unique
